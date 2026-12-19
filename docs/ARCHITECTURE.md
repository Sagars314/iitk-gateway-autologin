# Architecture

This document describes how the extension is built and how its parts interact.

## Overview

The extension is a Manifest V3 browser extension with two runtime parts:

- A **background service worker** (`background.js`) that owns all state and all network traffic: it logs in, keeps the session alive, schedules work, and handles errors.
- A **popup** (`popup.html`, `popup.js`, `popup.css`) that shows status and sends user actions to the service worker.

There is no content script, no remote code and no third-party library. The extension never touches web pages. It only makes HTTP requests to the gateway.

```
┌───────────────┐   runtime messages   ┌────────────────────────────┐
│     Popup     │ ───────────────────► │  Background service worker │
│ (status + UI) │ ◄─────────────────── │  state · queue · alarms    │
└───────────────┘   status snapshots   └──────────────┬─────────────┘
                                                      │ fetch
                                                      ▼
                                        https://gateway.iitk.ac.in:1003
```

## Files

| File | Role |
|---|---|
| `manifest.json` | Declares the service worker, popup, icons and permissions |
| `background.js` | All logic: login, keepalive, state machine, scheduling, messaging |
| `popup.html` | Markup for the login view, the connected view and the footer links |
| `popup.js` | Renders status; sends user actions to the service worker |
| `popup.css` | Popup styling, including dark mode |
| `icons/`, `images/` | Toolbar icons and popup banner |

## Permissions

| Permission | Why |
|---|---|
| `storage` | Keeps state and credentials (see Storage) |
| `alarms` | Wakes the service worker on a schedule |
| `notifications` | Tells the user when login is rejected or paused |
| Host `https://gateway.iitk.ac.in:1003/*` | The only site the extension may contact |

## Gateway protocol

The gateway is a Fortinet captive portal. The extension reproduces what the login page does:

