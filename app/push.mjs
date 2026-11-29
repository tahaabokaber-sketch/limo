import crypto from 'node:crypto';
import { requireRole, bad } from './core.mjs';

// Web Push قياسي (RFC 8030 + 8291 + VAPID RFC 8292) بلا أي مكتبة أو خدمة مدفوعة.
// المفاتيح من متغيرات البيئة VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY؛ بدونها يتعطل الإرسال فقط.
const b64u = b => Buffer.from(b).toString('base64url');
const unb64u = s => Buffer.from(s, 'base64url');
const pub = () => process.env.VAPID_PUBLIC_KEY || '';
const enabled = () => !!(pub() && process.env.VAPID_PRIVATE_KEY);

export function generateVapid() {
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  return { publicKey: b64u(e.getPublicKey()), privateKey: b64u(e.getPrivateKey()) };
}
function vapidAuth(endpoint) {
  const p = unb64u(pub());
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(p.subarray(1, 33)), y: b64u(p.subarray(33, 65)), d: process.env.VAPID_PRIVATE_KEY } });
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const body = b64u(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: process.env.VAPID_SUBJECT || 'mailto:admin@mead.invalid' }));
  const sig = crypto.sign('sha256', Buffer.from(head + '.' + body), { key, dsaEncoding: 'ieee-p1363' });
  return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + pub();
}
export function encrypt(payload, p256dh, auth) {
  const ua = unb64u(p256dh), salt = crypto.randomBytes(16);
  const e = crypto.createECDH('prime256v1'); e.generateKeys();
  const asPub = e.getPublicKey(), secret = e.computeSecret(ua);
  const prk = Buffer.from(crypto.hkdfSync('sha256', secret, unb64u(auth), Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', prk, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', prk, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ct = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, ct]);
}
async function sendOne(db, sub, payload) {
  try {
    const r = await fetch(sub.endpoint, { method: 'POST', headers: { authorization: vapidAuth(sub.endpoint), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream', ttl: '86400', urgency: 'high' }, body: encrypt(payload, sub.p256dh, sub.auth), signal: AbortSignal.timeout(8000) });
    if (r.status === 404 || r.status === 410) db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(sub.endpoint);
    if (r.status >= 300) console.warn('push send failed status=' + r.status + ' host=' + new URL(sub.endpoint).host);
    return r.status;
  } catch (e) { console.warn('push send error host=' + new URL(sub.endpoint).host + ' ' + (e?.name || 'error')); return 0; }
}
// وجهة الضغط على إشعار الجهاز: صفحة الدور المناسبة داخل التطبيق (بلا بيانات شخصية في الرابط)
const TAG_URL = { tc: '#admin/live', nb: '#passenger/home', ts: '#admin/live', nd: '#admin/drivers', wd: '#admin/accounts', end: '#admin/live', bk: '#admin/payments', wr: '#driver/wallet', dbk: '#driver/home', ds: '#driver/account', go: '#passenger/tickets', arr: '#passenger/tickets', rv: '#passenger/tickets', cmp: '#admin/disputes', rate: '#passenger/tickets', chp: '#passenger/tickets', chd: '#driver/home', rt: '#admin/disputes', cr: '#passenger/support' };
export const pushUrl = tag => '/' + (TAG_URL[String(tag || '').split('-')[0]] || '');
// إرسال غير متزامن: لا يؤخر الرد ولا يفشل العملية الأصلية
export function notify(db, userIds, title, body, tag = '') {
  if (!enabled()) return;
  try {
    const ids = [...new Set((userIds || []).filter(Boolean))];
    if (!ids.length) return;
    // لا نرسل إلا لمن عنده جلسة صالحة؛ الاشتراكات اليتيمة تُحذف
    db.prepare("DELETE FROM push_subs WHERE user_id NOT IN (SELECT user_id FROM sessions WHERE expires_at>?)").run(new Date().toISOString());
    const subs = db.prepare('SELECT * FROM push_subs WHERE user_id IN (' + ids.map(() => '?').join(',') + ')').all(...ids);
    // نص عام على شاشة القفل: التفاصيل داخل التطبيق بعد تسجيل الدخول
    const generic = tag === 'test';
    const payload = JSON.stringify({ title: generic ? title : 'Limo', body: generic ? body : 'لديك تحديث جديد، افتح التطبيق لعرض التفاصيل', tag: tag || undefined, url: pushUrl(tag) });
    for (const s of subs) sendOne(db, s, payload);
  } catch {}
}
export const adminIds = db => db.prepare("SELECT id FROM users WHERE role='admin'").all().map(r => r.id);
export const tripPassengers = (db, tripId) => db.prepare("SELECT DISTINCT passenger_id FROM bookings WHERE trip_id=? AND status='approved'").all(tripId).map(r => r.passenger_id);

export function pushRoutes(app) {
  app.get('/push/key', () => { if (!enabled()) bad('إشعارات الخلفية غير مفعلة على الخادم'); return { key: pub() }; });
  app.post('/push/subscribe', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    const s = b.subscription || {};
    if (typeof s.endpoint !== 'string' || !/^https:\/\//.test(s.endpoint) || s.endpoint.length > 1000 || !s.keys?.p256dh || !s.keys?.auth) bad('اشتراك الإشعارات غير صالح');
    db.prepare('INSERT INTO push_subs(endpoint,user_id,p256dh,auth) VALUES(?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth').run(s.endpoint, u.id, s.keys.p256dh, s.keys.auth);
    return { ok: true };
  });
  app.post('/push/unsubscribe', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    db.prepare('DELETE FROM push_subs WHERE endpoint=? AND user_id=?').run(String(b.endpoint || ''), u.id);
    return { ok: true };
  });
  // يستدعيه المتصفح عند تسجيل الخروج أو انتهاء الجلسة؛ العنوان نفسه سرّي ولا يعرفه إلا الجهاز
  app.post('/push/forget', (db, req, b) => {
    db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(String(b.endpoint || ''));
    return { ok: true };
  });
}
