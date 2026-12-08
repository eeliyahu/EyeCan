import { Icon } from './Icon.jsx';

export const tiles = [
  { id: 'food', clip: 'food', m: 'אני רעב', f: 'אני רעבה', icon: 'food', tag: 'fork_and_knife' },
  { id: 'water', clip: 'water', m: 'אני צמא', f: 'אני צמאה', icon: 'water', tag: 'droplet' },
  { id: 'bed', clip: 'bed', m: 'אני צריך לנוח', f: 'אני צריכה לנוח', icon: 'bed', tag: 'bed' },
  { id: 'bath', clip: 'bath', m: 'אני צריך לשירותים', f: 'אני צריכה לשירותים', icon: 'toilet', tag: 'toilet' },
  { id: 'chat', m: 'אני רוצה לדבר', f: 'אני רוצה לדבר', icon: 'talk' },
  { id: 'bell', m: 'אני צריך עזרה דחופה', f: 'אני צריכה עזרה דחופה', icon: 'siren' },
];

export function HomeScreen({ gender, renderButton }) {
  return (
    <div className="tiles" role="group" aria-label="מה לשלוח למטפל">
      {tiles.map((tile) => renderButton({
        id: `tile:${tile.id}`,
        label: tile[gender],
        icon: tile.icon,
        className: `tile ${tile.id}`,
      }))}
    </div>
  );
}

const keyboardGroups = {
  he: ['אבגדה', 'וזחטי', 'כלמנס', 'עפצקר', 'שת.?'],
  en: ['ABCDE', 'FGHIJ', 'KLMNO', 'PQRST', 'UVWXYZ'],
};

export function KeyboardScreen({
  message, language, group, renderButton, onGroup, onType, onDelete, onClear, onLanguage,
  onBack, onSpeak,
}) {
  const letters = group === null ? null : Array.from(keyboardGroups[language][group]);
  return (
    <div className="screen keyboard">
      <div className="topbar">
        {renderButton({ id: 'keyboard:back', label: 'למסך הראשי', icon: 'back', onActivate: onBack })}
        <div
          className="message"
          data-rest
          role="textbox"
          aria-label="ההודעה שנכתבה"
          aria-readonly="true"
          aria-live="polite"
          dir={language === 'he' ? 'rtl' : 'ltr'}
        >
          {message}<span className="caret" aria-hidden="true" />
        </div>
        {renderButton({
          id: 'keyboard:speak', label: 'שליחה', icon: 'send', className: 'primary', onActivate: onSpeak,
        })}
      </div>
      <div className="tiles keys" dir={language === 'he' ? 'rtl' : 'ltr'}>
        {letters === null ? (
          <>
            {keyboardGroups[language].map((value, index) => renderButton({
              id: `group:${index}`,
              label: Array.from(value).join(' '),
              className: 'tile key group',
              fast: true,
              onActivate: () => onGroup(index),
            }))}
            {renderButton({
              id: 'key:space', label: 'רווח', icon: 'space', className: 'tile key', fast: true,
              onActivate: () => onType(' '),
            })}
          </>
        ) : (
          <>
            {letters.map((letter) => renderButton({
              id: `letter:${letter}`,
              label: letter,
              className: 'tile key letter',
              fast: true,
              onActivate: () => onType(letter),
            }))}
            {renderButton({
              id: 'group:back', label: 'חזרה לקבוצות', icon: 'back', className: 'tile key', fast: true,
              onActivate: () => onGroup(null),
            })}
          </>
        )}
      </div>
      <div className="bar">
        {renderButton({ id: 'key:delete', label: 'מחיקת אות', icon: 'backspace', fast: true, onActivate: onDelete })}
        {renderButton({ id: 'keyboard:clear', label: 'ניקוי הכל', icon: 'close', onActivate: onClear })}
        {renderButton({
          id: 'key:language', label: language === 'he' ? 'English' : 'עברית', onActivate: onLanguage,
        })}
      </div>
    </div>
  );
}

