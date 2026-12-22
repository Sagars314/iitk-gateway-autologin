// IITK Gateway Auto-Login: background service worker
// Credentials and the session token live in chrome.storage.session (RAM) by default.
// If the user opts into "Remember on this device", credentials are also saved
// unencrypted in chrome.storage.local so the extension can log in automatically on
// browser start. The session token is never saved to disk. Nothing is sent
// anywhere except the IITK gateway.

const BASE = 'https://gateway.iitk.ac.in:1003';
const LOGIN_URL = BASE + '/login?';
const REFRESH_EVERY_MS = 20 * 60 * 1000;   // gateway timeout is 40 min; refresh well before
const SESSION_MAX_AGE_MS = 40 * 60 * 1000;
const WAKE_GAP_MS = 2 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15000;
const MAX_AUTO_RELOGINS = 4;               // login-war protection...
const RELOGIN_WINDOW_MS = 15 * 60 * 1000;  // ...within this window
const MAX_DIAG = 20;

class BadCredentialsError extends Error {}

// ---------- state (session storage only) ----------
const DEFAULT_STATE = {
  active: false,        // true while we are managing a session
  status: 'idle',       // idle | connecting | connected | reconnecting | offline | bad_credentials | paused | disconnected
  message: '',
  keepaliveUrl: null,
  lastOkAt: 0,
  nextAttemptAt: 0,
  failures: 0,
  loginTimes: []
};

const DIAG_EVENTS = new Set(['state', 'login_err', 'refresh_err', 'retry', 'wake', 'stale_reset', 'alarm']);
let diagQueue = Promise.resolve();

function addDiag(ev, code = '', extra = {}) {
  if (!DIAG_EVENTS.has(ev)) return diagQueue;
  const entry = {
    ts: Date.now(),
    ev,
    from: typeof extra.from === 'string' ? extra.from : '',
    to: typeof extra.to === 'string' ? extra.to : '',
    code: typeof code === 'string' ? code : '',
    http: typeof extra.http === 'number' ? extra.http : null
  };
  const p = diagQueue.then(async () => {
    const { diag } = await chrome.storage.session.get('diag');
    const next = [...(Array.isArray(diag) ? diag : []), entry].slice(-MAX_DIAG);
    await chrome.storage.session.set({ diag: next });
  });
  diagQueue = p.catch(() => {});
  return p;
}

async function getState() {
  const { state } = await chrome.storage.session.get('state');
  return { ...DEFAULT_STATE, ...(state || {}) };
}

async function setState(patch) {
  const prev = await getState();
  const s = { ...prev, ...patch };
  await chrome.storage.session.set({ state: s });
  updateBadge(s);
  if (patch.status && patch.status !== prev.status) {
    await addDiag('state', '', { from: prev.status, to: s.status });
  }
  return s;
}

function publicState(s) {
  // Never hand the session token to the popup
  const { keepaliveUrl, ...rest } = s;
  return { ...rest, hasSession: !!keepaliveUrl };
}

async function fullStatus() {
  const [{ saved, paused }, { creds, diag }] = await Promise.all([
    chrome.storage.local.get(['saved', 'paused']),
    chrome.storage.session.get(['creds', 'diag'])
  ]);
  return {
    ...publicState(await getState()),
    saved: !!saved,
    savedUsername: saved?.username || '',
    hasCreds: !!creds,
    paused: !!paused,
    diag: Array.isArray(diag) ? diag : []
  };
}

function updateBadge(s) {
  let text = '', color = '#777';
  if (s.status === 'connected') { text = 'ON'; color = '#2e9e4f'; }
  else if (s.status === 'connecting' || s.status === 'reconnecting') { text = '...'; color = '#e0a100'; }
  else if (s.status === 'disconnected') { text = 'OFF'; color = '#777'; }
  else if (s.status !== 'idle') { text = 'OFF'; color = '#cc3b3b'; }
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
}

async function getCreds() {
  const { creds } = await chrome.storage.session.get('creds');
  return creds || null;
}

