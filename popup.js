const $ = id => document.getElementById(id);
const USERNAME_RE = /^[A-Za-z0-9._-]+$/;

const LABELS = {
  connected:       ['green', 'Connected'],
  connecting:      ['amber', 'Connecting...'],
  reconnecting:    ['amber', 'Reconnecting...'],
  offline:         ['red',   'Gateway unreachable'],
  paused:          ['red',   'Paused'],
  bad_credentials: ['red',   'Login rejected'],
  disconnected:    ['grey',  'Disconnected']
};

function fmtTime(ts) {
  return ts ? new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
}

function render(s) {
  if (!s) return;
  const active = s.active;
  $('loginView').hidden = active;
  $('activeView').hidden = !active;

  const label = LABELS[s.status];
  $('statusRow').hidden = !label;
  if (label) {
    $('dot').className = 'dot ' + label[0];
    $('statusText').textContent =
      s.status === 'offline' && s.message?.startsWith('Unexpected response')
        ? 'Unexpected gateway page'
        : label[1];
  }

  let detail = s.message || '';
  if (s.status === 'connected' && s.lastOkAt) detail = 'Last refreshed at ' + fmtTime(s.lastOkAt);
  if (s.status === 'disconnected') detail = 'You are disconnected. Press Reconnect to log in again.';
  $('detail').hidden = !detail || s.status === 'bad_credentials';
  $('detail').textContent = detail;

  $('error').hidden = s.status !== 'bad_credentials';
  if (s.status === 'bad_credentials') {
    $('error').textContent = s.message + (s.saved ? ' Your previously saved login has not been changed.' : '');
  }

  const canReconnect = !s.active && s.status === 'disconnected' && (s.hasCreds || s.saved);
  $('savedNote').hidden = !s.saved;
  $('retryBtn').hidden = s.status !== 'offline' && s.status !== 'reconnecting';
  $('reconnectBtn').hidden = !canReconnect;
  $('useSavedBtn').hidden = canReconnect || s.active || !s.saved;
  $('forgetSavedBtn').hidden = s.active || !(s.hasCreds || s.saved);

  if (!s.active && s.savedUsername && !$('username').value) {
    $('username').value = s.savedUsername;
  }
  updateStorageNote();
}

async function refreshStatus() {
  render(await chrome.runtime.sendMessage({ type: 'getStatus' }));
}

$('useSavedBtn').addEventListener('click', async () => {
  $('useSavedBtn').disabled = true;
  try {
    const state = await chrome.runtime.sendMessage({ type: 'useSaved' });
    render(state);
  } finally {
    $('useSavedBtn').disabled = false;
  }
});

$('connectBtn').addEventListener('click', async () => {
  const username = $('username').value.trim();
  const password = $('password').value;
  if (!USERNAME_RE.test(username)) { $('error').hidden = false; $('error').textContent = 'Enter a valid username.'; return; }
  if (!password) { $('error').hidden = false; $('error').textContent = 'Enter your password.'; return; }

  $('connectBtn').disabled = true;
  $('connectBtn').textContent = 'Connecting...';
  $('error').hidden = true;
  try {
    const state = await chrome.runtime.sendMessage({
      type: 'connect', username, password, remember: $('remember').checked
    });
    $('password').value = '';           // don't keep it in the popup
    render(state);
  } finally {
    $('connectBtn').disabled = false;
    $('connectBtn').textContent = 'Connect';
  }
});

$('retryBtn').addEventListener('click', async () => {
  $('retryBtn').disabled = true;
  try {
    const state = await chrome.runtime.sendMessage({ type: 'retryNow' });
    render(state);
  } finally {
    $('retryBtn').disabled = false;
  }
});

$('disconnectBtn').addEventListener('click', async () => {
  $('disconnectBtn').disabled = true;
  try {
    const state = await chrome.runtime.sendMessage({ type: 'disconnect' });
    render(state);
  } finally {
    $('disconnectBtn').disabled = false;
  }
});

$('reconnectBtn').addEventListener('click', async () => {
  $('reconnectBtn').disabled = true;
  try {
    const state = await chrome.runtime.sendMessage({ type: 'reconnect' });
    render(state);
  } finally {
    $('reconnectBtn').disabled = false;
  }
});

async function handleForget(btn) {
  btn.disabled = true;
  try {
    const state = await chrome.runtime.sendMessage({ type: 'forget' });
    $('password').value = '';
    render(state);
  } finally {
    btn.disabled = false;
  }
}

$('forgetBtn').addEventListener('click', () => handleForget($('forgetBtn')));
$('forgetSavedBtn').addEventListener('click', () => handleForget($('forgetSavedBtn')));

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
  if (s?.status === 'offline') {
    s = await chrome.runtime.sendMessage({ type: 'retryNow' });
    render(s);
  }
})();
