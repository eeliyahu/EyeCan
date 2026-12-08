const tiles = [
  ['tile:food', 'אני רעב', 'אני רעבה', 'food', 'food'],
  ['tile:water', 'אני צמא', 'אני צמאה', 'water', 'water'],
  ['tile:bed', 'אני צריך לנוח', 'אני צריכה לנוח', 'bed', 'bed'],
  ['tile:bath', 'אני צריך להתפנות', 'אני צריכה להתפנות', 'toilet', 'bath'],
  ['tile:chat', 'אני רוצה לדבר', 'אני רוצה לדבר', 'chat', 'chat'],
  ['tile:bell', 'אני צריך עזרה דחופה', 'אני צריכה עזרה דחופה', 'bell', 'bell'],
];

export function HomeScreen({ hidden, gender, renderButton }) {
  return (
    <section id="home" hidden={hidden}>
      <h1 id="homeGreeting">
        <span>{gender === 'f' ? 'ברוכה הבאה' : 'ברוך הבא'}</span>
        <span id="homeTitle">
          {gender === 'f' ? 'מה אני צריכה עכשיו?' : 'מה אני צריך עכשיו?'}
        </span>
      </h1>
      <div className="tiles" id="tiles">
        {tiles.map(([id, masculine, feminine, icon, className]) =>
          renderButton({
            id,
            label: gender === 'f' ? feminine : masculine,
            icon,
            className: `tile ${className}`,
          }),
        )}
      </div>
    </section>
  );
}

export function KeyboardScreen({
  hidden,
  message,
  language,
  renderButton,
  onEdit,
  onLanguage,
  onBack,
  onSpeak,
}) {
  const rows =
    language === 'he'
      ? ['/׳קראטוןםפ', 'שדגכעיחלךף', 'זסבהנמצתץ']
      : ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];

  return (
    <section id="keyboard" hidden={hidden}>
      <h2>מה אני רוצה לומר?</h2>
      <div id="message" className="message" role="textbox" aria-label="הודעה" aria-readonly="true" dir={language === 'he' ? 'rtl' : 'ltr'}>
        <span id="messageText">{message}</span>
        <span className="caret" aria-hidden="true" />
      </div>
      <div className="keys" id="keys">
        {rows.map((letters, rowIndex) => (
          <div className="key-row" dir="ltr" key={rowIndex}>
            {Array.from(letters).map((letter, index) =>
              renderButton({
                id: `key:${rowIndex}:${index}`,
                label: letter,
                fast: true,
                onActivate: () => onEdit((text) => text + letter),
              }),
            )}
          </div>
        ))}
        <div className="key-row utility" key="utility">
          {renderButton({
            id: 'key:language',
            label: language === 'he' ? 'English' : 'עברית',
            fast: true,
            onActivate: onLanguage,
          })}
          {renderButton({
            id: 'key:delete',
            label: 'מחיקה',
            icon: 'backspace',
            fast: true,
            onActivate: () => onEdit((text) => Array.from(text).slice(0, -1).join('')),
          })}
          {renderButton({
            id: 'key:space',
            label: 'רווח',
            className: 'space',
            fast: true,
            onActivate: () => onEdit((text) => text + ' '),
          })}
          {renderButton({
            id: 'key:period',
            label: '.',
            fast: true,
            onActivate: () => onEdit((text) => text + '.'),
          })}
          {renderButton({
            id: 'key:question',
            label: '?',
            fast: true,
            onActivate: () => onEdit((text) => text + '?'),
          })}
        </div>
      </div>
      <div className="actions" id="actions">
        {renderButton({
          id: 'keyboard:back',
          label: 'חזרה',
          onActivate: onBack,
        })}
        {renderButton({
          id: 'keyboard:clear',
          label: 'ניקוי הכל',
          onActivate: () => onEdit(() => ''),
        })}
        {renderButton({
          id: 'keyboard:speak',
          label: 'הקראה',
          icon: 'sound',
          className: 'primary',
          onActivate: onSpeak,
        })}
      </div>
    </section>
  );
}

export function HelpScreen({ hidden, renderButton, onConfirm, onCancel }) {
  return (
    <section id="help" hidden={hidden}>
      <h2>לשלוח בקשת עזרה למטפלים?</h2>
      <p className="notice">בקשת העזרה תישלח למטפלים אם ntfy הוגדר. שירותי חירום לא מוזעקים.</p>
      <div className="actions" id="helpActions">
        {renderButton({
          id: 'help:confirm',
          label: 'אישור בקשת עזרה',
          icon: 'bell',
          className: 'danger',
          onActivate: onConfirm,
        })}
        {renderButton({
          id: 'help:cancel',
          label: 'ביטול וחזרה',
          onActivate: onCancel,
        })}
      </div>
    </section>
  );
}

