// Hebrew description of the connection state, shared by the popup and the on-page gaze bar.
globalThis.eyecanDescribe = (s) => {
  if (!s || !s.enabled) return { text: 'כבוי', tone: 'off' };
  switch (s.connection) {
    case 'connecting':
      return { text: 'מתחבר לשרת EyeCan…', tone: 'wait' };
    case 'closed':
      return { text: 'שרת EyeCan לא פועל. הפעילו את start-eyecan.bat', tone: 'error' };
    case 'replaced':
      return { text: 'אפליקציית EyeCan פתוחה בחלון אחר', tone: 'error' };
    case 'open':
      break;
    default:
      return { text: 'כבוי', tone: 'off' };
  }
  if (s.calibrated === false) return { text: 'נדרש כיול: כיילו פעם אחת באפליקציית EyeCan', tone: 'error' };
  if (s.tracking) return { text: 'מעקב עיניים פעיל', tone: 'ok' };
  if (s.status === 'error') return { text: s.message || 'שגיאה בשרת EyeCan', tone: 'error' };
  if (['ready', 'initializing', 'camera_opening'].includes(s.status)) return { text: 'פותח מצלמה…', tone: 'wait' };
  return { text: 'מחפש את העיניים…', tone: 'wait' };
};
