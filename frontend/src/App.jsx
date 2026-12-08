import { useEffect, useRef, useState } from 'react';
import { DwellButton } from './components/DwellButton.jsx';
import { CalibrationOverlay } from './components/CalibrationOverlay.jsx';
import { Icon } from './components/Icon.jsx';
import {
  ContactScreen, HelpScreen, HomeScreen, KeyboardScreen, SettingsScreen, StatementScreen, tiles,
} from './components/Screens.jsx';
import { DwellEngine } from './core/dwellEngine.js';
import { chime, say, stopSpeech } from './core/feedback.js';
import { GazeSmoother, nearestTarget, preferCurrentTarget } from './core/gazeInput.js';
import { finalizeHebrew } from './core/hebrew.js';
import { useTracker } from './core/useTracker.js';

const STORAGE_KEY = 'eyecan-prefs-v5';
const defaults = { delay: 1.5, keyboardDelay: 0.5, gender: 'm', theme: 'light', phone: '', gazeIndicator: true };
const LIMITS = { delay: [0.5, 5], keyboardDelay: [0.5, 3] };

const trackingLabels = {
  ready: 'מערכת המעקב מוכנה',
  initializing: 'פותח מצלמה…',
  camera_opening: 'ממתין לתמונה מהמצלמה…',
  calibration_required: 'המצלמה מחוברת, נדרש כיול',
  camera_ready: 'מעקב העיניים מוכן',
  calibrating: 'כיול פעיל',
  calibration_complete: 'הכיול הושלם',
  calibration_cancelled: 'הכיול בוטל',
  tracking_ready: 'מעקב העיניים מוכן',
  tracking: 'מעקב העיניים פעיל',
  stopped: 'המצלמה כבויה',
};

const lossLabels = {
  face_not_found: 'הפנים לא מזוהות, שבו מול המצלמה',
  calibration_required: 'נדרש כיול',
  outside_viewport: 'המבט מחוץ למסך',
  camera_read_failed: 'המצלמה הפסיקה לפעול',
};

const headHints = {
  back: 'התרחקו מעט מהמסך',
  closer: 'התקרבו מעט למסך',
  left: 'הזיזו את הראש מעט שמאלה',
  right: 'הזיזו את הראש מעט ימינה',
  up: 'הרימו מעט את הראש',
  down: 'הנמיכו מעט את הראש',
};

// Typical error on points left out of training, relative to the screen width.
function qualityText(errorPx) {
  if (!Number.isFinite(errorPx)) return '';
  const share = errorPx / (window.screen.width * (window.devicePixelRatio || 1));
  if (share < 0.08) return 'דיוק מצוין';
  if (share < 0.15) return 'דיוק טוב';
  return 'דיוק חלש: כדאי לכייל שוב, עם אור על הפנים וראש יציב';
}

function readPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
    return { ...defaults, ...saved };
  } catch {
    return { ...defaults };
  }
}

// Browser fullscreen (F11 or the launcher) does not set document.fullscreenElement.
const isFullscreen = () => Boolean(document.fullscreenElement)
  || window.matchMedia('(display-mode: fullscreen)').matches
  || (window.innerHeight >= window.screen.height - 4 && window.innerWidth >= window.screen.width - 4);

