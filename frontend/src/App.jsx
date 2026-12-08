import { useEffect, useRef, useState } from 'react';
import { DwellButton } from './components/DwellButton.jsx';
import { CalibrationOverlay } from './components/CalibrationOverlay.jsx';
import {
  ContactScreen,
  HelpScreen,
  HomeScreen,
  KeyboardScreen,
  SettingsScreen,
} from './components/Screens.jsx';
import { DwellEngine } from './core/dwellEngine.js';
import { GazeSmoother, preferCurrentTarget } from './core/gazeInput.js';

const STORAGE_KEY = 'aac-prefs-v3';
const LEGACY_STORAGE_KEY = 'aac-prefs-v2';
const CALIBRATION_KEY = 'eyecan-calibration-complete-v1';
const FULLSCREEN_AUTO_KEY = 'eyecan-fullscreen-auto-attempted-v1';
const defaults = {
  delay: 1,
  keyboardDelay: 0.5,
  gender: 'm',
  theme: 'light',
  phone: '',
  gazeIndicator: false,
};

function readStorageFlag(key) {
  try {
    return localStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

function readPrefs() {
  try {
    const storedPrefs = localStorage.getItem(STORAGE_KEY);
    const isLegacy = storedPrefs === null;
    const saved = JSON.parse(
      storedPrefs || localStorage.getItem(LEGACY_STORAGE_KEY) || '{}',
    );
    return {
      delay: Number.isFinite(saved.delay) && !(isLegacy && saved.delay === 2.5)
        ? Math.min(5.5, Math.max(0.5, Math.round(saved.delay * 2) / 2))
        : defaults.delay,
      keyboardDelay: Number.isFinite(saved.keyboardDelay) && !(isLegacy && saved.keyboardDelay === 1.5)
        ? Math.min(2.5, Math.max(0.5, Math.round(saved.keyboardDelay * 2) / 2))
        : defaults.keyboardDelay,
      gender: ['m', 'f'].includes(saved.gender) ? saved.gender : defaults.gender,
      theme: ['light', 'dark'].includes(saved.theme) ? saved.theme : defaults.theme,
      phone: typeof saved.phone === 'string'
        ? saved.phone.replace(/\D/g, '').slice(0, 15)
        : defaults.phone,
      gazeIndicator: typeof saved.gazeIndicator === 'boolean'
        ? saved.gazeIndicator
        : defaults.gazeIndicator,
    };
  } catch {
    return { ...defaults };
  }
}

export default function App() {
  const [prefs, setPrefs] = useState(readPrefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const [firstRun, setFirstRun] = useState(() => !readStorageFlag(CALIBRATION_KEY));
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const [sound, setSound] = useState(true);
  const soundRef = useRef(sound);
  soundRef.current = sound;
  const [inputMode, setInputMode] = useState('gaze');
  const inputModeRef = useRef(inputMode);
  inputModeRef.current = inputMode;
  const [backendConnected, setBackendConnected] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [calibrationBusy, setCalibrationBusy] = useState(false);
  const [calibration, setCalibration] = useState(
    () => readStorageFlag(CALIBRATION_KEY) ? null : { phase: 'intro' },
  );
  const [gazePoint, setGazePoint] = useState(null);
  const [fullscreen, setFullscreen] = useState(Boolean(document.fullscreenElement));
  const [fullscreenAutoAttempted, setFullscreenAutoAttempted] = useState(
    () => readStorageFlag(FULLSCREEN_AUTO_KEY),
  );
  const [screen, setScreen] = useState('home');
  const [returnScreen, setReturnScreen] = useState('home');
  const [message, setMessage] = useState('');
  const [language, setLanguage] = useState('he');
  const [phoneDraft, setPhoneDraft] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [trackingStatus, setTrackingStatus] = useState('עכבר');
  const [status, setStatus] = useState('');
  const statusRef = useRef(status);
  statusRef.current = status;
  const screenAnnouncement = useRef(null);
  const [dwellProgress, setDwellProgress] = useState(null);
  const [feedbackId, setFeedbackId] = useState(null);
  const feedbackTimer = useRef(null);
  const actionsRef = useRef({});
  const engineRef = useRef(null);
  const socketRef = useRef(null);
  const notificationSocketRef = useRef(null);
  const pendingNotificationsRef = useRef([]);
  const notificationRequestsRef = useRef(0);
  const pendingCalibrationRef = useRef(null);
  const smootherRef = useRef(new GazeSmoother());
  const trackingTimeout = useRef(null);
  const gazeWasTracking = useRef(false);

  const markInitialCalibrationComplete = () => {
    try {
      localStorage.setItem(CALIBRATION_KEY, 'true');
    } catch (error) {
      setStatus(`לא ניתן לשמור את מצב הכיול בדפדפן: ${error.message}`);
    }
    setFirstRun(false);
  };

  const handleNotificationResult = (payload, socket) => {
    if (payload.success) {
      setStatus('ההתראה נשלחה למטפלים');
    } else {
      const detail = typeof payload.message === 'string' ? ` — ${payload.message}` : '';
      setStatus(payload.configured === false
        ? `התראת מטפלים לא נשלחה; בדקו את הגדרות ntfy בשרת${detail}`
        : `התראת מטפלים לא נשלחה; בדקו את חיבור השרת${detail}`);
    }

    if (socket === notificationSocketRef.current) {
      notificationRequestsRef.current = Math.max(0, notificationRequestsRef.current - 1);
      if (
        notificationRequestsRef.current === 0 &&
        pendingNotificationsRef.current.length === 0
      ) {
        socket.close();
      }
    }
  };

  const flushNotifications = (socket, temporary) => {
    const pending = pendingNotificationsRef.current;
    while (pending.length && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify(pending[0]));
      } catch {
        failPendingNotifications();
        return;
      }
      pending.shift();
      if (temporary) notificationRequestsRef.current += 1;
    }
  };

  const failPendingNotifications = () => {
    if (!pendingNotificationsRef.current.length) return;
    pendingNotificationsRef.current = [];
    setStatus('התראת מטפלים לא נשלחה: שרת EyeCan לא פועל');
  };

  const connectNotificationSocket = () => {
    const current = notificationSocketRef.current;
    if (current?.readyState === WebSocket.OPEN) {
      flushNotifications(current, true);
      return;
    }
    if (current?.readyState === WebSocket.CONNECTING) return;

    try {
      const socket = new WebSocket('ws://127.0.0.1:8765');
      notificationSocketRef.current = socket;
      notificationRequestsRef.current = 0;
      socket.onopen = () => flushNotifications(socket, true);
      socket.onmessage = (event) => {
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          return;
        }
        if (payload.type === 'notification_result') {
          handleNotificationResult(payload, socket);
        } else if (payload.type === 'error') {
          handleNotificationResult({ success: false, message: payload.message }, socket);
        }
      };
      socket.onerror = failPendingNotifications;
      socket.onclose = () => {
        if (notificationSocketRef.current !== socket) return;
        notificationSocketRef.current = null;
        if (notificationRequestsRef.current || pendingNotificationsRef.current.length) {
          notificationRequestsRef.current = 0;
          pendingNotificationsRef.current = [];
          setStatus('שרת EyeCan נסגר לפני שאישר את ההתראה; הפעילו מחדש את השרת המקומי');
        }
      };
    } catch {
      failPendingNotifications();
    }
  };

  const notifyCaregivers = (text, urgent = false) => {
    const message = text.trim();
    if (!message) return;
    if (message.length > 500) {
      setStatus('ההתראה לא נשלחה: ההודעה ארוכה מדי');
      return;
    }
    const command = {
      type: 'notify',
      message,
      priority: urgent ? 'urgent' : 'default',
    };
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify(command));
      } catch {
        setStatus('חיבור שרת EyeCan נותק לפני שליחת ההתראה; הפעילו מחדש את השרת המקומי');
      }
      return;
    }

    pendingNotificationsRef.current.push(command);
    setStatus('שולח התראה למטפלים…');
    if (socket?.readyState !== WebSocket.CONNECTING) connectNotificationSocket();
  };

  useEffect(() => {
    const updateFullscreen = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', updateFullscreen);
    return () => document.removeEventListener('fullscreenchange', updateFullscreen);
  }, []);

  useEffect(() => {
    if (fullscreen || fullscreenAutoAttempted) return undefined;

    let attempted = false;
    const cleanup = () => {
      document.removeEventListener('pointerdown', enterOnFirstGesture, true);
      document.removeEventListener('keydown', enterOnFirstGesture, true);
    };
    const markAttempted = () => {
      try {
        localStorage.setItem(FULLSCREEN_AUTO_KEY, 'true');
      } catch {
        setStatus('לא ניתן לשמור את העדפת המסך המלא בדפדפן');
      }
      setFullscreenAutoAttempted(true);
    };
    const enterOnFirstGesture = () => {
      if (attempted) return;
      attempted = true;
      cleanup();
      if (document.fullscreenElement) {
        markAttempted();
        return;
      }
      const requestFullscreen = document.documentElement.requestFullscreen;
      if (!requestFullscreen) {
        markAttempted();
        setStatus('מסך מלא אינו נתמך; אפשר להפעיל אותו דרך ההגדרות');
        return;
      }
      requestFullscreen.call(document.documentElement)
        .then(markAttempted)
        .catch((error) => {
          markAttempted();
          setStatus(`הדפדפן חסם מסך מלא; אפשר להפעיל אותו דרך ההגדרות (${error.message})`);
        });
    };

    document.addEventListener('pointerdown', enterOnFirstGesture, true);
    document.addEventListener('keydown', enterOnFirstGesture, true);
    return cleanup;
  }, [fullscreen, fullscreenAutoAttempted]);

  if (!engineRef.current) {
    engineRef.current = new DwellEngine({
      resolveTarget: (x, y) => {
        const hit = document.elementFromPoint(x, y)?.closest('[data-dwell-id]') || null;
        const active = inputModeRef.current === 'gaze'
          ? engineRef.current?.target?.element
          : null;
        const element = inputModeRef.current === 'gaze'
          ? preferCurrentTarget(active, hit, x, y)
          : hit;
        return element ? { id: element.dataset.dwellId, element } : null;
      },
      isAllowed: ({ element }) =>
        element.isConnected &&
        !element.disabled &&
        element.dataset.unavailable !== 'true' &&
        !element.closest('[hidden]') &&
        (!pausedRef.current || element.dataset.control === 'true'),
      getDuration: ({ element }) =>
        (element.dataset.fast === 'true'
          ? prefsRef.current.keyboardDelay
          : prefsRef.current.delay) * 1000,
      onProgress: setDwellProgress,
      onActivate: (id) => actionsRef.current[id]?.(),
    });
  }

  const engine = engineRef.current;

  useEffect(() => {
    if (!['complete', 'cancelled'].includes(calibration?.phase)) return undefined;
    const timer = setTimeout(() => {
      setCalibration(null);
      setCalibrationBusy(false);
      engine.update(null, null);
      setScreen(returnScreen);
    }, 1400);
    return () => clearTimeout(timer);
  }, [calibration?.phase, engine, returnScreen]);

  useEffect(() => {
    document.documentElement.dataset.theme = prefs.theme;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // Preferences remain available for this session if storage is disabled.
    }
  }, [prefs]);

  useEffect(() => {
    const describe = () => {
      if (paused) return 'הבחירה מושהית. כפתור העין מחדש את הבחירה.';
      if (screen === 'keyboard' && message) return message;
      const focus = prefs.gender === 'f' ? 'התמקדי' : 'התמקד';
      const delay = prefs.delay.toFixed(1);
      const keyboardDelay = prefs.keyboardDelay.toFixed(1);
      const instructions = {
        home: `כדי לבחור, ${focus} באפשרות למשך ${delay} שניות`,
        keyboard: `אפשר לבחור אותיות במשך ${keyboardDelay} שניות על ידי מבט ממוקד`,
        help: `כדי לבחור, ${focus} באישור או בביטול למשך ${delay} שניות`,
        settings: `כדי לבחור, ${focus} בהגדרה הרצויה למשך ${delay} שניות`,
        contact: `כדי לבחור, ${focus} בספרה למשך ${keyboardDelay} שניות, ולאחר מכן באישור`,
      };
      return instructions[screen];
    };

    const announcement = screenAnnouncement.current;
    screenAnnouncement.current = null;
    setStatus(announcement || describe());
  }, [screen, paused, prefs.delay, prefs.keyboardDelay, prefs.gender, message]);

  useEffect(() => {
    const blur = () => engine.update(null, null);
    const visibility = () => {
      if (document.hidden) engine.update(null, null);
    };

    window.addEventListener('blur', blur);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('blur', blur);
      document.removeEventListener('visibilitychange', visibility);
      engine.cancel();
    };
  }, [engine]);

  useEffect(() => {
    if (inputMode !== 'gaze') return undefined;

    let cancelled = false;
    let socket;
    let reconnectTimer;
    const sendViewport = () => {
      if (socket?.readyState !== WebSocket.OPEN) return;
      socket.send(JSON.stringify({
        type: 'viewport',
        viewport: {
          width: window.innerWidth,
          height: window.innerHeight,
          screen_x: window.screenX,
          screen_y: window.screenY,
          outer_height: window.outerHeight,
          dpr: window.devicePixelRatio || 1,
        },
      }));
    };
    const stopTracking = (reason) => {
      clearTimeout(trackingTimeout.current);
      smootherRef.current.reset();
      engine.update(null, null);
      setGazePoint(null);
      if (gazeWasTracking.current) {
        const messages = {
          face_not_found: 'המערכת לא מזהה פנים',
          blink: 'ממתין למבט לאחר מצמוץ',
          calibration_required: 'יש לבצע כיול לפני בחירה במבט',
          outside_viewport: 'המבט מחוץ לאזור האפליקציה',
          camera_read_failed: 'המצלמה הפסיקה לפעול',
        };
        setStatus(messages[reason] || 'מעקב המבט אבד');
      } else {
        const messages = {
          face_not_found: 'EyeTrax אינו מזהה פנים; ודאו שהפנים מול המצלמה',
          blink: 'ממתין למבט תקין',
          calibration_required: 'יש לבצע כיול EyeTrax לפני בחירה במבט',
          outside_viewport: 'המבט מחוץ לאזור האפליקציה',
          stale_sample: 'זרם המבט פסק',
          connection_closed: 'החיבור לשרת EyeTrax נותק',
        };
        const message = messages[reason];
        if (message && statusRef.current !== message) setStatus(message);
      }
      gazeWasTracking.current = false;
      const labels = {
        face_not_found: 'הפנים אינן מזוהות',
        blink: 'ממתין למבט תקין',
        calibration_required: 'נדרש כיול EyeTrax',
        outside_viewport: 'המבט מחוץ לחלון האפליקציה',
        camera_read_failed: 'המצלמה הפסיקה להזרים תמונות',
        stopped: 'המצלמה נעצרה',
      };
      setTrackingStatus(labels[reason] || 'מעקב מבט לא זמין');
      if (reason === 'camera_read_failed' || reason === 'connection_closed') {
        setCameraReady(false);
      }
    };
    const connect = () => {
      if (cancelled) return;
      try {
        socket = new WebSocket('ws://127.0.0.1:8765');
      } catch (error) {
        setBackendConnected(false);
        setTrackingStatus(`שרת EyeTrax אינו זמין: ${error.message}`);
        reconnectTimer = setTimeout(connect, 1500);
        return;
      }
      socketRef.current = socket;

      socket.onopen = () => {
        if (cancelled) {
          socket.close();
          return;
        }
        setBackendConnected(true);
        setCameraReady(false);
        setTrackingStatus('שרת EyeTrax מחובר; פותח מצלמה מקומית');
        flushNotifications(socket, false);
        sendViewport();
        socket.send(JSON.stringify({ type: 'start', camera: 0 }));
        const method = pendingCalibrationRef.current;
        if (method) {
          pendingCalibrationRef.current = null;
          socket.send(JSON.stringify({ type: 'calibrate', method }));
        }
      };
      socket.onmessage = (event) => {
        if (cancelled) return;
        let payload;
        try {
          payload = JSON.parse(event.data);
        } catch {
          setTrackingStatus('התקבלה הודעה לא תקינה משרת EyeTrax');
          return;
        }

        if (payload.type === 'status') {
          const labels = {
            ready: 'שרת EyeTrax מוכן',
            initializing: 'טוען EyeTrax ופותח מצלמה',
            camera_opening: 'מפעיל מצלמה וממתין לתמונה',
            calibration_required: 'המצלמה מחוברת — נדרש כיול',
            camera_ready: 'המצלמה ומודל הכיול מוכנים',
            calibrating: 'כיול פעיל — הביטו בנקודות שעל המסך',
            calibration_complete: 'הכיול הושלם ונשמר מקומית',
            calibration_cancelled: 'הכיול בוטל או לא נאספו נתונים',
            tracking_ready: 'הכיול מוכן; מחפש מבט',
            tracking: 'מעקב המבט פעיל',
            tracking_lost: 'מעקב המבט אבד',
            stopped: 'המצלמה נעצרה',
            error: `שגיאת EyeTrax: ${payload.message}`,
          };
          setTrackingStatus(labels[payload.status] || payload.status);
          if (['camera_ready', 'calibration_required', 'tracking_ready'].includes(payload.status)) {
            setCameraReady(true);
          }
          if ([
            'initializing',
            'camera_opening',
            'calibrating',
            'calibration_complete',
            'calibration_cancelled',
            'error',
            'stopped',
          ].includes(payload.status)) {
            setCameraReady(false);
          }
          if (payload.status === 'calibrating') setCalibrationBusy(true);
          if (['calibration_complete', 'calibration_cancelled', 'error'].includes(payload.status)) {
            setCalibrationBusy(false);
          }
          if (payload.status === 'tracking_lost') stopTracking('face_not_found');
          if (payload.status === 'error') setStatus(labels.error);
          if (payload.status === 'calibration_complete') setStatus(labels.calibration_complete);
          if (payload.status === 'calibration_required') {
            setStatus('המצלמה מחוברת; יש לבצע כיול לפני בחירה במבט');
          }
          if (payload.status === 'camera_ready') {
            setStatus('מצלמה ומודל כיול מוכנים; ממתין למבט');
          }
          if (payload.status === 'calibrating') {
            setCalibration((current) => current || { phase: 'face_wait' });
            setStatus('הכיול מוצג בתוך האפליקציה; הביטו בנקודות שעל המסך.');
          }
          if (payload.status === 'calibration_complete') {
            markInitialCalibrationComplete();
            setCalibration({ phase: 'complete' });
          }
          if (payload.status === 'tracking_ready' && firstRun) {
            markInitialCalibrationComplete();
            setCalibration(null);
            setScreen('home');
          }
          if (payload.status === 'calibration_cancelled') {
            setCalibration((current) => current ? { phase: 'cancelled' } : current);
          }
          if (payload.status === 'error') {
            setCalibration((current) => current
              ? { phase: 'error', message: payload.message }
              : current);
          }
          return;
        }

        if (payload.type === 'calibration') {
          setCalibration(payload);
          return;
        }

        if (payload.type === 'notification_result') {
          handleNotificationResult(payload, socket);
          return;
        }

        if (payload.type === 'error') {
          setCalibrationBusy(false);
          if (typeof payload.message === 'string' && payload.message.includes('notify')) {
            handleNotificationResult({ success: false, message: payload.message }, socket);
            return;
          }
          setStatus(`שגיאת חיבור EyeTrax: ${payload.message}`);
          setCalibration((current) => current
            ? { phase: 'error', message: payload.message }
            : current);
          return;
        }

        if (payload.type !== 'gaze') return;
        if (payload.tracking !== true) {
          stopTracking(payload.reason);
          return;
        }

        const point = smootherRef.current.update(payload);
        if (!point) {
          stopTracking('invalid_sample');
          return;
        }
        clearTimeout(trackingTimeout.current);
        trackingTimeout.current = setTimeout(() => stopTracking('stale_sample'), 600);
        if (!gazeWasTracking.current) {
          setTrackingStatus('מעקב המבט פעיל');
          setStatus('מעקב המבט פעיל — התמקדו באריח לבחירה');
        }
        gazeWasTracking.current = true;
        if (prefsRef.current.gazeIndicator) setGazePoint(point);
        engine.update(point.x * window.innerWidth, point.y * window.innerHeight);
      };
      socket.onerror = () => {
        if (cancelled) return;
        failPendingNotifications();
        setBackendConnected(false);
        setCameraReady(false);
        pendingCalibrationRef.current = null;
        setGazePoint(null);
        setCalibrationBusy(false);
        setCalibration((current) => current && current.phase === 'connecting'
          ? { phase: 'error', message: 'שרת EyeTrax אינו זמין; הפעילו אותו ונסו שוב.' }
          : current);
        setTrackingStatus('שרת EyeTrax אינו זמין; בדקו שהשרת המקומי פועל');
      };
      socket.onclose = () => {
        if (socketRef.current === socket) socketRef.current = null;
        if (cancelled) return;
        failPendingNotifications();
        setBackendConnected(false);
        setCameraReady(false);
        pendingCalibrationRef.current = null;
        setCalibrationBusy(false);
        setCalibration((current) => current && !['complete', 'cancelled'].includes(current.phase)
          ? { phase: 'error', message: 'החיבור לשרת EyeTrax נותק.' }
          : current);
        stopTracking('connection_closed');
        if (!cancelled) {
          setTrackingStatus('החיבור לשרת EyeTrax נותק; מנסה להתחבר מחדש');
          reconnectTimer = setTimeout(connect, 1500);
        }
      };
    };

    const resize = () => {
      sendViewport();
      engine.update(null, null);
    };
    window.addEventListener('resize', resize);
    connect();

    return () => {
      cancelled = true;
      clearTimeout(reconnectTimer);
      clearTimeout(trackingTimeout.current);
      window.removeEventListener('resize', resize);
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'stop' }));
      }
      socket?.close();
      if (socketRef.current === socket) socketRef.current = null;
      setBackendConnected(false);
      setCameraReady(false);
      setCalibrationBusy(false);
      pendingCalibrationRef.current = null;
      smootherRef.current.reset();
      gazeWasTracking.current = false;
      engine.update(null, null);
    };
  }, [inputMode, engine]);

  const updatePrefs = (update) => {
    setPrefs((current) => {
      const next = typeof update === 'function' ? update(current) : update;
      prefsRef.current = next;
      return next;
    });
  };

  const showScreen = (nextScreen, announcement = null) => {
    engine.update(null, null);
    screenAnnouncement.current = announcement;
    setScreen(nextScreen);
  };

  const say = (text, { urgent = false } = {}) => {
    setStatus(text);
    notifyCaregivers(text, urgent);
    if (!soundRef.current) return;
    if (!('speechSynthesis' in window)) {
      if (screen !== 'keyboard') setStatus(`${text} · הקראה אינה זמינה`);
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'he-IL';
      const voice = window.speechSynthesis
        .getVoices()
        .find((candidate) => candidate.lang.toLowerCase().startsWith('he'));
      if (voice) utterance.voice = voice;
      else if (screen !== 'keyboard') setStatus(`${text} · לא נמצא קול עברי מותקן`);
      utterance.rate = 0.9;
      utterance.onerror = () => {
        if (screen !== 'keyboard' && statusRef.current === text) {
          setStatus(`${text} · ההקראה לא הופעלה`);
        }
      };
      window.speechSynthesis.speak(utterance);
    } catch {
      if (screen !== 'keyboard') setStatus(`${text} · ההקראה אינה זמינה`);
    }
  };

  const editMessage = (edit) => {
    setMessage((current) => {
      const next = edit(current);
      requestAnimationFrame(() => {
        const area = document.getElementById('message');
        if (area) area.scrollTop = area.scrollHeight;
      });
      return next;
    });
  };

  const setInput = (mode) => {
    if (!['mouse', 'gaze'].includes(mode)) throw new Error('Unknown input mode');
    engine.update(null, null);
    inputModeRef.current = mode;
    setInputMode(mode);
    if (mode === 'mouse') setGazePoint(null);
    setTrackingStatus(mode === 'mouse' ? 'עכבר פעיל' : 'ממתין לחיבור EyeTrax');
    setStatus(mode === 'mouse' ? 'מצב עכבר פעיל' : 'מתחבר לשרת EyeTrax המקומי');
  };

  const requestCalibration = (method) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      setCalibrationBusy(true);
      setCalibration({ phase: 'face_wait', method });
      setStatus('הכיול מוצג בתוך האפליקציה');
      socket.send(JSON.stringify({ type: 'calibrate', method }));
      return;
    }

    pendingCalibrationRef.current = method;
    setCalibrationBusy(true);
    setCalibration({ phase: 'connecting', method });
    setStatus('מתחבר לשרת המקומי כדי להתחיל כיול');
    if (inputModeRef.current !== 'gaze') setInput('gaze');
  };

  const cancelCalibration = () => {
    pendingCalibrationRef.current = null;
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      setCalibration({ phase: 'cancelling' });
      socket.send(JSON.stringify({ type: 'cancel_calibration' }));
    } else {
      setCalibrationBusy(false);
      setCalibration({ phase: 'cancelled' });
    }
  };

  const dismissCalibration = () => {
    setCalibration(null);
    setCalibrationBusy(false);
    setScreen(returnScreen);
  };

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else {
        setStatus('מסך מלא אינו נתמך בדפדפן הזה');
      }
    } catch (error) {
      setStatus(`לא ניתן להפעיל מסך מלא: ${error.message}`);
    }
  };

  const activate = (id) => {
    clearTimeout(feedbackTimer.current);
    setFeedbackId(id);
    feedbackTimer.current = setTimeout(() => setFeedbackId(null), 850);
    actionsRef.current[id]?.();
  };

  const activateFromKeyboard = (id) => {
    const element = [...document.querySelectorAll('[data-dwell-id]')]
      .find((candidate) => candidate.dataset.dwellId === id);
    if (!element || !engine.isAllowed({ id, element })) return;
    engine.cancel();
    activate(id);
  };

  const updateDelay = (field, delta) => {
    updatePrefs((current) => ({
      ...current,
      [field]: Math.max(field === 'delay' ? 0.5 : 0.5, Math.min(field === 'delay' ? 5.5 : 2.5, current[field] + delta)),
    }));
  };

  const openSettings = () => {
    if (screen === 'settings' || screen === 'contact') {
      showScreen(returnScreen);
    } else {
      setReturnScreen(screen);
      showScreen('settings');
    }
  };

  const confirmHelp = () => {
    const helpText = prefs.gender === 'f'
      ? 'אני צריכה עזרה דחופה'
      : 'אני צריך עזרה דחופה';
    say(helpText, { urgent: true });
    window.dispatchEvent(new CustomEvent('aac:help', {
      detail: { message: helpText, phone: prefs.phone },
    }));
    showScreen('home', 'נבחרה בקשת עזרה; שירותי חירום לא הוזעקו');
  };

  const controls = {
    'tile:food': () => say(prefs.gender === 'f' ? 'אני רעבה' : 'אני רעב'),
    'tile:water': () => say(prefs.gender === 'f' ? 'אני צמאה' : 'אני צמא'),
    'tile:bed': () => say(prefs.gender === 'f' ? 'אני צריכה לנוח' : 'אני צריך לנוח'),
    'tile:bath': () => say(prefs.gender === 'f' ? 'אני צריכה לשירותים' : 'אני צריך לשירותים'),
    'tile:chat': () => showScreen('keyboard'),
    'tile:bell': () => showScreen('help'),
    'keyboard:back': () => showScreen('home'),
    'keyboard:clear': () => editMessage(() => ''),
    'keyboard:speak': () => {
      if (message.trim()) say(message);
    },
    'help:confirm': confirmHelp,
    'help:cancel': () => showScreen('home'),
    'stepper:increase': () => updateDelay('delay', 0.5),
    'stepper:decrease': () => updateDelay('delay', -0.5),
    'keyboardStepper:increase': () => updateDelay('keyboardDelay', 0.5),
    'keyboardStepper:decrease': () => updateDelay('keyboardDelay', -0.5),
    'gender:m': () => updatePrefs((current) => ({ ...current, gender: 'm' })),
    'gender:f': () => updatePrefs((current) => ({ ...current, gender: 'f' })),
    'settings:contact': () => {
      setPhoneDraft(prefs.phone);
      setPhoneError('');
      showScreen('contact');
    },
    settings: openSettings,
    'settings:back': () => showScreen(returnScreen),
    'input:mouse': () => setInput('mouse'),
    'input:gaze': () => setInput('gaze'),
    'gaze-indicator-toggle': () => updatePrefs((current) => ({
      ...current,
      gazeIndicator: !current.gazeIndicator,
    })),
    fullscreen: toggleFullscreen,
    'phone:save': () => {
      if (!/^\d{7,15}$/.test(phoneDraft)) {
        setPhoneError('יש להזין מספר בן 7–15 ספרות');
        return;
      }
      updatePrefs((current) => ({ ...current, phone: phoneDraft }));
      showScreen('settings');
    },
    'phone:delete': () => {
      setPhoneDraft((current) => current.slice(0, -1));
      setPhoneError('');
    },
    'contact:cancel': () => showScreen('settings'),
    'theme': () => updatePrefs((current) => ({
      ...current,
      theme: current.theme === 'dark' ? 'light' : 'dark',
    })),
    'eye': () => setPaused((current) => !current),
    'sound': () => {
      setSound((current) => {
        if (current && 'speechSynthesis' in window) window.speechSynthesis.cancel();
        return !current;
      });
    },
  };
  for (const [id, handler] of Object.entries(controls)) actionsRef.current[id] = handler;
  for (const letterId of ['key:language', 'key:delete', 'key:space', 'key:period', 'key:question']) {
    const index = letterId === 'key:language' ? null : letterId;
    if (index === null) {
      actionsRef.current[letterId] = () => setLanguage((current) => current === 'he' ? 'en' : 'he');
    } else if (letterId === 'key:delete') {
      actionsRef.current[letterId] = () => editMessage((text) => Array.from(text).slice(0, -1).join(''));
    } else if (letterId === 'key:space') {
      actionsRef.current[letterId] = () => editMessage((text) => text + ' ');
    } else if (letterId === 'key:period') {
      actionsRef.current[letterId] = () => editMessage((text) => text + '.');
    } else {
      actionsRef.current[letterId] = () => editMessage((text) => text + '?');
    }
  }
  for (const [rowIndex, row] of (language === 'he'
    ? ['/׳קראטוןםפ', 'שדגכעיחלךף', 'זסבהנמצתץ']
    : ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM']).entries()) {
    Array.from(row).forEach((letter, index) => {
      actionsRef.current[`key:${rowIndex}:${index}`] = () => editMessage((text) => text + letter);
    });
  }
  '123456789'.split('').forEach((digit) => {
    actionsRef.current[`phone:${digit}`] = () => {
      setPhoneDraft((current) => current.length < 15 ? current + digit : current);
      setPhoneError('');
    };
  });
  actionsRef.current['phone:zero'] = () => {
    setPhoneDraft((current) => current.length < 15 ? current + '0' : current);
    setPhoneError('');
  };

  const renderButton = ({
    id,
    label,
    icon,
    className,
    fast,
    control = false,
    tone,
    surface,
    pressed,
    onActivate,
    disabled,
  }) => {
    if (onActivate) actionsRef.current[id] = onActivate;
    return (
      <DwellButton
        key={id}
        id={id}
        label={label}
        icon={icon}
        className={className}
        fast={fast}
        control={control}
        tone={tone}
        surface={surface}
        pressed={pressed}
        disabled={disabled}
        tracking={dwellProgress?.targetId === id}
        chosen={feedbackId === id}
        progress={dwellProgress?.targetId === id ? dwellProgress.percent : 0}
        remaining={dwellProgress?.targetId === id ? dwellProgress.remaining.toFixed(1) : ''}
        onKeyboardActivate={activateFromKeyboard}
        onMouseActivate={activate}
        ariaDisabled={disabled}
        tabIndex={disabled ? -1 : 0}
      />
    );
  };

  const contactCancel = () => showScreen('settings');
  const themeIcon = prefs.theme === 'dark' ? 'sun' : 'moon';

  return (
    <>
      <DwellButton
        id="settings"
        className="floating settings-button"
        label=""
        icon="settings"
        ariaLabel="הגדרות"
        tracking={dwellProgress?.targetId === 'settings'}
        chosen={feedbackId === 'settings'}
        progress={dwellProgress?.targetId === 'settings' ? dwellProgress.percent : 0}
        remaining={dwellProgress?.targetId === 'settings' ? dwellProgress.remaining.toFixed(1) : ''}
        onKeyboardActivate={activateFromKeyboard}
        onMouseActivate={activate}
      />
      <DwellButton
        id="theme"
        className="floating theme-button"
        label=""
        icon={themeIcon}
        ariaLabel={prefs.theme === 'dark' ? 'מצב בהיר' : 'מצב כהה'}
        control
        pressed={prefs.theme === 'dark'}
        tracking={dwellProgress?.targetId === 'theme'}
        chosen={feedbackId === 'theme'}
        progress={dwellProgress?.targetId === 'theme' ? dwellProgress.percent : 0}
        remaining={dwellProgress?.targetId === 'theme' ? dwellProgress.remaining.toFixed(1) : ''}
        onKeyboardActivate={activateFromKeyboard}
        onMouseActivate={activate}
      />
      <main>
        <HomeScreen hidden={screen !== 'home'} gender={prefs.gender} renderButton={renderButton} />
        <KeyboardScreen
          hidden={screen !== 'keyboard'}
          message={message}
          language={language}
          renderButton={renderButton}
          onEdit={editMessage}
          onLanguage={() => setLanguage((current) => current === 'he' ? 'en' : 'he')}
          onBack={() => showScreen('home')}
          onSpeak={() => {
            if (message.trim()) say(message);
          }}
        />
        <HelpScreen
          hidden={screen !== 'help'}
          renderButton={renderButton}
          onConfirm={confirmHelp}
          onCancel={() => showScreen('home')}
        />
        <SettingsScreen
          hidden={screen !== 'settings'}
          fullscreen={fullscreen}
          delay={prefs.delay}
          keyboardDelay={prefs.keyboardDelay}
          gender={prefs.gender}
          phone={prefs.phone}
          inputMode={inputMode}
          trackingStatus={trackingStatus}
          backendConnected={backendConnected}
          cameraReady={cameraReady}
          calibrationBusy={calibrationBusy}
          indicatorEnabled={prefs.gazeIndicator}
          renderButton={renderButton}
          onDelay={(delta) => updateDelay('delay', delta)}
          onKeyboardDelay={(delta) => updateDelay('keyboardDelay', delta)}
          onGender={(gender) => updatePrefs((current) => ({ ...current, gender }))}
          onContact={() => {
            setPhoneDraft(prefs.phone);
            setPhoneError('');
            showScreen('contact');
          }}
          onInputMode={setInput}
          onIndicatorToggle={() => updatePrefs((current) => ({
            ...current,
            gazeIndicator: !current.gazeIndicator,
          }))}
          onToggleFullscreen={toggleFullscreen}
          onCalibrate={requestCalibration}
          onBack={() => showScreen(returnScreen)}
        />
        <ContactScreen
          hidden={screen !== 'contact'}
          phoneDraft={phoneDraft}
          error={phoneError}
          renderButton={renderButton}
          onDigit={(digit) => {
            setPhoneDraft((current) => current.length < 15 ? current + digit : current);
            setPhoneError('');
          }}
          onDelete={() => {
            setPhoneDraft((current) => current.slice(0, -1));
            setPhoneError('');
          }}
          onCancel={contactCancel}
        />
      </main>
      <footer>
        <DwellButton
          id="eye"
          className="floating"
          label=""
          icon={paused ? 'eyeOff' : 'eye'}
          ariaLabel={paused ? 'חידוש בחירה' : 'השהיית בחירה'}
          control
          pressed={paused}
          tracking={dwellProgress?.targetId === 'eye'}
          chosen={feedbackId === 'eye'}
          progress={dwellProgress?.targetId === 'eye' ? dwellProgress.percent : 0}
          remaining={dwellProgress?.targetId === 'eye' ? dwellProgress.remaining.toFixed(1) : ''}
          onKeyboardActivate={activateFromKeyboard}
          onMouseActivate={activate}
        />
        <div className="feedback">
          <p id="status" role="status" aria-live="polite">{status}</p>
        </div>
        <DwellButton
          id="sound"
          className="floating"
          label=""
          icon={sound ? 'sound' : 'mute'}
          ariaLabel={sound ? 'השתקת קול' : 'הפעלת קול'}
          control
          pressed={!sound}
          tracking={dwellProgress?.targetId === 'sound'}
          chosen={feedbackId === 'sound'}
          progress={dwellProgress?.targetId === 'sound' ? dwellProgress.percent : 0}
          remaining={dwellProgress?.targetId === 'sound' ? dwellProgress.remaining.toFixed(1) : ''}
          onKeyboardActivate={activateFromKeyboard}
          onMouseActivate={activate}
        />
      </footer>
      {prefs.gazeIndicator && gazePoint && inputMode === 'gaze' && !calibration && (
        <div
          id="gazeIndicator"
          className="gaze-indicator"
          style={{
            left: `${gazePoint.x * 100}%`,
            top: `${gazePoint.y * 100}%`,
          }}
          aria-hidden="true"
        />
      )}
      <CalibrationOverlay
        calibration={calibration}
        onStart={requestCalibration}
        onCancel={cancelCalibration}
        onDismiss={dismissCalibration}
      />
    </>
  );
}
