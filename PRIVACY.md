# Privacy Policy: IITK Gateway Auto-Login

- The extension talks **only** to `https://gateway.iitk.ac.in:1003`. No other servers, no analytics, no tracking.
- By default, your username and password are held in `chrome.storage.session` (**RAM only**) and are erased when you close the browser or press "Disconnect & forget credentials".
- If you opt into **"Remember on this device"**, your username and password are saved **unencrypted** in `chrome.storage.local` within your browser profile so the extension can log in automatically when the browser starts. Do not enable this on shared or public computers. Disconnecting or a rejected login erases this saved copy.
- The gateway session token is kept only in session memory and is never saved to disk.
- Nothing is synced, uploaded, or shared with the developer or any third party.
- Permissions: `storage` (session memory, plus optional local device storage if enabled), `alarms` (periodic keepalive), `notifications` (login failure alerts), and access to the IITK gateway host only.
