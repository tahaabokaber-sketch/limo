import crypto from 'node:crypto';
import { senderEnabled, deliver, makeCode, codeHash, sameHash, CODE_TTL_MS, MAX_ATTEMPTS, RESEND_MS, SENDS_PER_HOUR } from './recovery.mjs';
import { id, phoneOk, nameOk, emailOk, hash, checkPw, pwHash, pwCheck, IMG_MAX, bad, deny, ApiError, publicUser, requireRole, parseImageDataUrl, Raw } from './core.mjs';
import { tx } from './db.mjs';
import { notify, adminIds, tripPassengers } from './push.mjs';
import { newPasswordProblem } from './pwpolicy.mjs';

// المصادقة: تسجيل عميل، طلب انضمام سائق، دخول، استرجاع، إدارة الحساب
export const DOC_KINDS = { identity: 'صورة وش البطاقة', identity_back: 'صورة ضهر البطاقة', license: 'رخصة القيادة', vehicle: 'صورة السيارة' };
// بيانات توثيق السائق كاملة عند التسجيل (حساب جديد أو Google): السيارة واللوحة والصورة الشخصية ووجه وظهر البطاقة والرخصة وصورة السيارة، ١٥ ميجابايت للصورة
export function driverVerification(b) {
  const car = String(b.car ?? '').trim(), plate = String(b.plate ?? '').trim();
  if (car.length < 2 || car.length > 60) bad('اكتب نوع السيارة ولونها');
  if (plate.length < 2 || plate.length > 30) bad('اكتب رقم لوحة السيارة');
  const photoRow = parseImageDataUrl(b.photo, IMG_MAX);
  if (!photoRow) bad(b.photo == null ? 'الصورة الشخصية مطلوبة' : 'الصورة الشخصية: اختر صورة JPEG أو PNG أو WebP بحجم أقل من ١٥ ميجابايت');
  if (b.documents != null && (typeof b.documents !== 'object' || Array.isArray(b.documents))) bad('صيغة المستندات غير صحيحة');
  for (const k of Object.keys(b.documents || {})) if (!(k in DOC_KINDS)) bad('نوع المستند غير صحيح');
  const docRows = [];
  for (const [kind, label] of Object.entries(DOC_KINDS)) {
    const v = b.documents?.[kind];
    if (v == null) bad(label + ' مطلوبة');
    const d = parseImageDataUrl(v, IMG_MAX);
    if (!d) bad(label + ': اختر صورة JPEG أو PNG أو WebP بحجم أقل من ١٥ ميجابايت');
    docRows.push([kind, d]);
  }
  return { car, plate, photoRow, docRows };
}