let loginInFlight = false;

// ---------- serialise all network work ----------
let queue = Promise.resolve();
function enqueue(fn) {
  const p = queue.then(fn);
  queue = p.catch(() => {});
  return p;
}

// ---------- helpers ----------
async function fetchText(url, options = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { credentials: 'include', cache: 'no-store', signal: ctrl.signal, ...options });
    return { status: res.status, url: res.url, text: await res.text() };
  } finally {
    clearTimeout(timer);
  }
}

// Collect name/value pairs of all <input> tags (attribute order independent)
function parseInputs(html) {
  const out = {};
  for (const tag of html.match(/<input\b[^>]*>/gi) || []) {
    const name = /\bname\s*=\s*"([^"]*)"/i.exec(tag);
    const value = /\bvalue\s*=\s*"([^"]*)"/i.exec(tag);
    if (name && name[1]) out[name[1]] = value ? value[1] : '';
  }
  return out;
}

function extractKeepalive(html) {
  const m = /(https:\/\/gateway\.iitk\.ac\.in:1003\/keepalive\?[A-Za-z0-9]+)/.exec(html);
  return m ? m[1] : null;
}

function looksLikeLoginForm(html) {
  return /name\s*=\s*"magic"/i.test(html) || /name\s*=\s*"password"/i.test(html);
}

function maskTokens(url) {
  return String(url || '').replace(/\?.*$/, '?XXXX');
}

function describePage(page) {
  const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(page.text);
  return {
    status: page.status,
    url: maskTokens(page.url),
    length: page.text.length,
    title: titleMatch ? titleMatch[1].trim().slice(0, 80) : '',
    hasMagic: /magic/i.test(page.text),
    hasPassword: /password/i.test(page.text),
    hasKeepalive: /keepalive/i.test(page.text),
    hasCountdown: /countdown/i.test(page.text),
    hasLogout: /logout/i.test(page.text)
  };
}

async function notify(title, message) {
  try {
    await chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon128.png', title, message });
  } catch (_) { /* notifications are optional */ }
}

// ---------- login ----------
async function doLogin(creds) {
  const page = await fetchText(LOGIN_URL);
  const form = parseInputs(page.text);
  if (!form.magic) {
    const existing = extractKeepalive(page.url) || extractKeepalive(page.text);
    if (existing) return existing;
    console.warn('[iitk-autologin] step=getLogin unrecognised login page', describePage(page));
    throw new Error('Login page not recognised');
  }
  const body = new URLSearchParams({
    '4Tredir': form['4Tredir'] || LOGIN_URL,
    magic: form.magic,
    username: creds.username,
    password: creds.password
  });
  const res = await fetchText(BASE + '/', { method: 'POST', body });
  const url = extractKeepalive(res.text);
  if (url) return url;
  if (looksLikeLoginForm(res.text)) throw new BadCredentialsError('Login rejected');
  console.warn('[iitk-autologin] step=post unexpected', describePage(res));
  throw new Error('Unexpected response from gateway');
}

function backoffMs(failures) {
  return Math.min(15000 * Math.pow(2, Math.max(0, failures - 1)), 60000);
}

function classifyError(err, step = 'unknown') {
  console.warn('[iitk-autologin] step=' + step, err?.name, err?.message);
  if (err?.name === 'TypeError' || err?.name === 'AbortError') {
    return 'Cannot reach the gateway (network). Retrying automatically.';
  }
  return `Unexpected response from the gateway: ${err?.message}. Retrying automatically.`;
}

async function recoverStaleState() {
  const s = await getState();
  if ((s.status === 'connecting' || s.status === 'reconnecting') && !loginInFlight) {
    await addDiag('stale_reset', 'interrupted', { from: s.status, to: 'offline' });
    return setState({ status: 'offline', nextAttemptAt: 0 });
  }
  return s;
}

