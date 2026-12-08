const messages = {
  connecting: 'מתחבר לשרת EyeTrax המקומי…',
  face_wait: 'הביטו קדימה והישארו מול המצלמה',
  face_countdown: 'הישארו מול המצלמה',
  pulse: 'הביטו בנקודה הירוקה',
  capture: 'החזיקו את המבט על הנקודה',
  lissajous: 'עקבו בעיניים אחרי הנקודה',
  cancelling: 'מבטל כיול…',
  complete: 'הכיול הושלם ונשמר מקומית',
  cancelled: 'הכיול בוטל',
  error: 'הכיול נכשל',
};

export function CalibrationOverlay({ calibration, onStart, onCancel, onDismiss }) {
  if (!calibration) return null;

  if (calibration.phase === 'intro') {
    return (
      <section
        className="calibration-overlay calibration-intro"
        role="dialog"
        aria-modal="true"
        aria-labelledby="calibrationTitle"
      >
        <div className="calibration-intro-content">
          <h2 id="calibrationTitle">ברוכים הבאים ל־EyeCan</h2>
          <p>לפני השימוש הראשון, בחרו כיול והביטו בנקודות שיופיעו. אין צורך ללחוץ בזמן הכיול.</p>
          <div className="calibration-methods">
            {[
              ['5p', 'כיול 5 נקודות'],
              ['9p', 'כיול 9 נקודות'],
              ['dense', 'כיול רשת צפופה'],
              ['lissajous', 'כיול מסלול רציף'],
            ].map(([method, label]) => (
              <button key={method} type="button" onClick={() => onStart(method)}>
                {label}
              </button>
            ))}
          </div>
          <button className="calibration-action" type="button" onClick={onDismiss}>
            המשך בלי כיול
          </button>
        </div>
      </section>
    );
  }

  const terminal = ['complete', 'cancelled', 'error'].includes(calibration.phase);
  const x = Number.isFinite(calibration.x) ? calibration.x : 0.5;
  const y = Number.isFinite(calibration.y) ? calibration.y : 0.5;
  const progress = Math.max(0, Math.min(1, calibration.progress || 0));
  const message = terminal && calibration.message
    ? calibration.message
    : messages[calibration.phase] || 'מכין כיול…';

  return (
    <section className="calibration-overlay" role="dialog" aria-modal="true" aria-labelledby="calibrationTitle">
      <h2 id="calibrationTitle">כיול מעקב מבט</h2>
      {!terminal && (
        <div
          className={`calibration-target ${calibration.phase === 'pulse' ? 'pulsing' : ''}`}
          style={{
            left: `${x * 100}%`,
            top: `${y * 100}%`,
            '--calibration-progress': `${progress * 100}%`,
          }}
          aria-hidden="true"
        />
      )}
      <div className="calibration-message" role="status" aria-live="polite">
        <p>{terminal && calibration.phase === 'error' ? message : messages[calibration.phase] || message}</p>
        {!terminal && calibration.total > 0 && calibration.index > 0 && (
          <small>{calibration.index} מתוך {calibration.total}</small>
        )}
      </div>
      <button
        className="calibration-action"
        type="button"
        onClick={terminal ? onDismiss : onCancel}
      >
        {terminal ? 'חזרה לאפליקציה' : calibration.phase === 'cancelling' ? 'מבטל…' : 'ביטול הכיול'}
      </button>
    </section>
  );
}
