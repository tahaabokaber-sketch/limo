// استرجاع كلمة السر بكود: منطق آمن مستقل عن قناة الإرسال.
// قناة الإرسال (رسالة نصية/واتساب) غير مربوطة افتراضياً: دون قناة منفذة لا يُصدر أي كود ولا يُعاد أي نجاح مصطنع.
import crypto from 'node:crypto';
export const CODE_TTL_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 5;
export const RESEND_MS = 60_000;
export const SENDS_PER_HOUR = 5;
const channel = { send: null };
// عند اختيار مزوّد معتمد يُربط هنا فقط: send({ to, userId, code }) => Promise
export function configureSender(fn) { channel.send = typeof fn === 'function' ? fn : null; }
export const senderEnabled = () => channel.send !== null;
export const deliver = payload => channel.send(payload);
export const makeCode = () => String(crypto.randomInt(1_000_000)).padStart(6, '0');
export const codeHash = (salt, userId, code) => crypto.createHmac('sha256', salt).update(userId + ':' + String(code)).digest('hex');
export function sameHash(a, b) {
  const x = Buffer.from(String(a), 'hex'), y = Buffer.from(String(b), 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
