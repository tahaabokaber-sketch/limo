import crypto from 'node:crypto';
import { getSetting } from './db.mjs';

export const id = p => p + crypto.randomBytes(5).toString('hex').slice(0, 7);
export const phoneOk = x => /^01\d{9}$/.test(x || '');
export const nameOk = x => (x || '').trim().split(/\s+/).length >= 2;
export const emailOk = x => !x || /^.+@.+\..+$/.test(x);
export const hash = pw => { const s = crypto.randomBytes(8).toString('hex'); return s + ':' + crypto.scryptSync(pw, s, 32).toString('hex'); };
// نسخ غير متزامنة (خيط منفصل للـ scrypt): الحساب نفسه وكلفته ثابتان لكن الخادم يكمل خدمة باقي الطلبات أثناءه
const scryptAsync = (pw, salt) => new Promise((res, rej) => crypto.scrypt(pw, salt, 32, (e, k) => e ? rej(e) : res(k)));
export const hashAsync = async pw => { const s = crypto.randomBytes(8).toString('hex'); return s + ':' + (await scryptAsync(pw, s)).toString('hex'); };
export const checkPwAsync = async (pw, h) => { const [s, d] = (h || '').split(':'); return !!s && crypto.timingSafeEqual(await scryptAsync(pw, s), Buffer.from(d, 'hex')); };
// ما حُسب مسبقاً بالخيط الآخر في الخادم (req.pre) يُستعمل فقط إذا طابق الإدخال نفسه، وإلا يُحسب بالطريقة المتزامنة كما كان
export const pwHash = (req, pw) => (req?.pre?.hash && req.pre.hash.pw === pw) ? req.pre.hash.h : hash(pw);
export const pwCheck = (req, pw, h) => (req?.pre?.check && req.pre.check.hash === h && req.pre.check.pw === pw) ? req.pre.check.ok : checkPw(pw, h);
export const checkPw = (pw, h) => { const [s, d] = (h || '').split(':'); return s && crypto.timingSafeEqual(crypto.scryptSync(pw, s, 32), Buffer.from(d, 'hex')); };

export class ApiError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
// استجابة ثنائية خام (إيصالات): تُرسل كما هي بنوعها، وليست JSON ولا تُخزَّن في سجل عدم التكرار
export class Raw { constructor(buf, contentType, headers = {}) { this.buf = buf; this.contentType = contentType; this.headers = headers; } }
export const bad = msg => { throw new ApiError(400, msg); };
export const deny = msg => { throw new ApiError(403, msg); };

export function tripPast(t, now) {
  const today = now.slice(0, 10), hm = now.slice(11, 16);
  return t.date < today || (t.date === today && t.time <= hm);
}

