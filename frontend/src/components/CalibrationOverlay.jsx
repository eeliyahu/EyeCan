import { useEffect, useRef, useState } from 'react';
import { Icon } from './Icon.jsx';

const AUTO_START_SECONDS = 15;

const messages = {
  connecting: 'מתחבר למערכת מעקב העיניים…',
  face_wait: 'הביטו קדימה מול המצלמה, בלי להזיז את הראש',
  face_countdown: 'מצוין, הישארו כך…',
  pulse: 'הביטו במרכז העיגול',
  capture: 'החזיקו את המבט',
  lissajous: 'עקבו בעיניים אחרי העיגול',
  cancelling: 'מבטל כיול…',
  complete: 'הכיול הושלם',
  cancelled: 'הכיול בוטל',
  error: 'הכיול נכשל',
};

function Intro({ ready, status, fullscreen, onFullscreen, onStart, onSkip, onSwitchCamera }) {
  const [seconds, setSeconds] = useState(AUTO_START_SECONDS);
  const startRef = useRef(onStart);
  startRef.current = onStart;

  // A person who cannot click still gets calibrated: it starts by itself once the camera is ready.
  useEffect(() => {
    if (!ready) {
      setSeconds(AUTO_START_SECONDS);
      return undefined;
    }
    const timer = setInterval(() => setSeconds((value) => value - 1), 1000);
    return () => clearInterval(timer);
  }, [ready]);

  useEffect(() => {
    if (seconds === 0) startRef.current('13p', false);
  }, [seconds]);

  return (
    <section className="overlay intro" role="dialog" aria-modal="true" aria-labelledby="calibrationTitle">
      <Icon name="calibrate" className="hero" />
      <h1 id="calibrationTitle">ברוכים הבאים ל־EyeCan</h1>
      <p>נכייל את מעקב העיניים: הביטו בכל עיגול שמופיע, והשאירו את הראש יציב.</p>
      <p className="countdown" role="status">
        {ready ? `הכיול יתחיל לבד בעוד ${Math.max(0, seconds)} שניות` : status}
      </p>
      <div className="intro-actions">
        {!fullscreen && (
          <button type="button" onClick={onFullscreen}>
            <Icon name="maximize" /> כניסה למסך מלא
          </button>
        )}
        <button type="button" className="primary" autoFocus onClick={() => onStart('13p', true)}>
          <Icon name="calibrate" /> להתחיל כיול עכשיו
        </button>
        <button type="button" onClick={onSwitchCamera}>
          החלפת מצלמה
        </button>
        <button type="button" onClick={onSkip}>
          <Icon name="mouse" /> להמשיך עם עכבר
        </button>
      </div>
    </section>
  );
}

export function CalibrationOverlay({ calibration, onCancel, onDismiss, ...intro }) {
  if (!calibration) return null;
  if (calibration.phase === 'intro') return <Intro {...intro} />;

  const terminal = ['complete', 'cancelled', 'error'].includes(calibration.phase);
  const onTarget = ['pulse', 'capture', 'lissajous'].includes(calibration.phase);
  const text = calibration.phase === 'error' && calibration.message
    ? calibration.message
    : messages[calibration.phase] || 'מכין כיול…';

  return (
    <section className="overlay calibration" role="dialog" aria-modal="true" aria-label="כיול מעקב מבט">
      {onTarget && (
        <div
          className={`target ${calibration.phase}`}
          style={{
            left: `${calibration.x * 100}%`,
            top: `${calibration.y * 100}%`,
            '--calibration-progress': `${Math.min(1, calibration.progress || 0) * 100}%`,
          }}
          aria-hidden="true"
        />
      )}
      <div className={`calibration-message ${onTarget ? 'small' : ''}`} role="status">
        {calibration.phase === 'complete' && <Icon name="check" className="hero" />}
        <p>{text}</p>
        {calibration.phase === 'complete' && calibration.quality && <p>{calibration.quality}</p>}
        {onTarget && calibration.phase !== 'lissajous' && <p>{calibration.index} מתוך {calibration.total}</p>}
      </div>
      <button type="button" className="calibration-cancel" onClick={terminal ? onDismiss : onCancel}>
        {terminal ? 'חזרה' : 'ביטול הכיול'}
      </button>
    </section>
  );
}
