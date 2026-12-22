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
| `popup.html` | Markup for the login view, the active view, the diagnostics box and the footer links |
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
5. **GET** on the keepalive address refreshes the session. A valid keepalive page contains both `countdown` and `keepalive` markers. A login form or any other page means the session is gone.
6. **Logout** is a best-effort request to the gateway's logout address built from the keepalive token. Failure is ignored.

Fetches use a 15-second timeout, `cache: 'no-store'` and `credentials: 'include'`.

## Background service worker

### State

All persistent runtime state lives in `chrome.storage.session`, because the browser can stop and restart the service worker at any time. Module variables are used only for transient in-process coordination: `queue` and `diagQueue` (promise chains) and `loginInFlight` (a boolean tracking whether `attemptLogin()` is currently running in this worker instance). State is stored under the key `state`:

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

`getState()` merges stored data over defaults, and `setState(patch)` merges a patch, saves it, updates the toolbar badge, and records a `state` event in `diag` whenever `status` changes.

### Serialised work

Every operation that touches the network or changes state runs through `enqueue()`, a promise chain that executes one job at a time. A failure in one job never blocks later jobs. This prevents two logins from running at once, for example when an alarm fires while the user presses a button. Writes to the `diag` ring buffer are separately serialised through `diagQueue`.

### Scheduling

- A repeating alarm named `tick` fires every 30 seconds (`periodInMinutes: 0.5`).
- `ensureAlarm()` checks `chrome.alarms.get('tick')` and creates the alarm if missing (logging `alarm` `created` to `diag`). It is called from `tick()`, from `chrome.runtime.onMessage`, on `chrome.runtime.onInstalled`, on `chrome.runtime.onStartup`, and when the service worker loads.
- There is no `'online'` event listener.
- On every `tick()`:
  1. Calls `ensureAlarm()` and `recoverStaleState()`.
  2. Reads `lastTickAt` from `chrome.storage.session` and stores the current timestamp in `lastTickAt`.
  3. **Wake and clock-jump detection:** if `lastTickAt` exists and either `now - lastTickAt > WAKE_GAP_MS` (more than 2 minutes since the last tick) or `lastTickAt > now` (the clock moved backwards), it sets `wake = true`, logs `wake` (`gap`) to `diag`, and resets `nextAttemptAt` and `failures` to `0`.
  4. Returns early if `!active`, `status === 'disconnected'`, or `status === 'bad_credentials'`.
  5. If `status === 'paused'`, filters `loginTimes` to entries within `RELOGIN_WINDOW_MS` (15 minutes). If 4 or more remain, it returns; otherwise it saves the pruned `loginTimes` and proceeds.
  6. Clamps `nextAttemptAt` to `0` if it is more than 60 seconds in the future, and returns early if `now < nextAttemptAt`.
  7. If `status === 'connected'`, `!wake`, `lastOkAt <= now`, and `now - lastOkAt < REFRESH_EVERY_MS` (20 minutes), returns early.
  8. Calls `refresh()`.
- On browser start and on extension install or update, `autoConnect()` is enqueued, which calls `connect()` if `saved` exists, `!active`, and the `paused` flag in local storage is not set.

### Stale-state recovery

`loginInFlight` is an in-memory boolean set to `true` for the duration of `attemptLogin()` and reset in its `finally` block. If the browser terminates the service worker mid-login, a newly started worker starts with `loginInFlight === false` while `state.status` in session storage may still be `'connecting'` or `'reconnecting'`.

`recoverStaleState()` (called at the start of `refresh()`, `tick()`, and `retryNow()`) checks for `(status === 'connecting' || status === 'reconnecting') && !loginInFlight`. When found, it records a `stale_reset` (`interrupted`, `from` old status `to` `'offline'`) diagnostic entry and resets the state to `status: 'offline'` and `nextAttemptAt: 0`.

### Login

`attemptLogin(manual)`:

1. Sets `loginInFlight = true` (cleared in `finally`).
2. Reads credentials from session storage. With none, it sets `active: false`, `status: 'idle'`, `message: ''`, and returns.
3. Filters `loginTimes` to entries within the last 15 minutes (`RELOGIN_WINDOW_MS`). For automatic attempts (`!manual`), if 4 or more (`MAX_AUTO_RELOGINS`) remain, it sets status `paused`, stores the pruned `loginTimes`, notifies the user, and returns.
4. Sets status `connecting` (manual) or `reconnecting` (automatic), clears `message`, and sets `loginTimes` to `[]` if `manual` or the pruned `recent` list if automatic.
5. Runs `doLogin()`, which performs steps 1-3 of the gateway protocol.
6. On success it stores the keepalive address, sets status `connected`, updates `lastOkAt`, resets `failures` and `nextAttemptAt`, and appends the login timestamp to `loginTimes`.
7. On failure it logs `login_err` (with `err.name` or `'Error'`) to `diag` and classifies the error:
   - **Rejected credentials:** removes `creds` from session storage, sets `active` to false, `status` to `bad_credentials`, `keepaliveUrl` to `null`, and notifies the user. If `manual === false`, it also removes `saved` from local storage. A manual attempt never alters the saved login.
   - **Network error (`TypeError` or `AbortError`):** status `offline` with a network message.
   - **Anything else:** status `offline` with an unexpected-response message.
   - Both non-credential cases increase `failures` and set `nextAttemptAt` using the backoff below.

### Paused status

Status `paused` is entered when an automatic login attempt (`attemptLogin(false)`) finds at least `MAX_AUTO_RELOGINS` (4) timestamps in `loginTimes` within `RELOGIN_WINDOW_MS` (15 minutes).

- **Automatic resume:** on each 30-second `tick()`, when `status === 'paused'`, `tick()` prunes `loginTimes` to the 15-minute window. Once fewer than `MAX_AUTO_RELOGINS` entries remain (as older logins age out), `tick()` saves the pruned list and continues into `refresh()`.
- **Manual resume:** **Retry now** (`retryNow()`) is accepted in the `paused` state and calls `attemptLogin(true)`, which bypasses the rate limit and clears `loginTimes`.

### Refresh

`refresh()` calls `recoverStaleState()` and returns if `!active` or `status === 'disconnected'`.

Before using the stored `keepaliveUrl`, it discards `keepaliveUrl` (setting it to `null` if present) and calls `attemptLogin(false)` if any of the following hold:
- `keepaliveUrl` is missing,
- `lastOkAt` is missing (`0` / falsy),
- `lastOkAt` is in the future (`lastOkAt > now`), or
- the session is at least `SESSION_MAX_AGE_MS` (40 minutes) old (`now - lastOkAt >= SESSION_MAX_AGE_MS`).

Otherwise `refresh()` requests `keepaliveUrl`:
- If the page contains both `countdown` and `keepalive`, the session is alive: `lastOkAt` is updated, `failures` and `nextAttemptAt` are reset to `0`, `status` is set to `connected`, and `keepaliveUrl` is updated if a keepalive URL is extracted from the page (keeping the existing one otherwise).
- If the page is anything else, `attemptLogin(false)` runs.
- If the fetch fails (network or timeout error), `refresh_err` is logged to `diag`, `failures` is incremented, `status` becomes `offline` with `nextAttemptAt` backoff, and the stored `keepaliveUrl` is kept intact so a transient network interruption does not discard a still-valid session.

### Manual retry (`retryNow()`)

`retryNow()` calls `recoverStaleState()`:
- If `!active`, `status === 'disconnected'`, or `status === 'bad_credentials'`, it logs `retry` (`ignored`) to `diag` and returns without doing anything.
- From any other active state (`offline`, `paused`, `connected`, or an active state recovered from `connecting`/`reconnecting`), it logs `retry` (`ran`), clears `nextAttemptAt` (`0`), `failures` (`0`), and `keepaliveUrl` (`null`), and calls `attemptLogin(true)`.

### Backoff

After a network or unexpected-page failure, the next attempt is delayed 15 seconds, then 30 seconds, then 60 seconds for every later failure (`min(15000 * 2^(failures - 1), 60000)`). The delay never grows beyond 60 seconds. The user can skip the delay with **Retry now**, and a wake gap or backwards clock detected by `tick()` resets `failures` and `nextAttemptAt` to `0`.

### Diagnostics

`background.js` maintains a ring buffer under the `diag` key in `chrome.storage.session`, capped at `MAX_DIAG` (20) entries, with writes serialised through `diagQueue`.

