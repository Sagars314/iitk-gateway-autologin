# Privacy Policy: IITK Gateway Auto-Login

- The extension talks **only** to `https://gateway.iitk.ac.in:1003`. No other servers, no analytics, no tracking.
- **"Remember on this device"** is ticked by default and can be unticked before connecting. When ticked, your username and password are saved **unencrypted** in `chrome.storage.local` within your browser profile so the extension can log in automatically when the browser starts. Do not leave this enabled on shared or public computers. When unticked, your username and password are held in `chrome.storage.session` (**RAM only**) and are cleared when you close the browser.
- Pressing **"Disconnect"** logs out of the gateway, stops keepalive refreshes, and keeps your saved login while staying disconnected until you press **Reconnect**. Pressing **"Disconnect & forget credentials"** logs out and erases everything (both in-memory and saved credentials). An automatic login rejected by the gateway also erases the saved copy.
- The gateway session token is kept only in session memory and is never saved to disk.
- Nothing is synced, uploaded, or shared with the developer or any third party.
- Permissions: `storage` (session memory, plus optional local device storage if enabled), `alarms` (periodic keepalive), `notifications` (login failure alerts), and access to the IITK gateway host only.