export function HelpScreen({ renderButton, onConfirm, onCancel }) {
  return (
    <div className="screen help">
      <h1>לשלוח בקשת עזרה דחופה למטפל?</h1>
      <p className="notice">שירותי חירום אינם מוזעקים.</p>
      <div className="help-actions">
        {renderButton({
          id: 'help:confirm', label: 'כן, לשלוח', icon: 'siren', className: 'tile bell', onActivate: onConfirm,
        })}
        {renderButton({
          id: 'help:cancel', label: 'לא, חזרה', icon: 'back', className: 'tile', onActivate: onCancel,
        })}
      </div>
    </div>
  );
}

export function SettingsScreen({
  prefs, inputMode, fullscreen, trackingStatus, camera, calibrationBusy, ntfy,
  renderButton, onDelay, onKeyboardDelay, onPref, onInputMode, onToggleFullscreen, onCalibrate,
  onSwitchCamera, onTest, onContact, onStatement, onBack,
}) {
  const stepper = (id, value, name, onChange) => (
    <div className="stepper" role="group" aria-label={name}>
      {renderButton({ id: `${id}:decrease`, icon: 'minus', ariaLabel: `פחות זמן, ${name}`, onActivate: () => onChange(-0.5) })}
      <output aria-live="polite"><strong>{value.toFixed(1)}</strong> שניות</output>
      {renderButton({ id: `${id}:increase`, icon: 'plus', ariaLabel: `יותר זמן, ${name}`, onActivate: () => onChange(0.5) })}
    </div>
  );

  return (
    <div className="screen settings">
      <div className="topbar">
        {renderButton({ id: 'settings:back', label: 'חזרה', icon: 'back', className: 'primary', onActivate: onBack })}
        <h1>הגדרות</h1>
        {renderButton({ id: 'settings:statement', label: 'הצהרת נגישות', icon: 'info', onActivate: onStatement })}
      </div>
      <div className="settings-grid">
        <section className="card" aria-labelledby="s-calibration">
          <h2 id="s-calibration">כיול מבט</h2>
          <p role="status" data-rest>
            {trackingStatus}
            {camera && <> · מצלמה <bdi dir="ltr">{camera.width}×{camera.height}</bdi></>}
          </p>
          <div className="row">
            {renderButton({
              id: 'calibrate:13p', label: 'כיול מדויק', icon: 'calibrate', disabled: calibrationBusy,
              onActivate: () => onCalibrate('13p'),
            })}
            {renderButton({
              id: 'calibrate:5p', label: 'כיול מהיר', disabled: calibrationBusy,
              onActivate: () => onCalibrate('5p'),
            })}
          </div>
          <div className="row">
            {renderButton({
              id: 'calibrate:recenter', label: 'תיקון סטייה', disabled: calibrationBusy,
              onActivate: () => onCalibrate('recenter'),
            })}
            {renderButton({ id: 'camera:switch', label: 'החלפת מצלמה', onActivate: onSwitchCamera })}
          </div>
        </section>
        <section className="card" aria-labelledby="s-delay">
          <h2 id="s-delay">זמן מבט לבחירה</h2>
          {stepper('delay', prefs.delay, 'זמן מבט לבחירה', onDelay)}
        </section>
        <section className="card" aria-labelledby="s-keys">
          <h2 id="s-keys">זמן מבט במקלדת</h2>
          {stepper('keyboardDelay', prefs.keyboardDelay, 'זמן מבט במקלדת', onKeyboardDelay)}
        </section>
        <section className="card" aria-labelledby="s-notify">
          <h2 id="s-notify">התראות למטפל</h2>
          <p>{ntfy.topic ? <>ערוץ ntfy: <bdi dir="ltr">{ntfy.topic}</bdi></> : 'ערוץ ההתראות לא הוגדר'}</p>
          <div className="row">
            {renderButton({ id: 'settings:test', label: 'הודעת בדיקה', icon: 'send', onActivate: onTest })}
            {renderButton({ id: 'settings:contact', label: prefs.phone || 'איש קשר', icon: 'phone', onActivate: onContact })}
          </div>
        </section>
        <section className="card" aria-labelledby="s-view">
          <h2 id="s-view">פנייה ותצוגה</h2>
          <div className="row">
            {renderButton({ id: 'gender:m', label: 'זכר', pressed: prefs.gender === 'm', onActivate: () => onPref({ gender: 'm' }) })}
            {renderButton({ id: 'gender:f', label: 'נקבה', pressed: prefs.gender === 'f', onActivate: () => onPref({ gender: 'f' }) })}
          </div>
          <div className="row">
            {renderButton({
              id: 'dot', label: prefs.gazeIndicator ? 'נקודת מבט: מוצגת' : 'נקודת מבט: מוסתרת',
              pressed: prefs.gazeIndicator, onActivate: () => onPref({ gazeIndicator: !prefs.gazeIndicator }),
            })}
          </div>
        </section>
        <section className="card" aria-labelledby="s-control">
          <h2 id="s-control">שליטה ומסך</h2>
          <div className="row">
            {renderButton({ id: 'input:gaze', label: 'מבט', icon: 'eye', pressed: inputMode === 'gaze', onActivate: () => onInputMode('gaze') })}
            {renderButton({ id: 'input:mouse', label: 'עכבר', icon: 'mouse', pressed: inputMode === 'mouse', onActivate: () => onInputMode('mouse') })}
          </div>
          <div className="row">
            {renderButton({
              id: 'fullscreen',
              label: fullscreen ? 'יציאה ממסך מלא' : 'כניסה למסך מלא',
              icon: fullscreen ? 'minimize' : 'maximize',
              control: true,
              onActivate: onToggleFullscreen,
            })}
          </div>
        </section>
      </div>
    </div>
  );
}