async function attemptLogin(manual) {
  loginInFlight = true;
  try {
    const creds = await getCreds();
    if (!creds) { await setState({ active: false, status: 'idle', message: '' }); return; }

    let s = await getState();
    const now = Date.now();
    const recent = s.loginTimes.filter(t => now - t < RELOGIN_WINDOW_MS);
    if (!manual && recent.length >= MAX_AUTO_RELOGINS) {
      await setState({
        status: 'paused', loginTimes: recent,
        message: 'Logged in too many times in a short period. Is this account used on another device? Press Retry now to resume.'
      });
      notify('IITK Auto-Login paused', 'Too many re-logins. Another device may be using this account.');
      return;
    }

    await setState({ status: manual ? 'connecting' : 'reconnecting', message: '', loginTimes: manual ? [] : recent });

    try {
      const url = await doLogin(creds);
      s = await getState();
      await setState({
        status: 'connected', message: '', keepaliveUrl: url, lastOkAt: Date.now(),
        failures: 0, nextAttemptAt: 0, loginTimes: [...s.loginTimes, Date.now()]
      });
    } catch (err) {
      await addDiag('login_err', err?.name || 'Error');
      if (err instanceof BadCredentialsError) {
        if (manual === false) await chrome.storage.local.remove('saved');
        await chrome.storage.session.remove('creds');
        await setState({
          active: false, status: 'bad_credentials', keepaliveUrl: null,
          message: 'The gateway rejected this username or password. Check for typos and Caps Lock.'
        });
        notify('IITK Auto-Login stopped', 'Login was rejected. Please re-enter your credentials.');
      } else {
        s = await getState();
        const failures = s.failures + 1;
        await setState({
          status: 'offline', failures, nextAttemptAt: Date.now() + backoffMs(failures),
          message: classifyError(err, 'login')
        });
      }
    }
  } finally {
    loginInFlight = false;
  }
}

// ---------- keepalive refresh ----------
async function refresh() {
  const s = await recoverStaleState();
  if (!s.active || s.status === 'disconnected') return;
  const now = Date.now();
  if (!s.keepaliveUrl || !s.lastOkAt || s.lastOkAt > now || now - s.lastOkAt >= SESSION_MAX_AGE_MS) {
    if (s.keepaliveUrl) await setState({ keepaliveUrl: null });
    return attemptLogin(false);
  }

  try {
    const res = await fetchText(s.keepaliveUrl);
    if (/countdown/i.test(res.text) && /keepalive/i.test(res.text)) {
      await setState({
        status: 'connected', message: '', lastOkAt: Date.now(), failures: 0, nextAttemptAt: 0,
        keepaliveUrl: extractKeepalive(res.text) || s.keepaliveUrl
      });
    } else {
      // Session is gone (login page, error page, anything unexpected) -> log in again
      console.warn('[iitk-autologin] step=refresh not-keepalive', describePage(res));
      await attemptLogin(false);
    }
  } catch (err) {
    await addDiag('refresh_err', err?.name || 'Error');
    const failures = s.failures + 1;
    await setState({
      status: 'offline', failures, nextAttemptAt: Date.now() + backoffMs(failures),
      message: classifyError(err, 'refresh')
    });
  }
}

async function tick() {
  ensureAlarm();
  let s = await recoverStaleState();
  const now = Date.now();
  const { lastTickAt } = await chrome.storage.session.get('lastTickAt');
  await chrome.storage.session.set({ lastTickAt: now });
  let wake = false;
  if (lastTickAt && (now - lastTickAt > WAKE_GAP_MS || lastTickAt > now)) {
    wake = true;
    await addDiag('wake', 'gap');
    s = await setState({ nextAttemptAt: 0, failures: 0 });
  }
  if (!s.active || s.status === 'disconnected' || s.status === 'bad_credentials') return;
  if (s.status === 'paused') {
    const recent = s.loginTimes.filter(t => now - t < RELOGIN_WINDOW_MS);
    if (recent.length >= MAX_AUTO_RELOGINS) return;
    await setState({ loginTimes: recent });
  }
  const nextAttemptAt = s.nextAttemptAt - now > 60000 ? 0 : s.nextAttemptAt;
  if (now < nextAttemptAt) return;
  if (s.status === 'connected' && !wake && s.lastOkAt <= now && now - s.lastOkAt < REFRESH_EVERY_MS) return;
  await refresh();
}

