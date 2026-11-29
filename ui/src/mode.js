export const apiMode = true;
// قيم إعدادات فارغة أو افتراضية قديمة (example.invalid / تجريبي / demo) تُعرض "لم يُضبط بعد" ولا تُعرض خاماً ولا تُنسخ.
export const UNSET = 'لم يُضبط بعد';
export const isUnset = v => !String(v || '').trim() || /example\.invalid|تجريبي|demo|لم يُضبط/i.test(String(v));
export const shownVal = v => (isUnset(v) ? UNSET : String(v));
