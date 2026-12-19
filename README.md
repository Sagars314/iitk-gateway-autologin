# IITK Gateway Auto-Login

Logs in to the IITK Fortinet gateway and keeps the session alive (refreshes every 20 min; the gateway timeout is 40 min). Re-logs in automatically after sleep, Wi-Fi drops or expiry.

## Install (Brave / Chrome / Edge)
1. Open `brave://extensions` (or `chrome://extensions`, `edge://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this folder.
4. Pin the extension, click it, enter your username and password, leave **Remember on this device** ticked (or untick it before connecting to keep credentials in memory only), and press **Connect**.

## How it works
GET login page -> read `magic` + `4Tredir` -> POST credentials -> read `keepalive?TOKEN` from the response -> refresh that URL on a timer -> if the session dies, log in again.

## Safety behaviour
- Wrong password: stops immediately, clears credentials, notifies you (no retry loop).
- Gateway unreachable: exponential backoff, max 10 min.
- More than 4 automatic re-logins in 15 min (e.g. another device fighting for the account): pauses and asks you to resume.
- A rejected saved password is erased automatically so it is never retried in a loop.

- **Disconnect** logs out of the gateway, stops keepalive refreshes, and keeps your saved login so the extension stays disconnected until you press **Reconnect** (it will not auto-connect on restart while disconnected).
- **Disconnect & forget credentials** logs out of the gateway and erases both the in-memory and saved credentials.

See PRIVACY.md. **Remember on this device** is ticked by default (saving credentials unencrypted in your browser profile so the extension can log in automatically on startup); untick it before connecting to keep credentials in memory only.

## Status
Beta. Built and reviewed, but still being tested against the live gateway. Issues and pull requests are welcome.

## Disclaimer
Unofficial student project. Not affiliated with or endorsed by IIT Kanpur or the Computer Centre.

## Verify it yourself
- All network calls are in `background.js`, and every one goes to `https://gateway.iitk.ac.in:1003`. Search the code for `fetch(`.
- Credentials are stored only in `chrome.storage.session` (RAM) and, if you tick "Remember on this device", in `chrome.storage.local`. Search for `storage.`.
- `manifest.json` lists the only permissions the extension has.
- There is no analytics, remote code, or third-party library.
- The popup links to this repo and its issue tracker. If you spot a bug, a security concern, or an improvement, please open an issue.
