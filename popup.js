const $ = id => document.getElementById(id);
const USERNAME_RE = /^[A-Za-z0-9._-]+$/;

const LABELS = {
  connected:       ['green', 'Connected'],
  connecting:      ['amber', 'Connecting...'],
  reconnecting:    ['amber', 'Reconnecting...'],
  offline:         ['red',   'Gateway unreachable'],
  paused:          ['red',   'Paused'],
  bad_credentials: ['red',   'Login rejected']
};

function fmtTime(ts) {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

function render(s) {
  const active = s.active;
  $('loginView').hidden = active;
  $('activeView').hidden = !active;

  const label = LABELS[s.status];
  $('statusRow').hidden = !label;
  if (label) {
    $('dot').className = 'dot ' + label[0];
    $('statusText').textContent = label[1];
  }

  let detail = s.message || '';
  if (s.status === 'connected' && s.lastOkAt) detail = 'Last refreshed at ' + fmtTime(s.lastOkAt);
  $('detail').hidden = !detail || s.status === 'bad_credentials';
  $('detail').textContent = detail;

  $('error').hidden = s.status !== 'bad_credentials';
  if (s.status === 'bad_credentials') $('error').textContent = s.message;

  $('savedNote').hidden = !s.saved;
  $('retryBtn').hidden = s.status !== 'offline' && s.status !== 'reconnecting';

  if (!s.active) $('remember').checked = !!s.saved;
  updateStorageNote();
}

async function refreshStatus() {
  render(await chrome.runtime.sendMessage({ type: 'getStatus' }));
}

$('connectBtn').addEventListener('click', async () => {
  const username = $('username').value.trim();
  const password = $('password').value;
  if (!USERNAME_RE.test(username)) { $('error').hidden = false; $('error').textContent = 'Enter a valid username.'; return; }
  if (!password) { $('error').hidden = false; $('error').textContent = 'Enter your password.'; return; }

  $('connectBtn').disabled = true;
  $('connectBtn').textContent = 'Connecting...';
  $('error').hidden = true;
  const state = await chrome.runtime.sendMessage({
    type: 'connect', username, password, remember: $('remember').checked
  });
  $('password').value = '';           // don't keep it in the popup
  $('connectBtn').disabled = false;
  $('connectBtn').textContent = 'Connect';
  render(state);
});

$('retryBtn').addEventListener('click', async () => {
  $('retryBtn').disabled = true;
  const state = await chrome.runtime.sendMessage({ type: 'retryNow' });
  $('retryBtn').disabled = false;
  render(state);
});

$('disconnectBtn').addEventListener('click', async () => {
  $('disconnectBtn').disabled = true;
  const state = await chrome.runtime.sendMessage({ type: 'disconnect' });
  $('disconnectBtn').disabled = false;
  render(state);
});

chrome.storage.onChanged.addListener((_c, area) => { if (area === 'session') refreshStatus(); });
function updateStorageNote() {
  const on = $('remember').checked;
  $('rememberWarn').hidden = !on;
  $('storageNote').textContent = on
    ? 'Your login is saved on this device so the extension can reconnect automatically.'
    : 'Your login is kept in memory only and is cleared when you close the browser.';
}
$('remember').addEventListener('change', updateStorageNote);
updateStorageNote();
(async () => {
  let s = await chrome.runtime.sendMessage({ type: 'getStatus' });
  render(s);
  if (s.status === 'offline') {
    s = await chrome.runtime.sendMessage({ type: 'retryNow' });
    render(s);
  }
})();