- **Allowed events (`DIAG_EVENTS`):** `state`, `login_err`, `refresh_err`, `retry`, `wake`, `stale_reset`, `alarm`.
- **Allowed fields per entry:** `ts` (epoch ms), `ev` (event name), `from` (string), `to` (string), `code` (string), `http` (number or `null`).
- **Never stored:** usernames, passwords, keepalive URLs or tokens, error messages, or page contents.
- `fullStatus()` returns `diag` (defaulting to `[]`) alongside the rest of the status snapshot.
- `diag` is cleared only by `forget()` (or when the browser closes and clears `chrome.storage.session`).

### Status machine

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> connecting: Connect / Use saved / startup login
    connecting --> connected: login ok
    connecting --> offline: error or stale_reset
    connecting --> bad_credentials: rejected
    connected --> reconnecting: refresh finds session missing/expired/invalid
    connected --> offline: refresh request fails
    connected --> paused: too many automatic logins
    connected --> connecting: Retry now
    reconnecting --> connected: login ok
    reconnecting --> offline: error or stale_reset
    reconnecting --> bad_credentials: rejected
    offline --> connected: refresh succeeds
    offline --> reconnecting: automatic re-login
    offline --> connecting: Retry now
    offline --> paused: too many automatic logins
    paused --> reconnecting: recent logins age out
    paused --> connected: keepalive still valid after age-out
    paused --> connecting: Retry now
    connected --> disconnected: Disconnect
    offline --> disconnected: Disconnect
    paused --> disconnected: Disconnect
    disconnected --> connecting: Reconnect / Connect / Use saved
    bad_credentials --> connecting: Connect / Use saved
    disconnected --> idle: Forget
    connected --> idle: Forget
    offline --> idle: Forget
    paused --> idle: Forget
    bad_credentials --> idle: Forget saved login
```

| Status | Meaning | Badge |
|---|---|---|
| `idle` | Nothing is managed | none |
| `connecting` / `reconnecting` | A login is in progress | amber `...` |
| `connected` | Session is alive | green `ON` |
| `offline` | Gateway unreachable or unexpected page; retrying | red `OFF` |
| `bad_credentials` | Gateway rejected the login; retries stopped | red `OFF` |
| `paused` | Too many automatic logins in a short time; resumes automatically as logins age out or on Retry now | red `OFF` |
| `disconnected` | The user chose Disconnect | grey `OFF` |

The `paused` **status** (rate limit) is separate from the `paused` **flag** in local storage (see below).

## Storage

| Area | Key | Contents | Lifetime |
|---|---|---|---|
| `storage.session` (memory) | `state` | Runtime state, including the keepalive address | Until browser closes or Forget |
| `storage.session` (memory) | `creds` | Username and password of the active login | Until browser closes, Forget, or rejected login |
| `storage.session` (memory) | `lastTickAt` | Epoch timestamp of the last `tick()`, used for wake and clock-jump detection | Until browser closes |
| `storage.session` (memory) | `diag` | Ring buffer of up to `MAX_DIAG` (20) diagnostic events | Until browser closes or Forget |
| `storage.local` (disk, unencrypted) | `saved` | Username and password, only if "Remember on this device" was ticked | Until a Forget action or a rejected automatic login |
| `storage.local` (disk) | `paused` | Boolean: the user pressed Disconnect, so don't auto-login at startup | Until Reconnect, Connect, Use saved login or Forget |

The keepalive address and session token are never written to local storage.

Credentials are saved to local storage only after a login succeeds, so a mistyped password can't overwrite a working saved login.

## Messaging

The popup talks to the service worker with `chrome.runtime.sendMessage`. Every handler calls `ensureAlarm()` and replies with a status snapshot, even if the work throws.

| Message | Action |
|---|---|
| `getStatus` | Returns the current snapshot |
| `connect` | Clears the `paused` flag and logs in with the given username and password; saves them after success if `remember` is true |
| `useSaved` | Clears the `paused` flag and logs in with the saved login |
| `reconnect` | Clears the `paused` flag and logs in with the in-memory or saved credentials |
| `retryNow` | Clears `nextAttemptAt`, `failures` and `keepaliveUrl`, and runs `attemptLogin(true)`; ignored while inactive, `disconnected` or `bad_credentials` |
| `disconnect` | Logs out, stops the keepalive, sets the `paused` flag, keeps credentials |
| `forget` | Logs out and erases `state`, `creds`, `diag`, `saved` and the `paused` flag |

The snapshot sent to the popup (`fullStatus()`) contains the public part of the state plus `saved`, `savedUsername`, `hasCreds`, `paused` and `diag`. It never contains passwords or the keepalive address.

## Popup

`popup.js` renders from one function, `render(state)`:

- **Login view** (when `active` is false): username and password fields, the Remember checkbox (ticked by default) with its storage note and warning, and **Connect**. When `!active && status === 'disconnected' && (hasCreds || saved)`, it shows **Reconnect**; otherwise when `saved` exists it shows **Use saved login**. Whenever `hasCreds || saved` is true, it shows **Forget saved login**. The username is prefilled from `savedUsername` if empty.
- **Active view** (when `active` is true): **Retry now**, **Disconnect**, and **Disconnect & forget credentials**. **Retry now** is hidden unless `active` is true, `status` is neither `disconnected` nor `bad_credentials`, and either `status !== 'connected'` or `staleConnected(s)` is true (meaning `status === 'connected'` and `lastOkAt` is missing, in the future, or at least `REFRESH_EVERY_MS` / 20 minutes old).
- **Status row and detail line:** a coloured dot and label for the status (`offline` with an `"Unexpected response..."` message displays `"Unexpected gateway page"`), plus the message or the time of the last refresh (`bad_credentials` shows `#error` instead, noting if a saved login is unchanged).
- **Diagnostics box:** a collapsible `<details id="diagBox">` element showing the formatted entries from `s.diag` (`HH:MM:SS ev from->to code http=...`) followed by a summary line (`failures=... lastOk=... nextAttempt=...`), plus a **Copy** button that copies the log text to the clipboard and briefly changes its label to `Copied`.
- **Footer:** links to the source repository and issue tracker.