export function authRoutes(app) {
  app.post('/auth/register', (db, req, b) => {
    if (b.role !== 'passenger') bad('التسجيل الذاتي للعملاء فقط');
    if (!nameOk(b.name)) bad('اكتب الاسم ثنائياً على الأقل');
    if (!phoneOk(b.phone)) bad('اكتب رقم موبايل مصري صحيح');
    if (!emailOk(b.email)) bad('صيغة البريد الإلكتروني غير صحيحة');
    { const pp = newPasswordProblem(b.password, { phone: b.phone }); if (pp) bad(pp); }
    return tx(db, () => {
      if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(b.phone)) bad('يوجد حساب بهذه البيانات؛ سجّل الدخول');
      if (b.email && db.prepare('SELECT 1 FROM users WHERE email=? AND email!=\'\'').get(b.email)) bad('يوجد حساب بهذه البيانات؛ سجّل الدخول');
      const u = { id: id('P'), role: 'passenger', name: b.name.trim(), phone: b.phone, email: b.email || '', password_hash: pwHash(req, b.password), method: b.method || 'فودافون كاش', status: 'active' };
      db.prepare('INSERT INTO users(id,role,name,phone,email,password_hash,method,status) VALUES(@id,@role,@name,@phone,@email,@password_hash,@method,@status)').run(u);
      return { user: publicUser(u), token: newSession(db, u.id) };
    });
  });

  app.post('/auth/driver/apply', (db, req, b) => {
    { const pp = newPasswordProblem(b.password, { phone: b.phone }); if (pp) bad(pp); }
    if (!nameOk(b.name)) bad('اكتب الاسم ثنائياً على الأقل');
    if (!phoneOk(b.phone)) bad('اكتب رقم موبايل مصري صحيح');
    return tx(db, () => {
      if (db.prepare('SELECT 1 FROM users WHERE phone=?').get(b.phone)) bad('هذا الرقم مسجل بالفعل');
      const { car, plate, photoRow, docRows } = driverVerification(b);
      const u = { id: id('D'), role: 'driver', name: b.name.trim(), phone: b.phone, email: '', password_hash: pwHash(req, b.password), method: 'فودافون كاش', status: 'pending', car, plate, verification_json: JSON.stringify({ documents: docRows.map(r => r[0]), photo: true }) };
      db.prepare('INSERT INTO users(id,role,name,phone,email,password_hash,method,status,car,plate,verification_json) VALUES(@id,@role,@name,@phone,@email,@password_hash,@method,@status,@car,@plate,@verification_json)').run(u);
      if (photoRow) db.prepare('INSERT INTO user_photos(user_id,mime,data,byte_size) VALUES(?,?,?,?)').run(u.id, photoRow.mime, photoRow.buf, photoRow.buf.length);
      for (const [kind, d] of docRows)
        db.prepare('INSERT INTO driver_documents(user_id,kind,mime,data,byte_size) VALUES(?,?,?,?,?)').run(u.id, kind, d.mime, d.buf, d.buf.length);
      notify(db, adminIds(db), 'سائق جديد', 'طلب انضمام سائق جديد: ' + u.name, 'nd-' + u.id);
      return { user: publicUser(u) };
    });
  });

  app.post('/auth/login', (db, req, b) => {
    const idf = (b.identifier || '').trim();
    const u = db.prepare('SELECT * FROM users WHERE phone=? OR (email=? AND email!=\'\')').get(idf, idf);
    if (!u || !pwCheck(req, b.password || '', u.password_hash)) throw new ApiError(401, 'بيانات الدخول غير صحيحة');
    if (u.status === 'blocked') deny('الحساب محظور');
    const tc = db.prepare('SELECT expires_at FROM temp_cred WHERE user_id=?').get(u.id);
    if (tc && tc.expires_at <= new Date().toISOString()) throw new ApiError(401, 'انتهت صلاحية كلمة السر المؤقتة؛ تواصل مع الإدارة لإصدار غيرها');
    return { user: publicUser(u), token: newSession(db, u.id), ...(tc ? { mustChange: true } : {}) };
  });

  app.post('/auth/logout', (db, req) => {
    const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (t) {
      const row = db.prepare('SELECT user_id FROM sessions WHERE token=?').get(t);
      db.prepare('DELETE FROM sessions WHERE token=?').run(t);
      // آخر جلسة للمستخدم انتهت: لا إشعارات بعدها
      if (row && !db.prepare('SELECT 1 FROM sessions WHERE user_id=? AND expires_at>?').get(row.user_id, new Date().toISOString())) db.prepare('DELETE FROM push_subs WHERE user_id=?').run(row.user_id);
    }
    return { ok: true };
  });

  // استرجاع كلمة المرور بكود يصل إلى رقم الموبايل المسجّل فقط (لا بريد غير موثّق).
  // الرد واحد سواء وُجد الحساب أم لا. الكود ست خانات، يُخزَّن مُجزَّأً، ينتهي بعد 10 دقائق، و5 محاولات فقط.
  // دون قناة إرسال منفذة: 503 صريح ولا يُصدر كود. وضع الاختبار MEAD_DEMO=1 وحده يعيد dev_code محلياً (يرفض الخادم تشغيله في الإنتاج).
  const RECOVER_OFF = 'استرجاع كلمة السر بالكود غير مفعّل بعد؛ تواصل مع الإدارة لإصدار كلمة سر مؤقتة';
  const RECOVER_BAD = 'الكود غير صحيح أو انتهت صلاحيته';
  app.get('/auth/recover/status', () => ({ enabled: senderEnabled() }));
  app.post('/auth/recover', (db, req, b) => {
    if (!senderEnabled() && process.env.MEAD_DEMO !== '1') throw new ApiError(503, RECOVER_OFF);
    const phone = String(b.identifier || '').trim();
    const reply = { sent: true };
    const u = phoneOk(phone) ? db.prepare("SELECT * FROM users WHERE phone=? AND status!='blocked'").get(phone) : null;
    if (!u) { codeHash('x', 'x', makeCode()); return reply; }
    const now = Date.now();
    const row = db.prepare('SELECT * FROM recovery_codes WHERE user_id=?').get(u.id);
    let sends = 1, windowStart = new Date(now).toISOString();
    if (row) {
      if (row.last_sent_at && now - Date.parse(row.last_sent_at) < RESEND_MS) return reply;
      if (row.window_start && now - Date.parse(row.window_start) < 3600_000) {
        if ((row.sends || 0) >= SENDS_PER_HOUR) return reply;
        sends = (row.sends || 0) + 1; windowStart = row.window_start;
      }
    }
    const code = makeCode(), salt = crypto.randomBytes(16).toString('hex');
    db.prepare("INSERT INTO recovery_codes(user_id,code,created_at,code_hash,salt,attempts,sends,window_start,last_sent_at) VALUES(?,?,?,?,?,0,?,?,?) ON CONFLICT(user_id) DO UPDATE SET code='',created_at=excluded.created_at,code_hash=excluded.code_hash,salt=excluded.salt,attempts=0,sends=excluded.sends,window_start=excluded.window_start,last_sent_at=excluded.last_sent_at")
      .run(u.id, '', new Date(now).toISOString(), codeHash(salt, u.id, code), salt, sends, windowStart, new Date(now).toISOString());
    // الإرسال بعد تثبيت الحفظ فقط؛ فشل الإرسال لا يكشف حساباً ولا يُسجَّل معه الكود
    if (senderEnabled()) (req.afterCommit ||= []).push(() => deliver({ to: u.phone, userId: u.id, code }));
    return process.env.MEAD_DEMO === '1' ? { sent: true, dev_code: code } : reply;
  });

  app.post('/auth/reset', (db, req, b) => {
    const phone = String(b.identifier || '').trim();
    const u = phoneOk(phone) ? db.prepare("SELECT * FROM users WHERE phone=? AND status!='blocked'").get(phone) : null;
    const r = u && db.prepare('SELECT * FROM recovery_codes WHERE user_id=?').get(u.id);
    { const pp = newPasswordProblem(b.password, { phone: b.identifier }); if (pp) bad(pp); }
    if (!u || !r || !r.code_hash) { sameHash('00', '00'); bad(RECOVER_BAD); }
    if (Date.now() - Date.parse(r.created_at) > CODE_TTL_MS || (r.attempts || 0) >= MAX_ATTEMPTS) {
      db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(u.id); bad(RECOVER_BAD);
    }
    // العدّ قبل المقارنة وخارج أي معاملة: المحاولة الفاشلة تبقى مسجّلة
    db.prepare('UPDATE recovery_codes SET attempts=attempts+1 WHERE user_id=?').run(u.id);
    if (!sameHash(codeHash(r.salt, u.id, String(b.code || '').trim()), r.code_hash)) {
      if ((r.attempts || 0) + 1 >= MAX_ATTEMPTS) db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(u.id);
      bad(RECOVER_BAD);
    }
    tx(db, () => {
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash(b.password), u.id);
      db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(u.id);
      db.prepare('DELETE FROM temp_cred WHERE user_id=?').run(u.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      db.prepare('DELETE FROM push_subs WHERE user_id=?').run(u.id);
    });
    return { ok: true };
  });

  app.get('/me', (db, req) => publicUser(requireRole(db, req, ['passenger', 'driver', 'admin'])));
  app.get('/drivers/:id/documents/:kind', (db, req) => {
    const u=requireRole(db,req,['driver','admin']);
    if(u.role!=='admin'&&u.id!==req.params.id)throw new ApiError(404,'المستند غير موجود');
    const d=db.prepare('SELECT * FROM driver_documents WHERE user_id=? AND kind=?').get(req.params.id,req.params.kind);
    if(!d)throw new ApiError(404,'المستند غير موجود');
    return new Raw(d.data,d.mime,{'cache-control':'private, no-store'});
  });
  // صورة الحساب الشخصية اختيارية للعميل: يقرأها صاحب الحساب فقط
  app.get('/me/photo', (db,req)=>{
    const u=requireRole(db,req,['passenger','driver']);
    const r=db.prepare('SELECT mime,data FROM user_photos WHERE user_id=?').get(u.id);
    if(!r)throw new ApiError(404,'لا توجد صورة');
    return new Raw(r.data,r.mime,{'cache-control':'private, no-store'});
  });
  app.put('/me/documents', (db,req,b)=>{
    const u=requireRole(db,req,['driver']);
    return tx(db,()=>{
      for(const [kind,value] of Object.entries(b)){
        if(!(kind in DOC_KINDS))bad('نوع المستند غير صحيح');
        const d=parseImageDataUrl(value,IMG_MAX);if(!d)bad(DOC_KINDS[kind]+': اختر صورة JPEG أو PNG أو WebP بحجم أقل من ١٥ ميجابايت');
        db.prepare('INSERT INTO driver_documents(user_id,kind,mime,data,byte_size) VALUES(?,?,?,?,?) ON CONFLICT(user_id,kind) DO UPDATE SET mime=excluded.mime,data=excluded.data,byte_size=excluded.byte_size').run(u.id,kind,d.mime,d.buf,d.buf.length);
      }
      if(u.status==='approved')db.prepare("UPDATE users SET status='pending' WHERE id=?").run(u.id);
      return {ok:true};
    });
  });


  app.patch('/me', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver']);
    if (b.name !== undefined && !nameOk(b.name)) bad('اكتب الاسم ثنائياً على الأقل');
    if (b.phone !== undefined && !phoneOk(b.phone)) bad('اكتب رقم موبايل مصري صحيح');
    if (!emailOk(b.email)) bad('صيغة البريد الإلكتروني غير صحيحة');
    return tx(db, () => {
      if (b.phone && db.prepare('SELECT 1 FROM users WHERE phone=? AND id!=?').get(b.phone, u.id)) bad('هذا الرقم مسجل لحساب آخر');
      db.prepare('UPDATE users SET name=COALESCE(?,name), phone=COALESCE(?,phone), email=COALESCE(?,email), method=COALESCE(?,method) WHERE id=?')
        .run(b.name?.trim() ?? null, b.phone ?? null, b.email ?? null, b.method ?? null, u.id);
      if (u.role === 'driver' && (b.car !== undefined || b.plate !== undefined)) {
        if (!(b.car ?? '').trim() || !(b.plate ?? '').trim()) bad('أكمل بيانات السيارة واللوحة');
        db.prepare('UPDATE users SET car=COALESCE(?,car), plate=COALESCE(?,plate) WHERE id=?').run(b.car?.trim() ?? null, b.plate?.trim() ?? null, u.id);
      }
      if (b.photo !== undefined) {
        if (b.photo === null) db.prepare('DELETE FROM user_photos WHERE user_id=?').run(u.id);
        else {
          const p = parseImageDataUrl(b.photo, IMG_MAX);
          if (!p) bad('صيغة الصورة غير مدعومة أو حجمها أكبر من ١٥ ميجابايت');
          db.prepare('INSERT INTO user_photos(user_id,mime,data,byte_size) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET mime=excluded.mime, data=excluded.data, byte_size=excluded.byte_size').run(u.id, p.mime, p.buf, p.buf.length);
        }
      }
      if (u.role === 'passenger' && (b.name || b.phone))
        db.prepare('UPDATE bookings SET name=COALESCE(?,name), phone=COALESCE(?,phone) WHERE passenger_id=?').run(b.name?.trim() ?? null, b.phone ?? null, u.id);
      return { user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id)) };
    });
  });

  app.post('/me/password', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin'], { allowTemp: true });
    if (!checkPw(b.current || '', u.password_hash)) bad('كلمة المرور الحالية غير صحيحة');
    { const pp = newPasswordProblem(b.next, { phone: u.phone }); if (pp) bad(pp); }
    if (b.next === b.current) bad('اختر كلمة سر مختلفة عن الحالية');
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash(b.next), u.id);
    db.prepare('DELETE FROM temp_cred WHERE user_id=?').run(u.id);
    return { ok: true };
  });

  app.delete('/me', (db, req) => {
    const u = requireRole(db, req, ['passenger']);
    tx(db, () => {
      if (db.prepare("SELECT 1 FROM bookings WHERE passenger_id=? AND status IN ('pending','approved')").get(u.id)) bad('لا يمكن حذف الحساب وبه حجوزات نشطة');
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      db.prepare('DELETE FROM push_subs WHERE user_id=?').run(u.id);
      // Keep the financial history linked, but remove login and contact identity.
      db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(u.id);
      db.prepare('DELETE FROM google_identities WHERE user_id=?').run(u.id);
      db.prepare('DELETE FROM user_photos WHERE user_id=?').run(u.id); // الصورة (مرفوعة أو من Google) بيان شخصي: تُمسح مع الحساب
      db.prepare('DELETE FROM chat_mutes WHERE user_id=?').run(u.id);
      db.prepare("UPDATE users SET name='حساب محذوف',phone=?,email='',password_hash=?,status='blocked' WHERE id=?").run('deleted:'+u.id,hash(crypto.randomBytes(24).toString('hex')),u.id);
    });
    return { ok: true };
  });
}

export function newSession(db, userId) {
  const t = crypto.randomBytes(24).toString('hex');
  db.prepare('DELETE FROM sessions WHERE user_id=? AND expires_at<=?').run(userId, new Date().toISOString()); // جلسات منتهية لا تتراكم
  db.prepare('INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)')
    .run(t, userId, new Date(Date.now() + 30 * 864e5).toISOString());
  return t;
}