export function SettingsScreen({
  hidden,
  fullscreen,
  delay,
  keyboardDelay,
  gender,
  phone,
  inputMode,
  trackingStatus,
  backendConnected,
  cameraReady,
  calibrationBusy,
  indicatorEnabled,
  renderButton,
  onDelay,
  onKeyboardDelay,
  onGender,
  onContact,
  onInputMode,
  onIndicatorToggle,
  onToggleFullscreen,
  onCalibrate,
  onBack,
}) {
  const stepper = (id, value, onChange) => (
    <div className="stepper" id={id}>
      {renderButton({
        id: `${id}:increase`,
        label: '+',
        icon: 'up',
        onActivate: () => onChange(0.5),
      })}
      <output>{value.toFixed(1)} שניות</output>
      {renderButton({
        id: `${id}:decrease`,
        label: '−',
        icon: 'down',
        onActivate: () => onChange(-0.5),
      })}
    </div>
  );

  return (
    <section id="settings" hidden={hidden}>
      <h2>הגדרות</h2>
      <div className="settings-grid">
        <div className="setting" id="calibrationSetting">
          <h3>כיול מעקב מבט</h3>
          <p className="calibration-description">בחרו שיטה כדי להתחבר ולבדוק את המצלמה. המשתמש מביט בנקודות; אין צורך בלחיצה בזמן הכיול.</p>
          <div className="actions" id="calibrationActions">
            {[
              ['5p', '5 נקודות'],
              ['9p', '9 נקודות'],
              ['dense', 'רשת צפופה'],
              ['lissajous', 'מסלול רציף'],
            ].map(([method, label]) =>
              renderButton({
                id: `calibrate:${method}`,
                label,
                disabled: calibrationBusy,
                onActivate: () => onCalibrate(method),
              }),
            )}
          </div>
          {!backendConnected && <p className="notice">בחירת תהליך כיול תתחבר לשרת EyeTrax; ודאו שהוא פועל.</p>}
          {backendConnected && !cameraReady && <p className="notice">המצלמה תיבדק לפני תחילת הכיול.</p>}
        </div>
        <div className="setting">
          <h3>השהיית מבט - מערכת</h3>
          {stepper('stepper', delay, onDelay)}
        </div>
        <div className="setting">
          <h3>לשון פנייה</h3>
          <div className="actions" id="genderActions">
            {['m', 'f'].map((value, index) =>
              renderButton({
                id: `gender:${value}`,
                label: ['זכר', 'נקבה'][index],
                pressed: gender === value,
                onActivate: () => onGender(value),
              }),
            )}
          </div>
        </div>
        <div className="setting">
          <h3>השהיית מבט - מקלדת</h3>
          {stepper('keyboardStepper', keyboardDelay, onKeyboardDelay)}
        </div>
        <div className="setting">
          <h3>איש קשר לחירום</h3>
          <p id="savedNumber" dir="ltr">{phone || 'לא הוגדר מספר'}</p>
          <div className="actions" id="contactActions">
            {renderButton({
              id: 'settings:contact',
              label: 'הוספת איש קשר לחירום',
              onActivate: onContact,
            })}
          </div>
        </div>
        <div className="setting">
          <h3>אמצעי בחירה</h3>
          <p id="trackingStatus" role="status">{trackingStatus}</p>
          <div className="actions" id="inputModeActions">
            {renderButton({
              id: 'input:mouse',
              label: 'עכבר',
              pressed: inputMode === 'mouse',
              onActivate: () => onInputMode('mouse'),
            })}
            {renderButton({
              id: 'input:gaze',
              label: 'מבט',
              pressed: inputMode === 'gaze',
              onActivate: () => onInputMode('gaze'),
            })}
          </div>
          <div className="actions" id="gazeIndicatorActions">
            {renderButton({
              id: 'gaze-indicator-toggle',
              label: indicatorEnabled ? 'כיבוי הנקודה הירוקה' : 'הצגת הנקודה הירוקה',
              pressed: indicatorEnabled,
              onActivate: onIndicatorToggle,
            })}
          </div>
        </div>
      </div>
      <div className="actions" id="settingsBack">
        {renderButton({
          id: 'fullscreen',
          label: fullscreen ? 'יציאה ממסך מלא' : 'הפעלת מסך מלא',
          control: true,
          pressed: fullscreen,
          onActivate: onToggleFullscreen,
        })}
        {renderButton({ id: 'settings:back', label: 'חזרה', onActivate: onBack })}
      </div>
    </section>
  );
}

export function ContactScreen({
  hidden,
  phoneDraft,
  error,
  renderButton,
  onDigit,
  onDelete,
  onCancel,
}) {
  return (
    <section id="contact" hidden={hidden}>
      <h2>מספר טלפון לחירום</h2>
      <div className="message number" id="numberDisplay" dir="ltr" role="status">
        {phoneDraft || '—'}
      </div>
      <div className="number-keys" id="numberKeys">
        {'123456789'.split('').map((digit) =>
          renderButton({
            id: `phone:${digit}`,
            label: digit,
            fast: true,
            onActivate: () => onDigit(digit),
          }),
        )}
        {renderButton({
          id: 'phone:save',
          label: 'אישור',
          className: 'primary',
          fast: true,
        })}
        {renderButton({
          id: 'phone:zero',
          label: '0',
          fast: true,
          onActivate: () => onDigit('0'),
        })}
        {renderButton({
          id: 'phone:delete',
          label: 'מחיקה',
          icon: 'backspace',
          fast: true,
          onActivate: onDelete,
        })}
      </div>
      <div className="actions" id="contactBack">
        {renderButton({ id: 'contact:cancel', label: 'ביטול וחזרה', onActivate: onCancel })}
      </div>
      <p className="notice" id="numberError" role="status">{error}</p>
    </section>
  );
}