The popup re-renders when `chrome.storage.session` changes. On open, it fetches `getStatus`, renders it, and if `active` is true and `status` is `'offline'`, `'reconnecting'`, or `staleConnected(s)`, it sends one `retryNow` message and re-renders. The popup holds no credentials: the password field is cleared right after sending, and the service worker never sends a password back.

Button handlers disable their button while waiting and always re-enable it afterwards.

## Privacy and safety boundaries

- All network access is in `fetchText()` in `background.js`, and every URL it requests is on the gateway.
- Passwords and the keepalive token never reach the popup, the diagnostics buffer, the logs or any other site.
- Log output uses `console.warn` with a `[iitk-autologin]` prefix and a `step=` label. Page diagnostics contain only the status code, a URL with its query masked, the page length and title, and booleans for the presence of a few markers. They never include page bodies, field values or tokens.
- Automatic retries stop on rejected credentials and pause when the login-rate limit is reached (at most 4 automatic logins per 15 minutes), so a bad password or a second device using the same account cannot cause an unbounded retry loop.

## Constants

| Constant | Value | Purpose |
|---|---|---|
| `BASE` | `https://gateway.iitk.ac.in:1003` | The only host the extension contacts |
| `REFRESH_EVERY_MS` | 20 minutes (`20 * 60 * 1000`) | Keepalive interval, below the gateway's 40-minute timeout |
| `SESSION_MAX_AGE_MS` | 40 minutes (`40 * 60 * 1000`) | Maximum age of a stored keepalive URL before forcing a fresh login |
| `WAKE_GAP_MS` | 2 minutes (`2 * 60 * 1000`) | Gap between ticks treated as a system wake |
| Alarm period | 30 seconds (`periodInMinutes: 0.5`) | How often `tick()` runs |
| `FETCH_TIMEOUT_MS` | 15 seconds (`15000`) | Per-request timeout |
| Backoff | 15 s, 30 s, then 60 s | Delay after a failed attempt |
| `MAX_AUTO_RELOGINS` / `RELOGIN_WINDOW_MS` | 4 per 15 minutes (`15 * 60 * 1000`) | Rate limit for automatic logins |
| `MAX_DIAG` | 20 | Maximum number of entries in the `diag` ring buffer |
