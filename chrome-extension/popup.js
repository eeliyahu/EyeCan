const APP_URL = 'http://localhost:5173/';

const toggle = document.getElementById('toggle');
const statusEl = document.getElementById('status');
const reconnect = document.getElementById('reconnect');
const dwell = document.getElementById('dwell');
const dwellValue = document.getElementById('dwellValue');
const showDot = document.getElementById('showDot');
const keyDwell = document.getElementById('keyDwell');
const keyValue = document.getElementById('keyValue');

function render(state) {
  const { text, tone } = globalThis.eyecanDescribe(state);
  toggle.setAttribute('aria-pressed', String(state.enabled));
  toggle.textContent = state.enabled ? 'כיבוי שליטה בעיניים' : 'הפעלת שליטה בעיניים';
  statusEl.textContent = text;
  statusEl.className = `status ${tone}`;
  reconnect.hidden = !(state.enabled && (state.connection === 'replaced' || state.connection === 'closed'));
}

chrome.runtime.sendMessage({ type: 'eyecan:getState' }).then(render);
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'eyecan:state') render(message.state);
});

toggle.addEventListener('click', async () => {
  const enabled = toggle.getAttribute('aria-pressed') !== 'true';
  render(await chrome.runtime.sendMessage({ type: 'eyecan:setEnabled', enabled }));
});
reconnect.addEventListener('click', async () => {
  render(await chrome.runtime.sendMessage({ type: 'eyecan:reconnect' }));
});

chrome.storage.local.get({ dwellMs: 1200, keyMs: 500, showDot: true }).then((settings) => {
  keyDwell.value = (settings.keyMs / 1000).toFixed(1);
  keyValue.textContent = keyDwell.value;
  dwell.value = (settings.dwellMs / 1000).toFixed(1);
  dwellValue.textContent = dwell.value;
  showDot.checked = settings.showDot;
});
dwell.addEventListener('input', () => {
  dwellValue.textContent = Number(dwell.value).toFixed(1);
  chrome.storage.local.set({ dwellMs: Math.round(Number(dwell.value) * 1000) });
});
keyDwell.addEventListener('input', () => {
  keyValue.textContent = Number(keyDwell.value).toFixed(1);
  chrome.storage.local.set({ keyMs: Math.round(Number(keyDwell.value) * 1000) });
});
showDot.addEventListener('change', () => chrome.storage.local.set({ showDot: showDot.checked }));

document.getElementById('openApp').addEventListener('click', () => chrome.tabs.create({ url: APP_URL }));