1. **GET** `https://gateway.iitk.ac.in:1003/login?` returns an HTML form with hidden fields `magic` (a one-time value) and `4Tredir`.
2. **POST** form-encoded `4Tredir`, `magic`, `username` and `password` to `https://gateway.iitk.ac.in:1003/`.
3. On success the response is a small page that sets `window.location` to `https://gateway.iitk.ac.in:1003/keepalive?<token>`. The extension extracts that address.
4. If the response contains the login form again, the credentials were rejected.
5. **GET** on the keepalive address refreshes the session. A valid keepalive page contains a countdown (the gateway's timeout is 2400 seconds). A login form or any other page means the session is gone.
6. **Logout** is a best-effort request to the gateway's logout address built from the keepalive token. Failure is ignored.

Fetches use a 15-second timeout, `cache: 'no-store'` and `credentials: 'include'`.

## Background service worker

### State

All runtime state lives in `chrome.storage.session`, never in module variables, because the browser can stop and restart the service worker at any time. State is stored under the key `state`:

| Field | Meaning |
|---|---|
| `active` | `true` while the extension is managing a session |
| `status` | Current status (see state machine) |
| `message` | Text shown to the user |
| `keepaliveUrl` | The live session's keepalive address, or `null` |
| `lastOkAt` | Time of the last successful login or refresh |
| `nextAttemptAt` | Earliest time of the next retry after a failure |
| `failures` | Count of consecutive network or unexpected-page failures |
| `loginTimes` | Times of recent successful logins, used for rate limiting |

`getState()` merges stored data over defaults, and `setState(patch)` merges a patch, saves it and updates the toolbar badge.

### Serialised work

Every operation that touches the network or changes state runs through `enqueue()`, a promise chain that executes one job at a time. A failure in one job never blocks later jobs. This prevents two logins from running at once, for example when an alarm fires while the user presses a button.

### Scheduling

- A repeating alarm named `tick` fires every 30 seconds.
- `tick()` does nothing unless `active` is true and the status is not `disconnected`, `paused` or `bad_credentials`. It also does nothing before `nextAttemptAt`, and while a connected session was refreshed less than 20 minutes ago.
- Otherwise it calls `refresh()`.
- The service worker also listens for the browser's `online` event and runs `retryNow()`.
- On browser start and on extension install or update, `autoConnect()` runs, unless the user pressed Disconnect (the `paused` flag in local storage).

Because alarms are checked against wall-clock time, a laptop waking from sleep triggers the overdue refresh on the next tick.

### Login

`attemptLogin(manual)`:

1. Reads credentials from session storage. With none, it resets to idle.
2. For automatic attempts, it counts successful logins in the last 15 minutes. At 4 or more it sets status `paused`, notifies the user and stops. Manual attempts reset the counter.
3. Sets status `connecting` (manual) or `reconnecting` (automatic).
4. Runs `doLogin()`, which performs steps 1-3 of the gateway protocol.
5. On success it stores the keepalive address, sets status `connected`, resets failures, and records the login time.
6. On failure it classifies the error:
   - **Rejected credentials:** removes the session credentials, sets `active` to false and status `bad_credentials`, and notifies the user. If the attempt was automatic, it also erases the saved login. A manual attempt never alters the saved login.
   - **Network error:** status `offline` with a network message.
   - **Anything else:** status `offline` with "Unexpected response from the gateway".
   - Both non-credential cases increase `failures` and set `nextAttemptAt` using the backoff below.

### Refresh

`refresh()` requests the keepalive address. If the page contains the countdown and a keepalive address, the session is alive: `lastOkAt` is updated and the status is `connected`. If the page is anything else, the session is gone and `attemptLogin(false)` runs. If the request itself fails, the status becomes `offline` with backoff. With no keepalive address stored, it goes straight to login.

### Backoff

After a network or unexpected-page failure, the next attempt is delayed 15 seconds, then 30 seconds, then 60 seconds for every later failure. The delay never grows beyond 60 seconds. The user can skip the delay with **Retry now**.

### Status machine

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> connecting: Connect / Use saved / startup login
    connecting --> connected: login ok
    connecting --> offline: network or unexpected page
    connecting --> bad_credentials: rejected
    connected --> reconnecting: refresh finds session gone
    connected --> offline: refresh request fails
    reconnecting --> connected: login ok
    reconnecting --> offline: network or unexpected page
    reconnecting --> bad_credentials: rejected
    offline --> connected: retry succeeds
    offline --> bad_credentials: rejected
    connected --> paused: too many automatic logins
    connected --> disconnected: Disconnect
    offline --> disconnected: Disconnect
    disconnected --> connecting: Reconnect
    bad_credentials --> connecting: Connect
    paused --> connecting: Connect
    disconnected --> idle: Forget
    connected --> idle: Forget
```

| Status | Meaning | Badge |
|---|---|---|
| `idle` | Nothing is managed | none |
| `connecting` / `reconnecting` | A login is in progress | amber `...` |
| `connected` | Session is alive | green `ON` |
| `offline` | Gateway unreachable or unexpected page; retrying | red `OFF` |
| `bad_credentials` | Gateway rejected the login; retries stopped | red `OFF` |
| `paused` | Too many automatic logins in a short time; retries stopped | red `OFF` |
| `disconnected` | The user chose Disconnect | grey `OFF` |

The `paused` **status** (rate limit) is separate from the `paused` **flag** in local storage (see below).

## Storage

| Area | Key | Contents | Lifetime |
|---|---|---|---|
| `storage.session` (memory) | `state` | Runtime state, including the keepalive address | Until browser closes |
| `storage.session` (memory) | `creds` | Username and password of the active login | Until browser closes, or Disconnect & forget |
| `storage.local` (disk, unencrypted) | `saved` | Username and password, only if "Remember on this device" was ticked | Until a Forget action or a rejected automatic login |
| `storage.local` (disk) | `paused` | Boolean: the user pressed Disconnect, so don't auto-login at startup | Until Reconnect, Connect, Use saved login or Forget |

The keepalive address and session token are never written to local storage.

Credentials are saved to local storage only after a login succeeds, so a mistyped password can't overwrite a working saved login.

## Messaging

The popup talks to the service worker with `chrome.runtime.sendMessage`. Every handler replies with a status snapshot, even if the work throws.

| Message | Action |
|---|---|
| `getStatus` | Returns the current snapshot |
| `connect` | Logs in with the given username and password; saves them after success if `remember` is true |
| `useSaved` | Logs in with the saved login |
| `reconnect` | Clears the `paused` flag and logs in with the in-memory or saved credentials |
| `retryNow` | Clears the backoff and attempts immediately; ignored while paused, rejected or disconnected |
| `disconnect` | Logs out, stops the keepalive, sets the `paused` flag, keeps credentials |
| `forget` | Logs out and erases session state, credentials, saved login and the `paused` flag |

The snapshot sent to the popup (`fullStatus()`) contains the public part of the state plus `saved`, `savedUsername`, `hasCreds` and `paused`. It never contains passwords or the keepalive address.

## Popup

`popup.js` renders from one function, `render(state)`:

- **Login view** (when the extension is not active): username and password fields, the Remember checkbox (ticked by default) with its storage note and warning, and Connect. When a saved login exists, it also shows **Use saved login** and **Forget saved login**; after a Disconnect it shows **Reconnect**. The username is prefilled from `savedUsername`.
- **Active view** (when the extension is active): **Retry now** (only while offline or reconnecting), **Disconnect**, and **Disconnect & forget credentials**.
- **Status row and detail line:** a coloured dot and label for the status, plus the message or the time of the last refresh.
- **Footer:** links to the source repository and issue tracker.

The popup re-renders when session storage changes. When it opens in the offline state it sends one `retryNow`. The popup holds no credentials: the password field is cleared right after sending, and the service worker never sends a password back.

Button handlers disable their button while waiting and always re-enable it afterwards.

## Privacy and safety boundaries

- All network access is in `fetchText()` in `background.js`, and every URL it requests is on the gateway.
- Passwords and the keepalive token never reach the popup, the logs or any other site.
- Log output uses `console.warn` with a `[iitk-autologin]` prefix and a `step=` label. Page diagnostics contain only the status code, a URL with its query masked, the page length and title, and booleans for the presence of a few markers. They never include page bodies, field values or tokens.
- Automatic retries stop on rejected credentials and on the login-rate limit, so a bad password or a second device using the same account cannot cause a retry loop.

## Constants

| Constant | Value | Purpose |
|---|---|---|
| `BASE` | `https://gateway.iitk.ac.in:1003` | The only host the extension contacts |
| `REFRESH_EVERY_MS` | 20 minutes | Keepalive interval, below the gateway's 40-minute timeout |
| Alarm period | 30 seconds | How often `tick()` runs |
| `FETCH_TIMEOUT_MS` | 15 seconds | Per-request timeout |
| Backoff | 15 s, 30 s, then 60 s | Delay after a failed attempt |
| `MAX_AUTO_RELOGINS` / `RELOGIN_WINDOW_MS` | 4 per 15 minutes | Rate limit for automatic logins |