export function ContactScreen({ phoneDraft, error, renderButton, onDigit, onDelete, onSave, onCancel }) {
  const digit = (value) => renderButton({
    id: `phone:${value}`, label: value, className: 'key', fast: true, onActivate: () => onDigit(value),
  });
  return (
    <div className="screen contact">
      <div className="topbar">
        {renderButton({ id: 'contact:cancel', label: 'ביטול', icon: 'back', onActivate: onCancel })}
        <div className="message number" dir="ltr" role="status" aria-label="מספר טלפון">{phoneDraft || '—'}</div>
        {renderButton({ id: 'phone:save', label: 'אישור', icon: 'check', className: 'primary', onActivate: onSave })}
      </div>
      <p className="notice" role="alert">{error}</p>
      <div className="number-keys" dir="ltr">
        {Array.from('123456789').map(digit)}
        <span />
        {digit('0')}
        {renderButton({ id: 'phone:delete', label: 'מחיקה', icon: 'backspace', fast: true, onActivate: onDelete })}
      </div>
    </div>
  );
}

export function StatementScreen({ renderButton, onBack }) {
  return (
    <div className="screen statement">
      <div className="topbar">
        {renderButton({ id: 'statement:back', label: 'חזרה', icon: 'back', className: 'primary', onActivate: onBack })}
        <h1>הצהרת נגישות</h1>
        <span />
      </div>
      <article className="card">
        <p>EyeCan נועדה לאפשר תקשורת במבט לאנשים עם ALS ולכל מי שאינו יכול להשתמש בידיו.</p>
        <p>המערכת תוכננה לפי ת״י 5568 והנחיות <bdi dir="ltr">WCAG 2.2</bdi>, בשאיפה לרמה AAA. זוהי גרסת הדגמה, וטרם בוצעה בדיקת נגישות מוסמכת.</p>
        <ul>
          <li><Icon name="eye" /> בחירה במבט, בעכבר, במגע או במקלדת</li>
          <li><Icon name="check" /> ניגודיות של 7 ל־1 לפחות, כפתורים גדולים ותוויות טקסט</li>
          <li><Icon name="settings" /> זמן הבחירה ניתן לשינוי, ואפשר להשהות את הבחירה</li>
          <li><Icon name="sound" /> משוב קולי, חזותי וטקסטואלי לכל פעולה</li>
        </ul>
      </article>
    </div>
  );
}
