// EyeCan for Chrome, page side: draws the gaze dot and selects links, buttons and fields
// by dwell, the same way the EyeCan app does. A floating gaze bar adds scroll, back and pause.
(() => {
  const alive = () => {
    try {
      return Boolean(chrome.runtime?.id);
    } catch {
      return false;
    }
  };
  // After the extension reloads, an orphaned copy may still sit in the page: replace it.
  if (globalThis.__eyecanContent?.alive()) return;
  globalThis.__eyecanContent?.destroy();

  const GRACE = 350; // a blink or short glance away pauses the dwell instead of resetting it
  const COOLDOWN = 700; // no new dwell right after a selection
  const REPEAT_MS = 650; // holding the gaze on a scroll button keeps scrolling
  const SNAP = 48; // a gaze this close to a link still selects it
  const KEEP = 24; // the current target keeps the gaze while it stays this close
  const CLICKABLE = [
    'a[href]', 'button', 'input:not([type=hidden])', 'select', 'textarea', 'summary', 'label[for]',
    '[role=button]', '[role=link]', '[role=tab]', '[role=menuitem]', '[role=checkbox]',
    '[role=radio]', '[role=switch]', '[role=option]', '[contenteditable=""]',
    '[contenteditable=true]', '[onclick]',
  ].join(',');
  const NOT_TYPED = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'image', 'file', 'range', 'color']);

  let settings = { dwellMs: 1200, keyMs: 500, showDot: true, kbLang: 'he' };
  let lastGaze = null;
  let keyboard = null; // { field, lang, group } while the on-screen keyboard is open
  let enabled = false;
  let active = false;
  let paused = false;
  let greeted = false;
  let serverState = null;

  // --- overlay (closed shadow root, so page styles cannot reach it) ------------------

  const host = document.createElement('eyecan-overlay');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;display:none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      * { box-sizing: border-box; }
      .dot { position: fixed; left: 0; top: 0; width: 30px; height: 30px; margin: -15px 0 0 -15px;
        border-radius: 50%; background: rgba(255, 196, 0, .35); border: 3px solid #ffb000;
        box-shadow: 0 0 0 2px rgba(0, 0, 0, .45); will-change: transform; transition: opacity .2s; }
      .dot.dim { opacity: .35; border-style: dashed; }
      .target { position: fixed; border: 4px solid #ffb000; border-radius: 8px;
        box-shadow: 0 0 0 3px rgba(0, 0, 0, .6); overflow: hidden; }
      .target .fill { position: absolute; inset: auto 0 0 0; height: 8px; background: #ffb000;
        transform: scaleX(var(--p, 0)); transform-origin: right; }
      .flash { position: fixed; border-radius: 8px; background: rgba(255, 176, 0, .45);
        animation: flash .45s ease-out forwards; }
      @keyframes flash { to { opacity: 0; transform: scale(1.08); } }
      .bar { position: fixed; right: 10px; top: 50%; transform: translateY(-50%); display: flex;
        flex-direction: column; gap: 10px; pointer-events: auto; direction: rtl;
        font: 600 14px/1.2 system-ui, "Segoe UI", Arial, sans-serif; }
      .state { width: 96px; padding: 6px 8px; border-radius: 12px; text-align: center; font-size: 12px;
        color: #fff; background: rgba(16, 24, 40, .9); }
      .state.ok { background: #0b6e4f; }
      .state.error { background: #9b1c1c; }
      button { position: relative; overflow: hidden; width: 96px; height: min(84px, 10vh); padding: 0;
        border: 3px solid #fff; border-radius: 16px; background: rgba(16, 24, 40, .9); color: #fff;
        font: inherit; cursor: pointer; display: flex; flex-direction: column; align-items: center;
        justify-content: center; gap: 4px; }
      button::before { content: ""; position: absolute; inset: 0; background: rgba(255, 176, 0, .6);
        transform: scaleY(var(--p, 0)); transform-origin: bottom; }
      button b, button span { position: relative; }
      button b { font-size: 28px; line-height: 1; }
      button.hot { border-color: #ffb000; }
      button[aria-pressed="true"] { background: #9b1c1c; }
      button:focus-visible { outline: 3px solid #ffb000; outline-offset: 2px; }
      .toast { position: fixed; left: 50%; bottom: 28px; transform: translateX(-50%); max-width: 80vw;
        padding: 12px 20px; border-radius: 12px; background: #101828; color: #fff; direction: rtl;
        font: 600 17px/1.4 system-ui, "Segoe UI", Arial, sans-serif; box-shadow: 0 6px 24px rgba(0,0,0,.35); }
      .kb { position: fixed; inset: 0; display: grid; grid-template-rows: auto 1fr auto; gap: 14px;
        padding: 14px; background: #eef2f6; pointer-events: auto; direction: rtl;
        font-family: system-ui, "Segoe UI", Arial, sans-serif; }
      .kb button { width: auto; height: auto; min-height: 0; padding: 0 20px; border: 4px solid #101828;
        border-radius: 22px; background: #fff; color: #101828; font-weight: 700;
        font-size: clamp(1.1rem, 3.6vh, 1.9rem); }
      .kb button span { position: relative; }
      .kb button::before { background: rgba(255, 176, 0, .7); }
      .kb button.hot { border-color: #b45309; }
      .kb button.primary { background: #0b6e4f; border-color: #064e3b; color: #fff; }
      .kb .top { display: grid; grid-template-columns: auto 1fr auto; gap: 14px; min-height: clamp(72px, 15vh, 140px); }
      .kb .msg { display: flex; align-items: center; min-width: 0; padding: 0 24px; overflow: hidden;
        border: 4px solid #101828; border-radius: 22px; background: #fff; color: #101828;
        font-size: clamp(1.6rem, 6.5vh, 3.4rem); white-space: nowrap; unicode-bidi: plaintext; }
      .kb .caret { display: inline-block; width: 5px; height: 1.1em; margin-inline-start: 4px;
        background: #b45309; animation: blink 1s steps(1) infinite; }
      @keyframes blink { 50% { opacity: 0; } }
      .kb .tiles { display: grid; gap: 14px; grid-auto-rows: 1fr; min-height: 0; }
      .kb .tiles.groups { grid-template-columns: repeat(4, 1fr); }
      .kb .tiles.letters { grid-template-columns: repeat(3, 1fr); }
      .kb .tiles button { font-size: clamp(2rem, 11vh, 6rem); }
      .kb .tiles.groups button { letter-spacing: .06em; white-space: nowrap; padding: 0 8px;
        font-size: clamp(1.5rem, min(7.5vh, 4.6vw), 4.2rem); }
      .kb .tiles button.small { font-size: clamp(1.2rem, 4vh, 2.2rem); letter-spacing: 0; }
      .kb .bottom { display: grid; grid-template-columns: 1fr 2fr 1fr 1fr; gap: 14px; min-height: clamp(72px, 15vh, 140px); }
      [hidden] { display: none !important; }
    </style>
    <div class="target" hidden><div class="fill"></div></div>
    <div class="kb" role="group" aria-label="מקלדת" hidden></div>
    <div class="bar" role="toolbar" aria-label="EyeCan">
      <div class="state" role="status"></div>
      <button type="button" data-id="up"><b aria-hidden="true">▲</b><span>למעלה</span></button>
      <button type="button" data-id="down"><b aria-hidden="true">▼</b><span>למטה</span></button>
      <button type="button" data-id="back"><b aria-hidden="true">→</b><span>חזרה</span></button>
      <button type="button" data-id="google"><b aria-hidden="true" style="color:#8ab4f8">G</b><span>גוגל</span></button>
      <button type="button" data-id="keyboard"><b aria-hidden="true">⌨</b><span>מקלדת</span></button>
      <button type="button" data-id="pause" aria-pressed="false"><b aria-hidden="true">⏸</b><span>השהיה</span></button>
    </div>
    <div class="dot" hidden></div>
    <div class="toast" role="status" hidden></div>`;

  const dot = root.querySelector('.dot');
  const box = root.querySelector('.target');
  const stateLabel = root.querySelector('.state');
  const toastEl = root.querySelector('.toast');
  const barEl = root.querySelector('.bar');
  const kbEl = root.querySelector('.kb');
  const buttons = [...barEl.querySelectorAll('button')];
  const pauseButton = root.querySelector('[data-id="pause"]');
  root.addEventListener('click', (event) => {
    const button = event.target.closest?.('button[data-id]');
    if (button) runControl(button.dataset.id);
  });
  // A mouse press on the keyboard must not take the focus away from the page's text field.
  root.addEventListener('mousedown', (event) => event.preventDefault());

  let toastTimer;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, 3000);
  }

  function updateStateLabel() {
    const { text, tone } = globalThis.eyecanDescribe(serverState);
    stateLabel.textContent = paused ? 'בחירה מושהית' : text;
    stateLabel.className = `state ${paused ? '' : tone}`;
  }

  function applyVisibility() {
    const show = enabled && active;
    if (show && !host.isConnected) document.documentElement.append(host);
    host.style.display = show ? 'block' : 'none';
    if (!show) {
      closeKeyboard();
      clearTarget();
      smoother.reset();
      dot.hidden = true;
    } else if (!greeted) {
      greeted = true;
      toast('EyeCan פעיל: הביטו בקישור או בכפתור כדי ללחוץ עליו');
    }
    updateStateLabel();
  }

  // --- gaze smoothing: 5-sample median, then a One Euro filter (as in the app) ---------

  const TWO_PI = 2 * Math.PI;
  const lowPass = (previous, value, cutoff, dt) =>
    previous + (value - previous) / (1 + 1 / (TWO_PI * cutoff * dt));
  const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  const smoother = {
    reset() {
      this.point = null;
      this.speed = { x: 0, y: 0 };
      this.window = [];
      this.time = 0;
    },
    update(x, y, time) {
      this.window.push({ x, y });
      if (this.window.length > 5) this.window.shift();
      const raw = this.window.length >= 3
        ? { x: median(this.window.map((s) => s.x)), y: median(this.window.map((s) => s.y)) }
        : { x, y };
      if (!this.point) {
        this.point = raw;
      } else {
        const dt = Math.min(0.2, Math.max(0.01, (time - this.time) / 1000));
        this.speed = {
          x: lowPass(this.speed.x, (raw.x - this.point.x) / dt, 1, dt),
          y: lowPass(this.speed.y, (raw.y - this.point.y) / dt, 1, dt),
        };
        const cutoff = 0.45 + 2.2 * Math.hypot(this.speed.x, this.speed.y);
        this.point = {
          x: lowPass(this.point.x, raw.x, cutoff, dt),
          y: lowPass(this.point.y, raw.y, cutoff, dt),
        };
      }
      this.time = time;
      return this.point;
    },
  };
  smoother.reset();

  // --- what the gaze points at -----------------------------------------------------

  const distanceToRect = (r, x, y) =>
    Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));

  function deepElementAt(x, y) {
    let element = document.elementFromPoint(x, y);
    while (element?.shadowRoot && element !== host) {
      const inner = element.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === element) break;
      element = inner;
    }
    return element === host ? null : element;
  }

  function clickableFrom(node) {
    while (node) {
      if (node.nodeType === 1 && node.matches(CLICKABLE)) {
        if (node.disabled || node.getAttribute('aria-disabled') === 'true') return null;
        return node;
      }
      node = node.parentElement || node.getRootNode?.().host || null;
    }
    return null;
  }

  const OFFSETS = [[0, 0]];
  for (const radius of [SNAP / 2, SNAP]) {
    for (let i = 0; i < 8; i += 1) {
      OFFSETS.push([Math.cos((i * Math.PI) / 4) * radius, Math.sin((i * Math.PI) / 4) * radius]);
    }
  }

  // Webcam gaze is accurate to a few centimetres, so look around the point and take the
  // nearest clickable element instead of only the one exactly under it.
  function pageTarget(x, y) {
    if (current && !current.control && current.element.isConnected &&
        distanceToRect(current.element.getBoundingClientRect(), x, y) <= KEEP) {
      return current.element;
    }
    let best = null;
    let bestDistance = SNAP + 1;
    const seen = new Set();
    for (const [dx, dy] of OFFSETS) {
      const px = x + dx;
      const py = y + dy;
      if (px < 0 || py < 0 || px >= innerWidth || py >= innerHeight) continue;
      const element = clickableFrom(deepElementAt(px, py));
      if (!element || seen.has(element)) continue;
      seen.add(element);
      const distance = distanceToRect(element.getBoundingClientRect(), x, y);
      if (distance < bestDistance) {
        best = element;
        bestDistance = distance;
      }
      if (distance === 0) break;
    }
    return best;
  }

  function resolveTarget(x, y) {
    let best = null;
    let bestDistance = Infinity;
    for (const button of keyboard ? kbEl.querySelectorAll('button') : buttons) {
      const distance = distanceToRect(button.getBoundingClientRect(), x, y);
      if (distance < bestDistance) {
        best = button;
        bestDistance = distance;
      }
    }
    if (best && bestDistance <= (keyboard ? 22 : 16)) {
      return { id: best, control: best.dataset.id, element: best };
    }
    if (keyboard || paused) return null;
    const element = pageTarget(x, y);
    return element ? { id: element, element } : null;
  }

  // --- dwell -----------------------------------------------------------------------

  let current = null;
  let startedAt = 0;
  let awaySince = null;
  let lock = null;
  let lockAway = null;
  let readyAt = 0;

  function begin(hit, now) {
    current = { ...hit, repeat: false };
    startedAt = now;
    awaySince = null;
  }

  function clearTarget() {
    if (current?.control) {
      current.element.style.removeProperty('--p');
      current.element.classList.remove('hot');
    }
    box.hidden = true;
    current = null;
    awaySince = null;
  }

  function render(progress) {
    if (current.control) {
      current.element.classList.add('hot');
      current.element.style.setProperty('--p', progress.toFixed(3));
      return;
    }
    const r = current.element.getBoundingClientRect();
    const pad = 4;
    Object.assign(box.style, {
      left: `${r.left - pad}px`,
      top: `${r.top - pad}px`,
      width: `${r.width + pad * 2}px`,
      height: `${r.height + pad * 2}px`,
    });
    box.style.setProperty('--p', progress.toFixed(3));
    box.hidden = false;
  }

  function step(hit, now) {
    if (lock !== null) {
      if (hit?.id === lock) {
        lockAway = null;
      } else {
        lockAway ??= now;
        if (now - lockAway >= GRACE) lock = null;
      }
    }
    if (hit && (hit.id === lock || now < readyAt)) hit = null;

    if (current && hit?.id === current.id) {
      if (awaySince !== null) {
        startedAt += now - awaySince;
        awaySince = null;
      }
    } else if (current) {
      awaySince ??= now;
      if (now - awaySince < GRACE) return;
      clearTarget();
      if (hit) begin(hit, now);
    } else if (hit) {
      begin(hit, now);
    }
    if (!current) return;

    const duration = current.repeat ? REPEAT_MS
      : current.element.dataset?.fast ? settings.keyMs : settings.dwellMs;
    const progress = Math.min(1, (now - startedAt) / duration);
    render(progress);
    if (progress >= 1) fire(now);
  }

  function fire(now) {
    const target = current;
    if (target.control === 'up' || target.control === 'down') {
      runControl(target.control);
      target.repeat = true;
      startedAt = now;
      render(0);
      return;
    }
    clearTarget();
    lock = target.id;
    lockAway = null;
    readyAt = now + (!keyboard ? COOLDOWN : /^group/.test(target.control) ? 600 : 350);
    if (target.control) runControl(target.control);
    else activateElement(target.element);
    // The keyboard redraws under the gaze: after typing, the tile there must not fire by itself (moving between groups and letters is exempt: the next key may be right there).
    if (keyboard && lastGaze && !/^group/.test(target.control)) {
      lock = resolveTarget(lastGaze.x, lastGaze.y)?.id ?? null;
      lockAway = null;
    }
  }

  // --- actions ---------------------------------------------------------------------

  function scrollerAt(x, y) {
    let element = deepElementAt(x, y);
    while (element && element !== document.body && element !== document.documentElement) {
      const { overflowY } = getComputedStyle(element);
      if (/(auto|scroll|overlay)/.test(overflowY) && element.scrollHeight > element.clientHeight + 4) {
        return element;
      }
      element = element.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  function runControl(id) {
    if (id === 'up' || id === 'down') {
      const scroller = scrollerAt(innerWidth / 2, innerHeight / 2);
      const page = scroller === document.scrollingElement || scroller === document.documentElement;
      const height = page ? innerHeight : scroller.clientHeight;
      scroller.scrollBy({ top: Math.round(height * 0.6) * (id === 'up' ? -1 : 1), behavior: 'smooth' });
    } else if (id === 'back') {
      history.back();
    } else if (id === 'google') {
      location.href = 'https://www.google.com/';
    } else if (id === 'keyboard') {
      const field = deepActiveElement();
      if (field && isTypeable(field) && field.tagName !== 'SELECT') openKeyboard(field);
      else toast('בחרו קודם שדה טקסט: הביטו עליו כדי לפתוח את המקלדת');
    } else if (keyboard) {
      keyboardAction(id);
    } else if (id === 'pause') {
      paused = !paused;
      pauseButton.setAttribute('aria-pressed', String(paused));
      pauseButton.querySelector('b').textContent = paused ? '▶' : '⏸';
      pauseButton.querySelector('span').textContent = paused ? 'המשך' : 'השהיה';
      updateStateLabel();
      toast(paused ? 'הבחירה בעיניים מושהית. הביטו ב"המשך" כדי לחזור' : 'הבחירה בעיניים פעילה');
    }
  }

  function flash(element) {
    const r = element.getBoundingClientRect();
    const mark = document.createElement('div');
    mark.className = 'flash';
    Object.assign(mark.style, {
      left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`,
    });
    root.append(mark);
    setTimeout(() => mark.remove(), 500);
  }

  function isTypeable(element) {
    if (element.isContentEditable || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT') return true;
    return element.tagName === 'INPUT' && !NOT_TYPED.has((element.type || 'text').toLowerCase());
  }

  function activateElement(element) {
    flash(element);
    if (isTypeable(element)) {
      element.focus({ preventScroll: true });
      if (element.tagName === 'SELECT') toast('הרשימה נבחרה: אפשר לבחור במקלדת');
      else openKeyboard(element);
      return;
    }
    const r = element.getBoundingClientRect();
    const init = {
      bubbles: true, cancelable: true, composed: true, button: 0,
      clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
    };
    // Some sites react to the press rather than the click, so send the whole sequence.
    element.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse', isPrimary: true }));
    element.dispatchEvent(new MouseEvent('mousedown', init));
    element.focus?.({ preventScroll: true });
    element.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerType: 'mouse', isPrimary: true }));
    element.dispatchEvent(new MouseEvent('mouseup', init));
    element.click();
  }

  // --- on-screen keyboard (same two-step layout as the EyeCan app) ----------------------

  const LAYOUTS = {
    he: { dir: 'rtl', groups: ['אבגדה', 'וזחטי', 'כלמנס', 'עפצקר', 'שת.?,', 'ךםןףץ', '12345', '67890'] },
    en: { dir: 'ltr', groups: ['abcde', 'fghij', 'klmno', 'pqrst', 'uvwxy', 'z.?@-', '12345', '67890'] },
  };
  const FINALS = { כ: 'ך', מ: 'ם', נ: 'ן', פ: 'ף', צ: 'ץ' };

  function deepActiveElement() {
    let element = document.activeElement;
    while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
    return element;
  }

  const fieldText = (field) => field.value ?? field.innerText ?? '';

  function textBeforeCaret(field) {
    const text = fieldText(field);
    const caret = field.selectionStart;
    return typeof caret === 'number' ? text.slice(0, caret) : text;
  }

  function setNativeValue(field, value) {
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')?.set;
    if (setter) setter.call(field, value);
    else field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function insertText(text) {
    const field = keyboard.field;
    field.focus({ preventScroll: true });
    // execCommand fires the same events as real typing, so frameworks and search boxes react.
    if (!document.execCommand('insertText', false, text)) setNativeValue(field, fieldText(field) + text);
  }

  function deleteBack() {
    const field = keyboard.field;
    field.focus({ preventScroll: true });
    if (!document.execCommand('delete')) setNativeValue(field, fieldText(field).slice(0, -1));
  }

  // A regular letter at the end of a word becomes its final form, as in the app.
  function finalizeTail() {
    const before = textBeforeCaret(keyboard.field);
    if (/[א-ת][כמנפצ]$/.test(before)) {
      deleteBack();
      insertText(FINALS[before.slice(-1)]);
    }
  }

  function typeText(text) {
    if (/[\s.?!,]/.test(text)) finalizeTail();
    insertText(text);
  }

  function clearField() {
    const field = keyboard.field;
    field.focus({ preventScroll: true });
    if (field.select) field.select();
    else document.execCommand('selectAll');
    if (!document.execCommand('delete')) setNativeValue(field, '');
  }

  function submitField(field) {
    const init = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
    field.focus({ preventScroll: true });
    const notHandled = field.dispatchEvent(new KeyboardEvent('keydown', init));
    field.dispatchEvent(new KeyboardEvent('keypress', init));
    field.dispatchEvent(new KeyboardEvent('keyup', init));
    // Synthetic key events do not submit forms by themselves.
    if (notHandled && field.form) {
      if (field.form.requestSubmit) field.form.requestSubmit();
      else field.form.submit();
    }
  }

  function keyboardAction(id) {
    const state = keyboard;
    const field = state.field;
    if (id === 'close') {
      finalizeTail();
      closeKeyboard();
      return;
    }
    if (id === 'enter') {
      finalizeTail();
      const isSearch = field.type === 'search' || field.name === 'q' || field.closest?.('[role=search]');
      if (field.tagName === 'TEXTAREA' && !isSearch) {
        insertText('\n');
      } else {
        closeKeyboard();
        submitField(field);
        return;
      }
    } else if (id === 'delete') {
      deleteBack();
    } else if (id === 'space') {
      typeText(' ');
    } else if (id === 'clear') {
      clearField();
    } else if (id === 'lang') {
      state.lang = state.lang === 'he' ? 'en' : 'he';
      state.group = null;
      settings.kbLang = state.lang;
      chrome.storage.local.set({ kbLang: state.lang });
    } else if (id === 'groups') {
      state.group = null;
    } else if (id.startsWith('group:')) {
      state.group = Number(id.slice(6));
    } else if (id.startsWith('letter:')) {
      typeText(id.slice(7));
      state.group = null;
    }
    renderKeyboard();
  }

  function openKeyboard(field) {
    clearTarget();
    keyboard = { field, lang: settings.kbLang === 'en' ? 'en' : 'he', group: null };
    barEl.hidden = true;
    toastEl.hidden = true;
    kbEl.hidden = false;
    renderKeyboard();
  }

  function closeKeyboard() {
    if (!keyboard) return;
    clearTarget();
    keyboard = null;
    kbEl.hidden = true;
    barEl.hidden = false;
  }

  function renderKeyboard() {
    clearTarget();
    const { field, lang, group } = keyboard;
    const layout = LAYOUTS[lang];
    const key = (id, label, className = '', fast = false) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.id = id;
      if (fast) button.dataset.fast = '1';
      if (className) button.className = className;
      const text = document.createElement('span');
      text.textContent = label;
      if (/^[\d ]+$/.test(label)) text.dir = 'ltr'; // digits always read left to right
      button.append(text);
      return button;
    };

    const top = document.createElement('div');
    top.className = 'top';
    const message = document.createElement('div');
    message.className = 'msg';
    message.setAttribute('role', 'textbox');
    message.setAttribute('aria-readonly', 'true');
    let shown = fieldText(field);
    if (field.type === 'password') shown = '•'.repeat(shown.length);
    if (shown.length > 60) shown = `…${shown.slice(-60)}`;
    message.append(shown);
    const caret = document.createElement('span');
    caret.className = 'caret';
    message.append(caret);
    top.append(key('close', '✕ סגירה'), message, key('enter', '↵ שליחה', 'primary'));

    const tiles = document.createElement('div');
    tiles.className = `tiles ${group === null ? 'groups' : 'letters'}`;
    tiles.dir = layout.dir;
    if (group === null) {
      layout.groups.forEach((letters, index) => {
        tiles.append(key(`group:${index}`, Array.from(letters).join(' '), '', true));
      });
    } else {
      for (const letter of Array.from(layout.groups[group])) tiles.append(key(`letter:${letter}`, letter, '', true));
      tiles.append(key('groups', '↩ חזרה לקבוצות', 'small', true));
    }

    const bottom = document.createElement('div');
    bottom.className = 'bottom';
    bottom.append(
      key('delete', '⌫ מחיקת אות', '', true),
      key('space', 'רווח', '', true),
      key('clear', 'ניקוי הכל'),
      key('lang', lang === 'he' ? 'English' : 'עברית'),
    );
    kbEl.replaceChildren(top, tiles, bottom);
  }

  // --- gaze input ------------------------------------------------------------------

  function onGaze(message) {
    if (!enabled || !active || document.hidden) return;
    if (keyboard && !keyboard.field.isConnected) closeKeyboard();
    const now = performance.now();
    if (!message.tracking || !Number.isFinite(message.x) || !Number.isFinite(message.y)) {
      smoother.reset();
      dot.classList.add('dim');
      step(null, now);
      return;
    }
    const point = smoother.update(message.x, message.y, now);
    const x = point.x * innerWidth;
    const y = point.y * innerHeight;
    lastGaze = { x, y };
    dot.hidden = !settings.showDot;
    dot.style.transform = `translate(${x}px, ${y}px)`;
    dot.classList.toggle('dim', !message.confident);
    // A dimmed dot (gaze off the screen or uncertain) never selects anything.
    step(message.confident ? resolveTarget(x, y) : null, now);
  }

  // The server maps the gaze into this window, so it needs the window's place on the screen.
  let lastViewport = '';
  function reportViewport(force) {
    if (!active || !alive()) return;
    const viewport = {
      width: innerWidth,
      height: innerHeight,
      screen_x: screenX,
      screen_y: screenY,
      outer_height: outerHeight,
      dpr: devicePixelRatio || 1,
    };
    const key = JSON.stringify(viewport);
    if (!force && key === lastViewport) return;
    lastViewport = key;
    chrome.runtime.sendMessage({ type: 'eyecan:viewport', viewport }).catch(() => {});
  }
  const viewportTimer = setInterval(() => reportViewport(false), 1000);
  addEventListener('resize', () => reportViewport(false));

  const onMessage = (message, _sender, reply) => {
    switch (message?.type) {
      case 'eyecan:activate':
        active = true;
        serverState = message.state;
        enabled = message.enabled === true;
        applyVisibility();
        reportViewport(true);
        break;
      case 'eyecan:deactivate':
        active = false;
        applyVisibility();
        break;
      case 'eyecan:state':
        serverState = message.state;
        enabled = message.state?.enabled === true;
        applyVisibility();
        break;
      case 'eyecan:gaze':
        onGaze(message);
        break;
      default:
        break;
    }
    reply(true);
  };
  chrome.runtime.onMessage.addListener(onMessage);

  chrome.storage.local.get(settings).then((stored) => {
    Object.assign(settings, stored);
  });
  chrome.storage.onChanged.addListener((changes) => {
    for (const key of Object.keys(settings)) {
      if (changes[key]) settings[key] = changes[key].newValue;
    }
    if (!settings.showDot) dot.hidden = true;
  });

  globalThis.__eyecanContent = {
    alive,
    destroy() {
      clearInterval(viewportTimer);
      host.remove();
    },
  };
})();