async function retryNow() {
  const s = await recoverStaleState();
  if (!s.active || s.status === 'disconnected' || s.status === 'bad_credentials') {
    await addDiag('retry', 'ignored', { from: s.status });
    return;
  }
  await addDiag('retry', 'ran', { from: s.status });
  await setState({ nextAttemptAt: 0, failures: 0, keepaliveUrl: null });
  await attemptLogin(true);
}

// ---------- user actions ----------
async function logoutBestEffort() {
  const s = await getState();
  if (s.keepaliveUrl) {
    try { await fetchText(BASE + '/logout?' + s.keepaliveUrl.split('?')[1]); } catch (_) {}
  }
}

async function connect(username, password, remember) {
  await chrome.storage.local.remove('paused');
  await chrome.storage.session.set({ creds: { username, password } });
  await setState({ ...DEFAULT_STATE, active: true, status: 'connecting' });
  await attemptLogin(true);
  const s = await getState();
  if (s.status === 'connected') {
    if (remember) await chrome.storage.local.set({ saved: { username, password } });
    else await chrome.storage.local.remove('saved');
  }
  return fullStatus();
}

async function disconnect() {
  await logoutBestEffort();
  await setState({ ...DEFAULT_STATE, active: false, status: 'disconnected', keepaliveUrl: null });
  await chrome.storage.local.set({ paused: true });
  return fullStatus();
}

async function forget() {
  await logoutBestEffort();
  await chrome.storage.session.remove(['creds', 'state', 'diag']);
  await chrome.storage.local.remove(['saved', 'paused']);
  updateBadge(DEFAULT_STATE);
  return fullStatus();
}

async function reconnect() {
  const { saved } = await chrome.storage.local.get('saved');
  const creds = (await getCreds()) || saved;
  if (!creds) return fullStatus();
  await chrome.storage.local.remove('paused');
  await chrome.storage.session.set({ creds: { username: creds.username, password: creds.password } });
  await setState({ ...DEFAULT_STATE, active: true, status: 'connecting' });
  await attemptLogin(true);
  return fullStatus();
}

async function autoConnect() {
  const { saved, paused } = await chrome.storage.local.get(['saved', 'paused']);
  if (paused) return;
  const s = await getState();
  if (saved && !s.active) await connect(saved.username, saved.password, true);
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  ensureAlarm();
  (async () => {
    if (msg.type === 'getStatus') return fullStatus();
    if (msg.type === 'connect') return enqueue(() => connect(String(msg.username), String(msg.password), !!msg.remember));
    if (msg.type === 'useSaved') {
      const { saved } = await chrome.storage.local.get('saved');
      if (!saved) return fullStatus();
      await chrome.storage.local.remove('paused');
      return enqueue(() => connect(saved.username, saved.password, true)).then(fullStatus);
    }
    if (msg.type === 'disconnect') return enqueue(disconnect);
    if (msg.type === 'forget') return enqueue(forget);
    if (msg.type === 'reconnect') return enqueue(reconnect);
    if (msg.type === 'retryNow') return enqueue(retryNow).then(fullStatus);
  })().catch(() => fullStatus().catch(() => DEFAULT_STATE)).then(sendResponse);
  return true; // async response
});

// ---------- scheduling ----------
function ensureAlarm() {
  chrome.alarms.get('tick', a => {
    if (!a) {
      chrome.alarms.create('tick', { periodInMinutes: 0.5 });
      addDiag('alarm', 'created');
    }
  });
}
chrome.runtime.onInstalled.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(ensureAlarm);
chrome.runtime.onStartup.addListener(() => enqueue(autoConnect));
chrome.runtime.onInstalled.addListener(() => enqueue(autoConnect));
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'tick') enqueue(tick); });
ensureAlarm();
