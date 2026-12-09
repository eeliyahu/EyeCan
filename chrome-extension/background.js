// EyeCan for Chrome: the service worker owns the one WebSocket to the local EyeCan server
// (the same server the EyeCan app uses) and forwards gaze to the tab the user is looking at.
// Webcam frames never leave the computer; only gaze coordinates travel over localhost.

const SERVER = 'ws://127.0.0.1:8765';
const REPLACED = 4001; // the server closes an older client when a newer one connects

const state = {
  enabled: false,
  connection: 'off', // off | connecting | open | closed | replaced
  status: '',
  message: '',
  calibrated: null,
  tracking: false,
};

let socket = null;
let retryTimer = null;
let activeTabId = null;
let lastViewport = null;
const unscriptable = new Set();

function setState(patch) {
  let changed = false;
  for (const [key, value] of Object.entries(patch)) {
    if (state[key] !== value) {
      state[key] = value;
      changed = true;
    }
  }
  if (!changed) return;
  chrome.runtime.sendMessage({ type: 'eyecan:state', state }).catch(() => {});
  if (activeTabId !== null) toTab(activeTabId, { type: 'eyecan:state', state });
}

function send(command) {
  if (socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(command));
  return true;
}

function toTab(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message).then(() => true, () => false);
}

// --- connection -----------------------------------------------------------

function connect() {
  clearTimeout(retryTimer);
  if (!state.enabled || socket) return;
  setState({ connection: 'connecting' });
  const ws = new WebSocket(SERVER);
  socket = ws;

  ws.onopen = () => {
    setState({ connection: 'open', message: '' });
    if (lastViewport) send(lastViewport);
    send({ type: 'start' });
    if (activeTabId !== null) activateTab(activeTabId);
  };

  ws.onmessage = (event) => {
    let payload;
    try {
      payload = JSON.parse(event.data);
    } catch {
      return;
    }
    handleServerEvent(payload);
  };

  ws.onclose = (event) => {
    if (socket !== ws) return;
    socket = null;
    const replaced = event.code === REPLACED;
    setState({ connection: replaced ? 'replaced' : 'closed', tracking: false });
    if (activeTabId !== null) toTab(activeTabId, { type: 'eyecan:gaze', tracking: false });
    if (state.enabled && !replaced) retryTimer = setTimeout(connect, 2000);
  };
}

function disconnect() {
  clearTimeout(retryTimer);
  const ws = socket;
  socket = null;
  if (ws) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'stop' }));
    ws.close();
  }
  setState({ connection: 'off', tracking: false, status: '', message: '' });
}

function handleServerEvent(payload) {
  if (payload.type === 'gaze') {
    if (payload.reason === 'calibration_required') setState({ calibrated: false });
    setState({ tracking: payload.tracking === true });
    if (activeTabId !== null) {
      toTab(activeTabId, {
        type: 'eyecan:gaze',
        tracking: payload.tracking === true,
        x: payload.x,
        y: payload.y,
        confident: payload.confident !== false,
      });
    }
  } else if (payload.type === 'status') {
    setState({
      status: payload.status,
      message: payload.message || '',
      calibrated: typeof payload.calibrated === 'boolean' ? payload.calibrated : state.calibrated,
    });
  } else if (payload.type === 'error') {
    setState({ message: payload.message || '' });
  }
}

async function setEnabled(enabled) {
  await chrome.storage.local.set({ enabled });
  state.enabled = enabled;
  if (enabled) connect();
  else disconnect();
  chrome.runtime.sendMessage({ type: 'eyecan:state', state }).catch(() => {});
  chrome.action.setBadgeText({ text: enabled ? 'ON' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#0b6e4f' });
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id !== undefined) activateTab(tab.id);
}

// --- which tab receives the gaze -----------------------------------------

async function activateTab(tabId) {
  const message = { type: 'eyecan:activate', enabled: state.enabled, state };
  if (await toTab(tabId, message)) return;
  // Tabs opened before the extension was installed have no content script yet.
  if (unscriptable.has(tabId)) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['status.js', 'content.js'] });
    await toTab(tabId, message);
  } catch {
    unscriptable.add(tabId); // chrome:// pages, the Web Store, PDF viewer...
  }
}

async function refreshActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const id = tab?.id ?? null;
  if (id === activeTabId) return;
  const previous = activeTabId;
  activeTabId = id;
  if (previous !== null) toTab(previous, { type: 'eyecan:deactivate' });
  if (id !== null) activateTab(id);
}

chrome.tabs.onActivated.addListener(refreshActiveTab);
chrome.windows.onFocusChanged.addListener((windowId) => {
  if (windowId !== chrome.windows.WINDOW_ID_NONE) refreshActiveTab();
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status === 'loading') unscriptable.delete(tabId);
  if (tabId === activeTabId && change.status === 'complete') activateTab(tabId);
});
chrome.tabs.onRemoved.addListener((tabId) => {
  unscriptable.delete(tabId);
  if (tabId === activeTabId) activeTabId = null;
});

// --- messages from the content script and the popup -----------------------

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  switch (message?.type) {
    case 'eyecan:viewport':
      if (sender.tab?.id === activeTabId) {
        lastViewport = { type: 'viewport', viewport: message.viewport };
        send(lastViewport);
      }
      break;
    case 'eyecan:getState':
      reply(state);
      break;
    case 'eyecan:setEnabled':
      setEnabled(message.enabled === true).then(() => reply(state));
      return true;
    case 'eyecan:reconnect':
      if (state.enabled) {
        disconnect();
        state.enabled = true;
        connect();
      }
      reply(state);
      break;
    default:
      break;
  }
  return false;
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-eyecan') setEnabled(!state.enabled);
});

// A sleeping service worker loses its timers; the alarm brings the connection back.
chrome.alarms.create('eyecan-keepalive', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'eyecan-keepalive' && state.enabled && !socket) connect();
});

(async () => {
  const { enabled = false } = await chrome.storage.local.get('enabled');
  state.enabled = enabled;
  chrome.action.setBadgeText({ text: enabled ? 'ON' : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#0b6e4f' });
  await refreshActiveTab();
  if (enabled) connect();
})();