export default function App() {
  const [prefs, setPrefs] = useState(readPrefs);
  const [screen, setScreen] = useState('home');
  const [paused, setPaused] = useState(false);
  const [sound, setSound] = useState(true);
  const [inputMode, setInputMode] = useState('gaze');
  const [calibration, setCalibration] = useState(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [tracking, setTracking] = useState({ text: 'מתחבר למערכת המעקב…', ok: false });
  const [ntfy, setNtfy] = useState({ topic: '' });
  const [toast, setToast] = useState(null);
  const [message, setMessage] = useState('');
  const [language, setLanguage] = useState('he');
  const [group, setGroup] = useState(null);
  const [phoneDraft, setPhoneDraft] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [pageFullscreen, setPageFullscreen] = useState(isFullscreen);
  const [windowFullscreen, setWindowFullscreen] = useState(null);
  const [camera, setCamera] = useState(null);
  const [headHint, setHeadHint] = useState(null);
  const [dwellProgress, setDwellProgress] = useState(null);
  const [feedbackId, setFeedbackId] = useState(null);

  // The server sees the real window; the page's own guess is the fallback.
  const fullscreen = windowFullscreen ?? pageFullscreen;
  const live = useRef({});
  Object.assign(live.current, { prefs, paused, sound, inputMode, calibration, fullscreen });
  const autoFullscreenRef = useRef(false);
  const lastSentRef = useRef({ text: '', at: 0 });
  const actionsRef = useRef({});
  const engineRef = useRef(null);
  const cursorRef = useRef(null);
  const smootherRef = useRef(new GazeSmoother());
  const lastSampleRef = useRef(0);
  const requestsRef = useRef(new Map());
  const requestIdRef = useRef(0);
  const timersRef = useRef({});

  const timer = (name, callback, delay) => {
    clearTimeout(timersRef.current[name]);
    timersRef.current[name] = setTimeout(callback, delay);
  };

  // The check mark and chime appear only when an action really runs.
  const activate = (id, byDwell = false) => {
    const action = actionsRef.current[id];
    if (!action) return;
    const button = document.querySelector(`[data-dwell-id="${CSS.escape(id)}"]`);
    if (live.current.paused && button?.dataset.control !== 'true') return;
    if (byDwell && live.current.sound) chime(true);
    setFeedbackId(id);
    timer('feedback', () => setFeedbackId(null), 900);
    action();
  };

  if (!engineRef.current) {
    engineRef.current = new DwellEngine({
      grace: 450,
      cooldown: ({ element }) => element?.dataset.fast === 'true' ? 600 : 900,
      resolveTarget: (x, y) => {
        const under = document.elementFromPoint(x, y);
        let hit = under?.closest('[data-dwell-id]') || null;
        // Reading areas (the title, the typed message) are never pulled to a button.
        if (!hit && !under?.closest('[data-rest]')) {
          hit = nearestTarget(
            document.querySelectorAll('[data-dwell-id]:not(:disabled)'), x, y,
            Math.min(window.innerWidth, window.innerHeight) * 0.09,
          );
        }
        const element = preferCurrentTarget(engineRef.current?.target?.element, hit, x, y, 48);
        return element?.isConnected ? { id: element.dataset.dwellId, element } : null;
      },
      isAllowed: ({ element }) => element.isConnected && !element.disabled
        && (!live.current.paused || element.dataset.control === 'true'),
      getDuration: ({ element }) => 1000 * (element.dataset.fast === 'true'
        ? live.current.prefs.keyboardDelay
        : live.current.prefs.delay),
      onProgress: setDwellProgress,
      onActivate: (id) => activate(id, true),
    });
  }
  const engine = engineRef.current;

  const hideCursor = () => {
    if (cursorRef.current) cursorRef.current.dataset.visible = 'false';
  };

  const finishNotification = (id, success, detail = '') => {
    const request = requestsRef.current.get(id);
    if (!request) return;
    requestsRef.current.delete(id);
    clearTimeout(request.timeout);
    setToast(success
      ? { kind: 'sent', title: 'ההודעה נשלחה למטפל', text: request.text }
      : { kind: 'failed', title: 'ההודעה לא נשלחה', text: detail || request.text });
    timer('toast', () => setToast(null), success ? 5000 : 8000);
    if (live.current.sound) {
      if (!success) chime(false);
      say(success ? 'sent' : 'failed', live.current.prefs.gender,
        success ? 'ההודעה נשלחה למטפל' : 'ההודעה לא נשלחה', { interrupt: false });
    }
  };

  const handleMessage = (payload) => {
    if (payload.type === 'gaze') {
      if (payload.tracking !== true) {
        // Blinks are normal: only report a loss that lasts.
        engine.update(null, null);
        if (performance.now() - lastSampleRef.current > 700) {
          smootherRef.current.reset();
          hideCursor();
          if (lossLabels[payload.reason]) setTracking({ text: lossLabels[payload.reason], ok: false });
        }
        return;
      }
      if (live.current.inputMode !== 'gaze' || live.current.calibration) return;
      const point = smootherRef.current.update(payload);
      if (!point) return;
      lastSampleRef.current = performance.now();
      const x = point.x * (window.innerWidth - 1);
      const y = point.y * (window.innerHeight - 1);
      const cursor = cursorRef.current;
      if (cursor) {
        cursor.dataset.visible = 'true';
        cursor.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      }
      setTracking((current) => current.ok ? current : { text: trackingLabels.tracking, ok: true });
      if (cursor) cursor.dataset.weak = payload.confident === false ? 'true' : 'false';
      // A gaze well off the screen is shown at the edge but never selects.
      if (payload.confident === false) engine.update(null, null);
      else engine.update(x, y);
      timer('stale', () => {
        engine.cancel();
        hideCursor();
        smootherRef.current.reset();
        setTracking({ text: 'אין נתוני מבט', ok: false });
      }, 1200);
      return;
    }

    if (payload.type === 'config') {
      setNtfy({ topic: payload.ntfy_topic });
      return;
    }

    if (payload.type === 'camera') {
      setCamera(payload);
      setHeadHint(null);
      return;
    }

    if (payload.type === 'head') {
      setHeadHint(payload.hint);
      return;
    }

    if (payload.type === 'window') {
      if (payload.ok) setWindowFullscreen(payload.fullscreen);
      else if (payload.action === 'enter') document.documentElement.requestFullscreen?.().catch(() => {});
      return;
    }

    if (payload.type === 'calibration') {
      setCalibration(payload);
      return;
    }

    if (payload.type === 'notification_result') {
      finishNotification(payload.id, payload.success, payload.configured === false
        ? 'ערוץ ההתראות לא הוגדר בשרת'
        : 'אין חיבור לשרת ההתראות');
      return;
    }

    if (payload.type === 'status') {
      const { status } = payload;
      const error = status === 'error';
      setTracking({
        text: error ? `תקלה: ${payload.message}` : trackingLabels[status] || status,
        ok: ['tracking', 'tracking_ready', 'camera_ready'].includes(status),
      });
      if (['camera_ready', 'calibration_required', 'tracking_ready'].includes(status)) setCameraReady(true);
      if (['initializing', 'stopped', 'error'].includes(status)) setCameraReady(false);
      // The saved model for this camera decides whether this is a first visit.
      if (status === 'calibration_required') setCalibration((current) => current || { phase: 'intro' });
      if (status === 'camera_ready') setCalibration((current) => current?.phase === 'intro' ? null : current);
      if (status === 'calibration_complete') {
        setHeadHint(null);
        setCalibration({ phase: 'complete', quality: qualityText(payload.error_px) });
        if (live.current.sound) say('calibrated', live.current.prefs.gender, 'הכיול הושלם');
      }
      if (status === 'calibration_cancelled') setCalibration((current) => current && { phase: 'cancelled' });
      if (error) setCalibration((current) => current && { phase: 'error', message: payload.message });
      return;
    }

    if (payload.type === 'closed') {
      setCameraReady(false);
      setTracking({ text: 'אין חיבור למערכת המעקב. ודאו שהשרת פועל.', ok: false });
      hideCursor();
      engine.cancel();
      [...requestsRef.current.keys()].forEach((id) => finishNotification(id, false, 'החיבור לשרת נותק'));
      setCalibration((current) => current && !['intro', 'complete'].includes(current.phase)
        ? { phase: 'error', message: 'החיבור לשרת נותק' }
        : current);
    }
  };

  const tracker = useTracker(handleMessage, inputMode === 'gaze');

  const notifyCaregiver = (text, { urgent = false, tag, clip } = {}) => {
    const last = lastSentRef.current;
    if (last.text === text && performance.now() - last.at < 3000) return;
    lastSentRef.current = { text, at: performance.now() };
    const id = ++requestIdRef.current;
    const request = { text };
    requestsRef.current.set(id, request);
    clearTimeout(timersRef.current.toast);
    setToast({ kind: 'sending', title: 'שולח למטפל…', text });
    if (live.current.sound) say(clip, live.current.prefs.gender, text);
    request.timeout = setTimeout(() => finishNotification(id, false, 'לא התקבל אישור מהשרת'), 20000);
    const sent = tracker.send({ type: 'notify', id, message: text, priority: urgent ? 'urgent' : 'default', tag });
    if (!sent) finishNotification(id, false, 'השרת המקומי לא פועל');
  };

  const showScreen = (next) => {
    engine.cancel();
    setGroup(null);
    setScreen(next);
  };

  const updatePrefs = (change) => setPrefs((current) => ({ ...current, ...change }));
  const updateDelay = (field, delta) => setPrefs((current) => ({
    ...current,
    [field]: Math.min(LIMITS[field][1], Math.max(LIMITS[field][0], current[field] + delta)),
  }));

  // Returns true when a change was started and the window needs a moment to resize.
  const changeFullscreen = (on) => {
    if (!on && document.fullscreenElement) {
      document.exitFullscreen();
      return true;
    }
    if (on === live.current.fullscreen) return false;
    if (!tracker.send({ type: 'window', action: on ? 'enter' : 'exit' }) && on) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
    return true;
  };

  const startCalibration = async (method) => {
    engine.cancel();
    hideCursor();
    setInputMode('gaze');
    const resized = changeFullscreen(true);
    setCalibration({ phase: 'face_wait' });
    // Targets are computed from the window geometry, so let full screen settle first.
    await new Promise((resolve) => setTimeout(resolve, resized ? 1200 : 100));
    tracker.sendViewport();
    const command = method === 'recenter' ? { type: 'recenter' } : { type: 'calibrate', method };
    if (!tracker.send(command)) setCalibration({ phase: 'error', message: 'השרת המקומי לא פועל' });
  };

  const closeCalibration = () => {
    engine.cancel();
    smootherRef.current.reset();
    setCalibration(null);
    setScreen('home');
  };

  const cancelCalibration = () => {
    if (!tracker.send({ type: 'cancel_calibration' })) closeCalibration();
    else setCalibration({ phase: 'cancelling' });
  };

  const changeFullscreenRef = useRef(changeFullscreen);
  changeFullscreenRef.current = changeFullscreen;
  const trackerRef = useRef(tracker);
  trackerRef.current = tracker;

  // Full screen by default, once per visit, so leaving it with Esc is respected.
  useEffect(() => {
    if (!tracker.connected || autoFullscreenRef.current) return;
    autoFullscreenRef.current = true;
    if (!tracker.send({ type: 'window', action: 'enter' })) autoFullscreenRef.current = false;
  }, [tracker.connected]);

  useEffect(() => {
    if (!['complete', 'cancelled'].includes(calibration?.phase)) return undefined;
    const handle = setTimeout(closeCalibration, calibration.quality ? 3500 : 1800);
    return () => clearTimeout(handle);
  }, [calibration?.phase]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      const phase = live.current.calibration?.phase;
      if (phase && ['intro', 'complete', 'cancelled', 'error'].includes(phase)) closeCalibration();
      else if (phase) cancelCalibration();
      // Esc leaves full screen first; only outside full screen does it go home.
      if (live.current.fullscreen) changeFullscreenRef.current(false);
      else if (!phase) showScreen('home');
    };
    const onResize = () => {
      setPageFullscreen(isFullscreen());
      setWindowFullscreen(null);
      timer('window', () => trackerRef.current.send({ type: 'window', action: 'query' }), 400);
      engine.cancel();
    };
    const onBlur = () => engine.cancel();
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onBlur);
    document.addEventListener('fullscreenchange', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('fullscreenchange', onResize);
    };
  }, []);

  // Mouse (or head mouse) users get the same dwell behaviour as gaze users.
  useEffect(() => {
    if (inputMode !== 'mouse' || calibration) return undefined;
    hideCursor();
    const move = (event) => {
      if (event.pointerType === 'mouse') engine.update(event.clientX, event.clientY);
    };
    const leave = () => engine.cancel();
    window.addEventListener('pointermove', move);
    document.documentElement.addEventListener('pointerleave', leave);
    return () => {
      window.removeEventListener('pointermove', move);
      document.documentElement.removeEventListener('pointerleave', leave);
      engine.cancel();
    };
  }, [inputMode, calibration, engine]);

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Preferences still apply for this session.
    }
  }, [prefs]);

  const sendTile = (tile) => notifyCaregiver(tile[prefs.gender], { tag: tile.tag, clip: tile.clip });
  const helpText = prefs.gender === 'f' ? 'אני צריכה עזרה דחופה' : 'אני צריך עזרה דחופה';
  // Add to the registry, never replace it: React may run App without re-running the inner
  // screens, and a replaced registry would silently lose their actions.
  Object.assign(actionsRef.current, {
    settings: () => showScreen('settings'),
    theme: () => updatePrefs({ theme: prefs.theme === 'dark' ? 'light' : 'dark' }),
    eye: () => setPaused((current) => !current),
    sound: () => {
      stopSpeech();
      setSound((current) => !current);
    },
    'home:fullscreen': () => changeFullscreen(true),
  });
  for (const tile of tiles) actionsRef.current[`tile:${tile.id}`] = () => sendTile(tile);
  actionsRef.current['tile:chat'] = () => showScreen('keyboard');
  actionsRef.current['tile:bell'] = () => showScreen('help');

  const renderButton = ({ onActivate, ...props }) => {
    const { id } = props;
    if (onActivate) actionsRef.current[id] = onActivate;
    const active = dwellProgress?.targetId === id;
    return (
      <DwellButton
        key={id}
        {...props}
        unavailable={paused && !props.control}
        tracking={active}
        chosen={feedbackId === id}
        progress={active ? dwellProgress.percent : 0}
        remaining={active ? Math.ceil(dwellProgress.remaining) : ''}
        onKeyboardActivate={(value) => activate(value)}
        onMouseActivate={(value) => {
          engine.lock(value);
          activate(value);
        }}
      />
    );
  };

  const typeText = (value) => {
    setMessage((current) => {
      const next = (current + value).slice(0, 400);
      return /[\s.?]/.test(value) ? finalizeHebrew(next) : next;
    });
    setGroup(null);
  };

  const home = screen === 'home';
  const gazeProblem = inputMode === 'gaze' && (headHint ? headHints[headHint] : !tracking.ok && tracking.text);

  return (
    <div className={`app ${paused ? 'paused' : ''}`}>
      {home && (
        <header className="home-header">
          {renderButton({ id: 'settings', label: 'הגדרות', icon: 'settings', className: 'floating' })}
          <div className="title" data-rest>
            <h1>{prefs.gender === 'f' ? 'מה את צריכה עכשיו?' : 'מה אתה צריך עכשיו?'}</h1>
            <p>
              {paused
                ? 'הבחירה מושהית. הביטו בכפתור ״המשך״ כדי לחזור.'
                : `הביטו בכפתור ${prefs.delay.toFixed(1)} שניות כדי לבחור`}
            </p>
          </div>
          {renderButton({
            id: 'theme',
            label: prefs.theme === 'dark' ? 'מצב בהיר' : 'מצב כהה',
            icon: prefs.theme === 'dark' ? 'sun' : 'moon',
            className: 'floating',
            control: true,
          })}
        </header>
      )}

      <main>
        {home && <HomeScreen gender={prefs.gender} renderButton={renderButton} />}
        {screen === 'keyboard' && (
          <KeyboardScreen
            message={message}
            language={language}
            group={group}
            renderButton={renderButton}
            onGroup={(value) => { engine.cancel(); setGroup(value); }}
            onType={typeText}
            onDelete={() => setMessage((current) => Array.from(current).slice(0, -1).join(''))}
            onClear={() => setMessage('')}
            onLanguage={() => { setGroup(null); setLanguage((current) => current === 'he' ? 'en' : 'he'); }}
            onBack={() => showScreen('home')}
            onSpeak={() => {
              const text = finalizeHebrew(message.trim());
              if (!text) return;
              setMessage(text);
              notifyCaregiver(text, { tag: 'speech_balloon' });
            }}
          />
        )}
        {screen === 'help' && (
          <HelpScreen
            renderButton={renderButton}
            onConfirm={() => {
              showScreen('home');
              notifyCaregiver(helpText, { urgent: true, clip: 'help' });
            }}
            onCancel={() => showScreen('home')}
          />
        )}
        {screen === 'settings' && (
          <SettingsScreen
            prefs={prefs}
            inputMode={inputMode}
            fullscreen={fullscreen}
            trackingStatus={tracking.text}
            camera={camera}
            calibrationBusy={Boolean(calibration)}
            ntfy={ntfy}
            renderButton={renderButton}
            onDelay={(delta) => updateDelay('delay', delta)}
            onKeyboardDelay={(delta) => updateDelay('keyboardDelay', delta)}
            onPref={updatePrefs}
            onInputMode={(mode) => { engine.cancel(); setInputMode(mode); }}
            onToggleFullscreen={() => changeFullscreen(!fullscreen)}
            onSwitchCamera={() => tracker.send({ type: 'switch_camera' })}
            onCalibrate={startCalibration}
            onTest={() => notifyCaregiver('הודעת בדיקה מ־EyeCan', { tag: 'white_check_mark' })}
            onContact={() => { setPhoneDraft(prefs.phone); setPhoneError(''); showScreen('contact'); }}
            onStatement={() => showScreen('statement')}
            onBack={() => showScreen('home')}
          />
        )}
        {screen === 'contact' && (
          <ContactScreen
            phoneDraft={phoneDraft}
            error={phoneError}
            renderButton={renderButton}
            onDigit={(digit) => { setPhoneDraft((current) => (current + digit).slice(0, 15)); setPhoneError(''); }}
            onDelete={() => setPhoneDraft((current) => current.slice(0, -1))}
            onSave={() => {
              if (!/^\d{7,15}$/.test(phoneDraft)) {
                setPhoneError('יש להזין מספר בן 7 עד 15 ספרות');
                return;
              }
              updatePrefs({ phone: phoneDraft });
              showScreen('settings');
            }}
            onCancel={() => showScreen('settings')}
          />
        )}
        {screen === 'statement' && (
          <StatementScreen renderButton={renderButton} onBack={() => showScreen('settings')} />
        )}
      </main>

      {home && (
        <footer className="home-footer">
          {renderButton({
            id: 'eye',
            label: paused ? 'המשך' : 'השהיה',
            icon: paused ? 'eyeOff' : 'eye',
            className: 'floating',
            control: true,
            pressed: paused,
          })}
          <div className="status-area" data-rest>
            <p className={`status-chip ${gazeProblem ? 'warn' : 'ok'}`} role="status">
              <Icon name={inputMode === 'mouse' ? 'mouse' : gazeProblem ? 'info' : 'check'} />
              {inputMode === 'mouse' ? 'מצב עכבר' : gazeProblem || tracking.text}
            </p>
            {!fullscreen && renderButton({
              id: 'home:fullscreen', label: 'כניסה למסך מלא', icon: 'maximize', className: 'fullscreen-button',
            })}
          </div>
          {renderButton({
            id: 'sound',
            label: sound ? 'קול פועל' : 'מושתק',
            icon: sound ? 'sound' : 'mute',
            className: 'floating',
            control: true,
            pressed: !sound,
          })}
        </footer>
      )}

      {!home && !calibration && gazeProblem && (
        <p className="gaze-banner" role="status">{gazeProblem}</p>
      )}

      <div className="toast-region" role="status" aria-live="assertive">
        {toast && (
          <div className={`toast ${toast.kind}`}>
            <Icon name={toast.kind === 'sent' ? 'check' : toast.kind === 'failed' ? 'close' : 'send'} className="toast-icon" />
            <div>
              <strong>{toast.title}</strong>
              <span>{toast.text}</span>
            </div>
          </div>
        )}
      </div>

      <div
        ref={cursorRef}
        className="gaze-cursor"
        data-visible="false"
        hidden={!prefs.gazeIndicator || inputMode !== 'gaze' || Boolean(calibration)}
        aria-hidden="true"
      />

      {tracker.replaced && (
        <section className="overlay intro" role="alertdialog" aria-label="המערכת פתוחה בחלון אחר">
          <h1>EyeCan פתוח בחלון אחר</h1>
          <button type="button" className="primary" onClick={tracker.reconnect}>להמשיך בחלון הזה</button>
        </section>
      )}

      <CalibrationOverlay
        calibration={calibration}
        ready={tracker.connected && cameraReady}
        status={tracking.text}
        fullscreen={fullscreen}
        onFullscreen={() => changeFullscreen(true)}
        onStart={startCalibration}
        onSwitchCamera={() => tracker.send({ type: 'switch_camera' })}
        onSkip={() => { setInputMode('mouse'); setCalibration(null); }}
        onCancel={cancelCalibration}
        onDismiss={closeCalibration}
      />
    </div>
  );
}
