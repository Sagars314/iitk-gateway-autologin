<p align="center">
  <img src="icons/icon128.png" width="112" alt="IITK Gateway Auto-Login icon" />
</p>

<h1 align="center">IITK Gateway Auto-Login</h1>

<p align="center">
  <strong>Automatically log in to the IIT Kanpur network gateway and keep your session alive.</strong><br />
  An unofficial browser extension for IIT Kanpur students.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-beta-orange" alt="Status: beta" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Manifest-V3-4285F4?logo=googlechrome&logoColor=white" alt="Manifest V3" />
  <a href="https://github.com/Sagars314/iitk-gateway-autologin/releases"><img src="https://img.shields.io/github/v/release/Sagars314/iitk-gateway-autologin?include_prereleases&display_name=tag&logo=github" alt="Latest release" /></a>
</p>

<p align="center">
  <a href="https://github.com/Sagars314/iitk-gateway-autologin/stargazers"><img src="https://img.shields.io/github/stars/Sagars314/iitk-gateway-autologin?style=flat&logo=github" alt="GitHub stars" /></a>
  <a href="https://github.com/Sagars314/iitk-gateway-autologin/issues"><img src="https://img.shields.io/github/issues/Sagars314/iitk-gateway-autologin?logo=github" alt="GitHub issues" /></a>
  <img src="https://img.shields.io/github/last-commit/Sagars314/iitk-gateway-autologin?logo=github" alt="Last commit" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Brave-supported-FB542B?logo=brave&logoColor=white" alt="Brave" />
  <img src="https://img.shields.io/badge/Chrome-supported-4285F4?logo=googlechrome&logoColor=white" alt="Chrome" />
  <img src="https://img.shields.io/badge/Edge-supported-0078D7?logo=microsoftedge&logoColor=white" alt="Edge" />
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#installation">Installation</a> ·
  <a href="#usage">Usage</a> ·
  <a href="#privacy--data-storage">Privacy</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#troubleshooting">Troubleshooting</a> ·
  <a href="#contributing">Contributing</a>
</p>

---

## Overview

IITK Gateway Auto-Login logs in to the IIT Kanpur Fortinet gateway (`gateway.iitk.ac.in:1003`) and keeps your network session alive. No more typing credentials, logging in again after a network interruption, or keeping a keepalive tab open.

It works in Chromium-based browsers that support Manifest V3, including Brave, Chrome and Edge.

> **Status:** beta. Bug reports, suggestions and pull requests are welcome.
>
> **Disclaimer:** independent student project. It is not affiliated with, endorsed by, or supported by IIT Kanpur or its Computer Centre.

## Features

- **Automatic login:** logs in to the gateway when the browser starts.
- **Session keepalive:** refreshes the session every 20 minutes, well inside the gateway's 40-minute timeout.
- **Automatic recovery:** logs in again after sleep, Wi-Fi drops or session expiry.
- **Smart retries:** retries when the network isn't up yet, with a **Retry now** button.
- **Optional saved login:** "Remember on this device" is ticked by default and easy to untick.
- **Flexible disconnect:** disconnect and keep your saved login, or disconnect and erase everything.
- **Rejection handling:** stops immediately when the gateway rejects the password, with no retry loop.
- **Privacy-focused:** no analytics, tracking, third-party code or requests to any other site.

## Installation

The extension is not on the Chrome Web Store yet. Install it from source:

1. Get the code, either way:
   - Download the latest release from the [Releases page](https://github.com/Sagars314/iitk-gateway-autologin/releases) and unzip it, or
   - Clone the repository:
     ```bash
     git clone https://github.com/Sagars314/iitk-gateway-autologin.git
     ```
2. Open your browser's extensions page:
   - Brave: `brave://extensions`
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the folder that contains `manifest.json`.
5. Pin the extension to the toolbar.

## Usage

1. Click the extension icon.
2. Enter your gateway username and password.
3. Leave **Remember on this device** ticked for automatic login on every browser start, or untick it to keep your login in memory only.
4. Press **Connect**.

Once connected, the extension manages the session by itself.

### Toolbar badge

| Badge | Meaning |
|---|---|
| 🟢 **ON** | Connected to the gateway |
| 🟠 **...** | Logging in |
| ⚪ **OFF** (grey) | Disconnected by you |
| 🔴 **OFF** (red) | Something is wrong; open the popup for details |

### Buttons

| Button | What it does |
|---|---|
| **Connect** | Logs in with the username and password you typed. |
| **Use saved login** | Logs in with the login saved on this device. |
| **Reconnect** | Logs in again after you pressed Disconnect. |
| **Retry now** | Tries again immediately while the gateway is unreachable. |
| **Disconnect** | Logs out and stops the keepalive. Your saved login is kept, and the extension stays disconnected, even after a browser restart, until you press Reconnect. |
| **Disconnect & forget credentials** | Logs out and erases the saved login and everything held in memory. |
| **Forget saved login** | Erases the saved login without connecting. |

## Privacy & Data Storage

| Mode | Where your login is kept | When it is erased |
|---|---|---|
| **Remember on this device** ticked (default) | `chrome.storage.local`, **unencrypted**, in your browser profile on disk | When you press a Forget button, or when an automatic login with it is rejected |
| Unticked | `chrome.storage.session`, in memory only | When you close the browser, or press Disconnect & forget |

- The gateway session token is kept in memory only and is never written to disk.
- Requests go only to `https://gateway.iitk.ac.in:1003`.
- There are no analytics, telemetry, remote scripts or third-party services.
- **Don't leave "Remember on this device" ticked on shared or public computers.** Anyone with access to your operating-system account could read the saved password from the browser profile.

Full details: [PRIVACY.md](PRIVACY.md).

## How it works

The extension follows the same login flow as the gateway's web page:

1. Fetches the gateway login page.
2. Reads the one-time `magic` value.
3. Posts your credentials.
4. Reads the keepalive address from the response.
5. Requests that address every 20 minutes to keep the session alive.
6. Logs in again if the session expires or becomes invalid.

A background service worker handles authentication, scheduling, state and recovery. Design details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Troubleshooting

| Problem | What to do |
|---|---|
| **Gateway unreachable** | Check your network. The extension retries automatically; press **Retry now** to try immediately. |
| **Unexpected gateway page** | The gateway answered with a page the extension doesn't recognise. Please [open an issue](https://github.com/Sagars314/iitk-gateway-autologin/issues) with the log lines below. |
| **Username or password rejected** | Check for typos and Caps Lock. A failed manual attempt doesn't change your saved login. |
| **Paused** | The extension logged in several times in a short period, which can happen when another device uses the same account. It resumes by itself after a short while, or you can press **Retry now** to resume immediately. |

### Diagnostics

1. Open the extension popup.
2. Expand **Diagnostics**.
3. Press **Copy** and paste the output into your issue.

The diagnostics output contains only timestamps, state names and error names, and no passwords, usernames, tokens or page contents.

### Reading the logs

1. Open your browser's extensions page.
2. Find **IITK Gateway Auto-Login** and click **service worker**.
3. Open the **Console**.
4. Look for lines that begin with `[iitk-autologin]`.

The logs never include passwords, usernames, tokens or page contents, but check them before sharing anyway.

## Security & Verification

You can check what the extension does:

| What to inspect | Where |
|---|---|
| Network requests | Search for `fetch(` in `background.js`. It appears once, and every request goes to the gateway. |
| Credential storage | Search for `storage.` in the source. |
| Permissions | `manifest.json`: `storage`, `alarms`, `notifications`, and the gateway host only. |
| Dependencies | None. No libraries, remote scripts or build step. |
| Logging | Console output excludes credentials and session tokens. |

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Project structure

```text
iitk-gateway-autologin/
├── manifest.json        # Manifest V3 configuration
├── background.js        # Service worker: login, keepalive, scheduling
├── popup.html           # Popup markup
├── popup.js             # Popup logic
├── popup.css            # Popup styles
├── icons/               # Extension icons
├── images/              # Popup banner
├── docs/
│   └── ARCHITECTURE.md  # How the extension is built
├── PRIVACY.md           # Privacy policy
├── SECURITY.md          # How to report vulnerabilities
└── LICENSE              # MIT license
```

## Contributing

Contributions are welcome.

- Found a bug or have an idea? [Open an issue](https://github.com/Sagars314/iitk-gateway-autologin/issues).
- Have a fix? Send a pull request.
- Found a security problem? Follow [SECURITY.md](SECURITY.md).

Please don't paste passwords, `magic` values or keepalive tokens into issues or pull requests.

## License

Released under the [MIT License](LICENSE).

<p align="center">
  Made with ❤️ for the IIT Kanpur community.
</p>
