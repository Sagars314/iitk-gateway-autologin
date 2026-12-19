# IITK Gateway Auto-Login

An unofficial browser extension that logs in to the IIT Kanpur Fortinet gateway (`gateway.iitk.ac.in:1003`) and keeps the session alive, so you don't have to re-enter credentials or leave the keepalive tab open.

Works in Chromium-based browsers that support Manifest V3: Brave, Chrome and Edge.

> **Status:** beta. Issues and pull requests are welcome.
> **Disclaimer:** unofficial student project. Not affiliated with or endorsed by IIT Kanpur or the Computer Centre.

## Features

- Logs in to the gateway automatically when the browser starts.
- Refreshes the session every 20 minutes, well inside the gateway's 40-minute timeout.
- Logs in again by itself after sleep, Wi-Fi drops or session expiry.
- Retries quickly when the network is not up yet, with a **Retry now** button.
- Optional saved login ("Remember on this device"), ticked by default and easy to untick.
- **Disconnect** logs you out without erasing your saved login; **Disconnect & forget credentials** erases everything.
- Stops immediately on a rejected password instead of retrying in a loop.
- No analytics, no tracking, no third-party code. Network requests go only to the gateway.

## Install

The extension is not on the Chrome Web Store yet. Install it from source:

1. Download the latest release from the [Releases page](https://github.com/Sagars314/iitk-gateway-autologin/releases), or clone this repository, and unzip it if needed.
2. Open `brave://extensions` (or `chrome://extensions`, `edge://extensions`).
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the project folder (the one that contains `manifest.json`).
5. Pin the extension to the toolbar.

## Use

1. Click the extension icon.
2. Enter your gateway username and password.
3. Leave **Remember on this device** ticked for automatic login on every browser start, or untick it to keep your login in memory only.
4. Press **Connect**.

The toolbar badge shows the state: green **ON** when connected, amber **...** while logging in, grey **OFF** when disconnected, and red **OFF** when something is wrong.

### Buttons

| Button | What it does |
|---|---|
| **Connect** | Logs in with the username and password you typed. |
| **Use saved login** | Logs in with the login saved on this device. |
| **Reconnect** | Logs in again after you pressed Disconnect. |
| **Retry now** | Tries again immediately while the gateway is unreachable. |
| **Disconnect** | Logs out of the gateway and stops the keepalive. Your saved login is kept, and the extension stays disconnected, even after a browser restart, until you press Reconnect. |
| **Disconnect & forget credentials** | Logs out and erases the saved login and everything held in memory. |
| **Forget saved login** | Erases the saved login without connecting. |

## Your data

| Mode | Where the login is kept | When it is erased |
|---|---|---|
| **Remember on this device** ticked (default) | `chrome.storage.local`, **unencrypted**, in your browser profile on disk | When you press a Forget button, or when an automatic login with it is rejected |
| Unticked | `chrome.storage.session`, in memory only | When you close the browser or press Disconnect & forget |

- The gateway session token is kept in memory only and is never written to disk.
- Nothing is sent anywhere except `https://gateway.iitk.ac.in:1003`.
- **Do not leave "Remember on this device" ticked on shared or public computers.** Anyone with access to your operating-system account could read the saved password from the browser profile.

See [PRIVACY.md](PRIVACY.md) for the full policy.

## Verify it yourself

The code is small on purpose, so you can read it all.

- **Network calls:** search for `fetch(`. It appears once, in `background.js`, and every request goes to the gateway.
- **Storage:** search for `storage.` to see exactly what is saved and where.
- **Permissions:** `manifest.json` lists them: `storage`, `alarms`, `notifications`, and the gateway host only.
- **No dependencies:** no libraries, no remote scripts, no build step.
- **Logging:** console output never includes passwords, usernames, tokens or page bodies.

## How it works

The extension logs in the same way the gateway's login page does: it fetches the login page, reads the one-time `magic` value, posts your credentials, and reads the `keepalive` address from the response. It then requests that address every 20 minutes to keep the session alive, and logs in again if the session is gone.

For the full design, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Troubleshooting

- **Red badge with "Gateway unreachable":** the network may not be up yet. The extension retries automatically; press **Retry now** to try immediately.
- **"Unexpected gateway page":** the gateway answered with a page the extension doesn't recognise. Please open an issue with the log lines below.
- **"The gateway rejected this username or password":** check for typos and Caps Lock. A saved login is not changed by a failed manual attempt.
- **Paused:** the extension logged in several times in a short period, which can happen when another device is using the same account. Press **Disconnect**, then **Reconnect**.
- **Reading the logs:** open `brave://extensions`, click **service worker** under the extension, and open the Console. Lines beginning with `[iitk-autologin]` describe what happened and are safe to share.

## Project structure

```
manifest.json     Extension manifest (Manifest V3)
background.js     Service worker: login, keepalive, state, scheduling
popup.html        Popup markup
popup.js          Popup logic
popup.css         Popup styles
icons/            Extension icons
images/           Popup banner
docs/
  ARCHITECTURE.md Design of the extension
PRIVACY.md        Privacy policy
SECURITY.md       How to report vulnerabilities
LICENSE           MIT license
```

## Contributing

Bug reports and improvements are welcome: please [open an issue](https://github.com/Sagars314/iitk-gateway-autologin/issues). Please don't paste passwords, `magic` values or keepalive tokens into issues.

For security problems, see [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
