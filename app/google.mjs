import crypto from 'node:crypto';
import { id, bad, deny, hash, ApiError, publicUser, requireRole, phoneOk, nameOk } from './core.mjs';
import { notify, adminIds } from './push.mjs';
import { tx } from './db.mjs';
import { newSession, driverVerification } from './routes-auth.mjs';

// الدخول بحساب Google (تسجيل الدخول فقط، لا وصول للبريد). الرمز JWT يُتحقق منه محلياً بمفاتيح Google العامة:
// التوقيع RS256، المُصدِر، الجمهور = معرّف العميل، الصلاحية، وتأكيد البريد. المعرّف يُقرأ من MEAD_GOOGLE_CLIENT_ID أو إعداد googleClientId.
let jwks = { keys: [], at: 0 };
let loading = null;
export function refreshJwks(force = false) {
  if (!force && jwks.keys.length && Date.now() - jwks.at < 3600e3) return Promise.resolve();
  if (loading) return loading;
  loading = fetch('https://www.googleapis.com/oauth2/v3/certs', { signal: AbortSignal.timeout(8000) })
    .then(r => r.json()).then(j => { if (Array.isArray(j.keys) && j.keys.length) jwks = { keys: j.keys, at: Date.now() }; })
    .catch(() => {}).finally(() => { loading = null; });
  return loading;
}
export const clientId = db => (process.env.MEAD_GOOGLE_CLIENT_ID || db.prepare("SELECT value FROM settings WHERE key='googleClientId'").get()?.value || '').trim();
const b64 = s => Buffer.from(s, 'base64url');

export function verifyGoogleToken(db, token) {
  const cid = clientId(db);
  if (!cid) throw new ApiError(503, 'الدخول بحساب Google غير مفعّل بعد');
  if (typeof token !== 'string' || token.length > 4096 || token.split('.').length !== 3) bad('رمز Google غير صالح');
  const [h, p, s] = token.split('.');
  let head, pay;
  try { head = JSON.parse(b64(h).toString()); pay = JSON.parse(b64(p).toString()); } catch { bad('رمز Google غير صالح'); }
  if (head.alg !== 'RS256') bad('رمز Google غير صالح');
  const jwk = jwks.keys.find(k => k.kid === head.kid);
  if (!jwk) { refreshJwks(true); throw new ApiError(503, 'تعذر التحقق من Google الآن؛ حاول بعد لحظات'); }
  const ok = crypto.verify('RSA-SHA256', Buffer.from(h + '.' + p), crypto.createPublicKey({ key: jwk, format: 'jwk' }), b64(s));
  if (!ok) throw new ApiError(401, 'رمز Google غير صالح');
  const now = Date.now() / 1000;
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(pay.iss) || pay.aud !== cid || !(pay.exp > now) || pay.iat > now + 300)
    throw new ApiError(401, 'رمز Google غير صالح أو منتهي');
  if (pay.email_verified !== true || !pay.sub || !pay.email) throw new ApiError(401, 'بريد Google غير مؤكد');
  return { sub: String(pay.sub), email: String(pay.email).toLowerCase(), name: String(pay.name || pay.email.split('@')[0]).slice(0, 60) };
}