// «الآن» بتوقيت القاهرة بصيغة ISO محلية (yyyy-mm-ddThh:mm) — مواعيد الرحلات محلية
export function cairoNow() {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
  const o = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${o.year}-${o.month}-${o.day}T${o.hour}:${o.minute}`;
}

// خطوط السير: المصدر routesV2 (مصفوفة {from,to,stops[],active}) مع رجوع للمفاتيح القديمة
export function allRoutes(db) {
  const v = getSetting(db, 'routesV2');
  if (v) { try { const a = JSON.parse(v); if (Array.isArray(a) && a.length) return a; } catch {} }
  const routes = JSON.parse(getSetting(db, 'routes') || '[]');
  const stops = JSON.parse(getSetting(db, 'routeStops') || '{}');
  return routes.map(([from, to]) => ({ from, to, stops: stops[from + '|' + to] || [from, to], active: true }));
}
export const activeRoutes = db => allRoutes(db).filter(r => r.active);

// تحقق وحفظ خطوط السير: يكتب routesV2 ويزامن المفاتيح القديمة routes/routeStops
export function saveRoutes(db, input) {
  if (!Array.isArray(input) || !input.length || input.length > 20) bad('قائمة الخطوط غير صحيحة');
  const seen = new Set();
  const out = input.map(r => {
    const from = String(r?.from || '').trim(), to = String(r?.to || '').trim();
    if (!from || !to || from === to || from.length > 60 || to.length > 60) bad('راجع نقطتي الانطلاق والوصول لكل خط');
    const stops = (Array.isArray(r?.stops) ? r.stops : []).map(x => String(x).trim()).filter(Boolean);
    if (stops.length < 2 || stops.length > 12) bad('كل خط يحتاج محطتين على الأقل (الانطلاق والوصول)');
    const k = from + '|' + to;
    if (seen.has(k)) bad('خط مكرر: ' + from + ' ← ' + to);
    seen.add(k);
    return { from, to, stops, active: !!r.active, fareSet: !!r.fareSet };
  });
  if (!out.some(r => r.active)) bad('يجب أن يبقى خط واحد نشط على الأقل');
  for (const r of out) {
    if (!r.active) continue;
    const hasFare = r.fareSet || !!String(getSetting(db, 'routeFare:' + r.from + '|' + r.to) || '').trim();
    if (!hasFare) bad('حدد سعر المقعد للخط ' + r.from + ' ← ' + r.to + ' واحفظه قبل التفعيل');
  }
  const up = db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
  up.run('routesV2', JSON.stringify(out));
  const act = out.filter(r => r.active);
  up.run('routes', JSON.stringify(act.map(r => [r.from, r.to])));
  up.run('routeStops', JSON.stringify(Object.fromEntries(out.map(r => [r.from + '|' + r.to, r.stops]))));
  return out;
}
export const occupied = (db, tripId) =>
  db.prepare("SELECT COALESCE(SUM(seats),0) n FROM bookings WHERE trip_id=? AND status NOT IN ('rejected','cancelled')").get(tripId).n;

export function availableBalance(db, driverId) {
  const unpaid = db.prepare('SELECT COALESCE(SUM(driver_amount),0) n FROM ledger WHERE driver_id=? AND paid=0').get(driverId).n;
  const holds = db.prepare("SELECT COALESCE(SUM(amount),0) n FROM withdrawals WHERE driver_id=? AND status='pending'").get(driverId).n;
  return unpaid - holds;
}

export function routeStops(db, from, to, time, end) {
  const r = allRoutes(db).find(x => x.from === from && x.to === to);
  const stops = r ? r.stops : (JSON.parse(getSetting(db, 'routeStops') || '{}')[from + '|' + to] || []);
  const toMin = x => { const [a, b] = x.split(':').map(Number); return a * 60 + b; };
  const toHM = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  return stops.map((name, i) => ({ name, time: i === 0 ? time : i === stops.length - 1 ? end : toHM(toMin(time) + (i === 1 ? 10 : 10 + 5 * (i - 1))) }));
}

export function publicUser(u) {
  if (!u) return null;
  const { password_hash, verification_json, ...rest } = u;
  return rest;
}

// صلاحيات: كل نقطة نهاية تتحقق من الدور والملكية، لا ثقة في المتصفح
export function auth(db, req) {
  const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!t) return null;
  return db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires_at>?')
    .get(t, new Date().toISOString()) || null;
}
export function requireRole(db, req, roles, opts = {}) {
  const u = auth(db, req);
  if (!u) throw new ApiError(401, 'يلزم تسجيل الدخول');
  // كلمة سر مؤقتة أصدرتها الإدارة: لا شيء غير تغييرها قبل ذلك، وتنتهي بعد مدة
  {
    const tc = db.prepare('SELECT expires_at FROM temp_cred WHERE user_id=?').get(u.id);
    if (tc && tc.expires_at <= new Date().toISOString()) { db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id); throw new ApiError(401, 'انتهت صلاحية كلمة السر المؤقتة؛ تواصل مع الإدارة'); }
    if (tc && !opts.allowTemp) { const e = new ApiError(403, 'غيّر كلمة السر المؤقتة أولاً'); e.mustChange = true; throw e; }
  }
  if (!roles.includes(u.role)) deny('هذه العملية غير متاحة لهذا الحساب');
  if (u.status === 'blocked') deny('الحساب محظور');
  return u;
}

// تحقق موحد من صورة data-URL (إيصالات وصور حسابات): jpeg/png/webp، ≤ ٢MB ثنائية
export const IMG_MAX = 15 * 1024 * 1024; // صور التوثيق: ١٥ ميجابايت للصورة الواحدة
export function parseImageDataUrl(x, max = 2 * 1024 * 1024) {
  if (typeof x !== 'string') return null;
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(x);
  if (!m) return null;
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > max) return null;
  return { mime: 'image/' + m[1], buf };
}

// عدّاد تغيير البيانات: يزيد مع كل عملية كتابة ناجحة، تستعمله الواجهة لتعرف متى تعيد تحميل بياناتها دون استعلام ثقيل كل ٥ ثوانٍ
export const dataVersion = { n: Date.now() }; // يبدأ من الوقت الحالي: بعد أي إعادة تشغيل يكون الرقم أكبر من كل ما رآه المتصفح قبلها