export function googleRoutes(app) {
  app.get('/auth/google/config', db => { refreshJwks(); const c = clientId(db); return { enabled: !!c, clientId: c || null }; });

  // دخول بحساب Google مربوط، أو تسجيل جديد. التسجيل الجديد يتطلب اختيار الدور (عميل/سائق) ورقم موبايل مصري حقيقي؛
  // بدونهما لا يُنشأ أي حساب ويرد الخادم بطلب استكمال البيانات. الدور admin لا يُنشأ ولا يدخل بـ Google أبداً.
  // الحسابات القائمة بنفس البريد أو الرقم لا تُربط تلقائياً: يجب الدخول بكلمة السر ثم الربط من «حسابي» (جلسة صالحة تثبت الملكية).
  app.post('/auth/google', (db, req, b) => {
    const g = verifyGoogleToken(db, b.credential);
    return tx(db, () => {
      const link = db.prepare('SELECT user_id FROM google_identities WHERE sub=?').get(g.sub);
      if (link) {
        const u = db.prepare('SELECT * FROM users WHERE id=?').get(link.user_id);
        if (!u || u.status === 'blocked') deny('الحساب محظور');
        if (!['passenger', 'driver'].includes(u.role)) deny('الدخول بـ Google للعملاء والسائقين فقط');
        return { user: publicUser(u), token: newSession(db, u.id) };
      }
      if (db.prepare("SELECT 1 FROM users WHERE email=? AND email!=''").get(g.email))
        throw new ApiError(409, 'يوجد حساب بهذا البريد. سجّل الدخول بكلمة السر أولاً ثم اربط Google من «حسابي».');
      if (b.role === undefined && b.phone === undefined) return { needsProfile: true, name: g.name, email: g.email };
      if (!['passenger', 'driver'].includes(b.role)) bad('اختر نوع الحساب: عميل أو سائق');
      if (!phoneOk(b.phone)) bad('اكتب رقم موبايل مصري صحيح من ١١ رقماً');
      if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(b.phone))
        throw new ApiError(409, 'هذا الرقم مسجل بحساب آخر. سجّل الدخول بكلمة السر ثم اربط Google من «حسابي».');
      const nm = typeof b.name === 'string' && nameOk(b.name) ? b.name.trim().slice(0, 60) : (g.name.length >= 2 ? g.name : 'عميل مِيعاد');
      const driver = b.role === 'driver';
      const dv = driver ? driverVerification(b) : null; // السائق يرسل بيانات التوثيق كاملة مع التسجيل
      const uid = id(driver ? 'D' : 'P');
      const u = { id: uid, role: b.role, name: nm, phone: b.phone, email: g.email, password_hash: hash(crypto.randomBytes(24).toString('hex')), method: 'فودافون كاش', status: driver ? 'pending' : 'active' };
      if (driver) {
        db.prepare("INSERT INTO users(id,role,name,phone,email,password_hash,method,status,car,plate,verification_json) VALUES(@id,@role,@name,@phone,@email,@password_hash,@method,@status,@car,@plate,@v)").run({ ...u, car: dv.car, plate: dv.plate, v: JSON.stringify({ documents: dv.docRows.map(r => r[0]), photo: true }) });
        db.prepare('INSERT INTO user_photos(user_id,mime,data,byte_size) VALUES(?,?,?,?)').run(uid, dv.photoRow.mime, dv.photoRow.buf, dv.photoRow.buf.length);
        for (const [kind, d] of dv.docRows) db.prepare('INSERT INTO driver_documents(user_id,kind,mime,data,byte_size) VALUES(?,?,?,?,?)').run(uid, kind, d.mime, d.buf, d.buf.length);
        notify(db, adminIds(db), 'سائق جديد', 'طلب انضمام سائق جديد: ' + u.name, 'nd-' + uid);
      } else db.prepare('INSERT INTO users(id,role,name,phone,email,password_hash,method,status) VALUES(@id,@role,@name,@phone,@email,@password_hash,@method,@status)').run(u);
      db.prepare('INSERT INTO google_identities(sub,user_id,email) VALUES(?,?,?)').run(g.sub, uid, g.email);
      return { user: publicUser(u), token: newSession(db, uid), created: true };
    });
  });

  // ربط Google بحساب عميل مسجّل دخوله بالفعل (جلسة صالحة تثبت الملكية).
  app.post('/me/google', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver']);
    const g = verifyGoogleToken(db, b.credential);
    return tx(db, () => {
      const ex = db.prepare('SELECT user_id FROM google_identities WHERE sub=?').get(g.sub);
      if (ex && ex.user_id !== u.id) bad('حساب Google هذا مرتبط بحساب آخر');
      if (db.prepare('SELECT 1 FROM google_identities WHERE user_id=?').get(u.id) && !ex) bad('حسابك مرتبط بحساب Google آخر بالفعل');
      const other = db.prepare("SELECT id FROM users WHERE email=? AND email!='' AND id!=?").get(g.email, u.id);
      if (other) bad('هذا البريد مستخدم في حساب آخر');
      if (!ex) db.prepare('INSERT INTO google_identities(sub,user_id,email) VALUES(?,?,?)').run(g.sub, u.id, g.email);
      if (!u.email) db.prepare('UPDATE users SET email=? WHERE id=?').run(g.email, u.id);
      return { ok: true, email: g.email };
    });
  });
  // فك ربط Google بقرار صريح من صاحب الحساب المسجّل دخوله: يضع كلمة سر جديدة حتى لا يُقفل الحساب، ويحذف ربط Google فقط،
  // ويفرغ البريد إن كان هو بريد Google نفسه (ليتحرر لحساب آخر). لا يُحذف حساب ولا حجوزات ولا يتغير الدور أو الحالة.
  app.post('/me/google/unlink', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver']);
    if (!b.password || String(b.password).length < 6) bad('اختر كلمة مرور من ٦ أحرف على الأقل قبل فك الربط');
    if (String(u.phone || '').startsWith('g-')) bad('أضف رقم موبايلك الحقيقي أولاً ليبقى حسابك قابلاً للدخول');
    return tx(db, () => {
      const row = db.prepare('SELECT sub,email FROM google_identities WHERE user_id=?').get(u.id);
      if (!row) bad('حسابك غير مربوط بـ Google');
      db.prepare('DELETE FROM google_identities WHERE user_id=?').run(u.id);
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash(String(b.password)), u.id);
      if (u.email && u.email.toLowerCase() === row.email.toLowerCase()) db.prepare("UPDATE users SET email='' WHERE id=?").run(u.id);
      return { ok: true };
    });
  });
  app.get('/me/google', (db, req) => {
    const u = requireRole(db, req, ['passenger', 'driver']);
    const r = db.prepare('SELECT email FROM google_identities WHERE user_id=?').get(u.id);
    return { linked: !!r, email: r?.email || null };
  });
}
