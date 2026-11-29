import zlib from 'node:zlib';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import crypto from 'node:crypto';
import { openDb, tx, applySchema } from './db.mjs';
import { TursoStore, openDurable } from './durable.mjs';
import { startDailyBackups, listDaily, readDaily, status as dailyStatus } from './daily-backup.mjs';
import { invalidate, bumpAll } from './invalidate.mjs';
import { dataVersion,Raw, ApiError, auth, requireRole, hashAsync, checkPwAsync } from './core.mjs';
import { authRoutes } from './routes-auth.mjs';
import { googleRoutes } from './google.mjs';
import { opsRoutes, audit } from './routes-ops.mjs';
import { moneyRoutes } from './routes-money.mjs';
import { adminRoutes } from './routes-admin.mjs';
import { reviewRoutes } from './routes-review.mjs';
import { bulletinRoutes } from './routes-bulletin.mjs';
import { ratingRoutes } from './routes-rating.mjs';
import { chatRoutes } from './routes-chat.mjs';
import { pushRoutes } from './push.mjs';

// خادم مِيعاد التجريبي — بدون أي اعتماديات خارجية (Node 22+ فقط)
const handlers = [];
const app = {
  route: (method, pattern, fn) => handlers.push({ method, parts: pattern.split('/').filter(Boolean), fn }),
  get: (p, f) => app.route('GET', p, f),
  post: (p, f) => app.route('POST', p, f),
  put: (p, f) => app.route('PUT', p, f),
  patch: (p, f) => app.route('PATCH', p, f),
  delete: (p, f) => app.route('DELETE', p, f),
};
authRoutes(app); googleRoutes(app); opsRoutes(app); moneyRoutes(app); adminRoutes(app); reviewRoutes(app); bulletinRoutes(app); ratingRoutes(app); chatRoutes(app); pushRoutes(app);

export function createServer(dbPath = ':memory:', durable = null) {
  if (process.env.MEAD_ENV === 'production' && process.env.MEAD_DEMO === '1')
    throw new Error('MEAD_DEMO must not be enabled in production; refusing to start');
  const db = durable ? durable.db : openDb(dbPath);
  const server = http.createServer((req, res) => {
    return handle(req, res);
  });
  const handle = async (req, realRes) => {
    // رؤوس أمان لكل ردّ: منع التضمين، منع تخمين النوع، سياسة محتوى صارمة (Google Identity مسموح فقط للدخول بحساب Google)
    const wh = realRes.writeHead.bind(realRes);
    realRes.writeHead = (c, h = {}) => wh(c, { ...(String(req.url).startsWith('/api/') ? { 'x-robots-tag': 'noindex, nofollow' } : {}), 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=()', 'strict-transport-security': 'max-age=15552000', 'content-security-policy': "default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: blob: https://*.googleusercontent.com; font-src 'self' data:; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'", ...h });
    let res = realRes;
    // ضغط ردود القراءة الكبيرة (JSON) عند طلب المتصفح: يقلل البيانات الخارجة مع التحديث التلقائي كل ثانيتين
    if (req.method === 'GET' && String(req.url).startsWith('/api/') && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
      const wh2 = realRes.writeHead.bind(realRes), we = realRes.end.bind(realRes); let hdr = null;
      realRes.writeHead = (c, h = {}) => { hdr = [c, h]; return realRes; };
      realRes.end = (b) => {
        const [c, h] = hdr || [200, {}];
        const isJson = /json/.test(String(h['content-type'] || '')) && typeof b === 'string' && b.length >= 1024;
        if (isJson) { const z = zlib.gzipSync(b, { level: 4 }); wh2(c, { ...h, 'content-encoding': 'gzip', vary: 'Accept-Encoding' }); return we(z); }
        wh2(c, h); return we(b);
      };
    }
    if (req.method === 'HEAD') req.method = 'GET';
    const url = new URL(req.url, 'http://x');
    const seg = url.pathname.replace(/^\/api/, '').split('/').filter(Boolean);
    const q = Object.fromEntries(url.searchParams);
    let body = {};
    // حجز يحمل إيصالاً أو تسجيل سائق يحمل مستنداته (صور حتى ٢MB ثنائية للواحدة) يأخذ حداً أكبر؛ باقي النقاط على الحد الضيق
    const roomy = (req.method === 'POST' && /^\/api\/(bookings|auth\/driver\/apply|auth\/google)(\/|$)/.test(url.pathname))
      || (req.method === 'PUT' && /^\/api\/me\/documents(\/|$)/.test(url.pathname))
      || (req.method === 'PATCH' && /^\/api\/me$/.test(url.pathname));
    if (req.method !== 'GET') { try { body = JSON.parse(await readBody(req, roomy ? ROOMY_BODY : MAX_BODY) || '{}'); if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'جسم الطلب غير صالح'); } catch (e) { return send(res, e.code || 400, { error: e.message || 'جسم الطلب غير صالح' }); } }
    // نسخ احتياطية يومية (Turso): نقطتان للإدارة فقط، غير متزامنتين فلا تمران عبر جدول المسارات
    if (durable?.store && req.method === 'GET' && /^\/admin\/daily-backups(\/[\d-]+)?$/.test('/' + seg.join('/'))) {
      try {
        requireRole(db, req, ['admin']);
        if (seg.length === 2) { const list = await listDaily(durable.store); return send(res, 200, { backups: list, keep: 7, status: dailyStatus, scope: 'same-turso' }); }
        const data = await readDaily(durable.store, seg[2]);
        if (!data) return send(res, 404, { error: 'لا توجد نسخة بهذا اليوم' });
        audit(db, req, 'dailyBackupDownload', { day: seg[2], bytes: data.length }); await durable.commit();
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="mead-backup-' + seg[2] + '.db"', 'cache-control': 'no-store' });
        return res.end(data);
      } catch (e) { return send(res, e instanceof ApiError ? e.code : 500, { error: e instanceof ApiError ? (e.message || 'خطأ') : 'خطأ داخلي' }); }
    }
    const h = handlers.find(h => h.method === req.method && h.parts.length === seg.length && h.parts.every((p, i) => p.startsWith(':') || p === seg[i]));
    if (!h) {
      // تقديم الواجهة الثابتة من MEAD_STATIC (نفس الأصل، بلا CORS) — وضع النشر
      const staticDir = process.env.MEAD_STATIC;
      if (staticDir && req.method === 'GET') {
        const p = normalize(url.pathname === '/' ? '/index.html' : url.pathname).replace(/^(\.\.[\/\\])+/, '');
        try {
          const data = await readFile(join(staticDir, p));
          const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.txt': 'text/plain', '.xml': 'application/xml', '.apk': 'application/vnd.android.package-archive' }[extname(p)] || 'application/octet-stream';
          res.writeHead(200, { 'content-type': mime + (mime.startsWith('text') ? '; charset=utf-8' : ''), 'cache-control': /^\/assets\//.test(url.pathname) ? 'public, max-age=31536000, immutable' : 'no-cache', ...(p.endsWith('.apk') ? { 'content-disposition': 'attachment; filename="Limo.apk"' } : {}) });
          return res.end(data);
        } catch { return send(res, 404, { error: 'غير موجود' }); }
      }
      return send(res, 404, { error: 'المسار غير موجود' });
    }
    try {
      // شبكات الموبايل في مصر تشارك عنوان IP واحد بين مئات المستخدمين: حد العنوان وحده يحجب الأبرياء.
      // لذلك حد العنوان واسع (60/دقيقة) والحد الصارم على الحساب نفسه (10 محاولات/دقيقة لكل رقم) ضد تخمين كلمة السر.
      if (url.pathname === '/api/auth/login') { rateLimit(req, 'login', 600, 60_000); rateCheck(req, 'loginfail', LOGIN_FAIL_LIMIT, 60_000); rateLimit(req, 'loginid:' + String(body.identifier || '').trim().slice(0, 80), 10, 60_000, true); }
      else if (url.pathname === '/api/auth/google') { rateLimit(req, 'login', 600, 60_000); rateCheck(req, 'loginfail', LOGIN_FAIL_LIMIT, 60_000); }
      if (url.pathname === '/api/auth/driver/apply') rateLimit(req, 'apply', 20, 10 * 60_000);
      if (url.pathname === '/api/auth/recover') rateLimit(req, 'recover', 20, 10 * 60_000);
      if (url.pathname === '/api/auth/reset') rateLimit(req, 'reset', 30, 10 * 60_000);
      if (req.method === 'POST') rateLimit(req, 'post', 600, 60_000);
    } catch (e) { return send(res, e.code || 429, { error: e.message }); }
    // التحقق من كلمة السر وتشفيرها (scrypt) بخيط منفصل حتى لا يتوقف الخادم عن باقي الطلبات أثناء زحمة الدخول والتسجيل
    if (req.method === 'POST' && /^\/api\/auth\/(login|register|driver\/apply)$/.test(url.pathname) && typeof body.password === 'string' && body.password.length < 1000) {
      req.pre = {};
      try {
        if (url.pathname === '/api/auth/login') {
          const idf = String(body.identifier || '').trim();
          const lu = db.prepare('SELECT password_hash FROM users WHERE phone=? OR (email=? AND email!=\'\')').get(idf, idf);
          if (lu) req.pre.check = { pw: body.password, hash: lu.password_hash, ok: await checkPwAsync(body.password, lu.password_hash) };
        } else if (body.password.length >= 6) req.pre.hash = { pw: body.password, h: await hashAsync(body.password) };
      } catch { req.pre = {}; }
    }
    req.params = Object.fromEntries(h.parts.map((p, i) => p.startsWith(':') ? [p.slice(1), seg[i]] : null).filter(Boolean));
    const u = auth(db, req); req.userId = u?.id;

    // عدم التكرار: مفتاح العميل يجعل إعادة الإرسال تعيد نفس النتيجة دون تنفيذ مزدوج
    const idem = req.headers['idempotency-key'];
    if (idem && req.method === 'POST') {
      if (!u) return send(res, 401, { error: 'يلزم تسجيل الدخول' });
      const prev = db.prepare('SELECT * FROM idempotency WHERE key=? AND user_id=?').get(String(idem), u.id);
      if (prev) {
        // الرد المخزَّن قد يكون لطلب لم يُحفظ بعد: لا يُسلَّم قبل أن يصبح كل ما رآه دائماً
        if (durable) { try { await durable.commit(); } catch { return send(res, 503, { error: 'لم نتأكد من حفظ العملية في التخزين الدائم. افتح القائمة وتأكد أولاً؛ لو لم تجدها أعد الإرسال' }); } }
        const prevHash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
        if (prev.endpoint !== req.method + ' ' + url.pathname || prev.body_hash !== prevHash)
          return send(res, 409, { error: 'نفس مفتاح العملية استُخدم لطلب مختلف؛ أنشئ طلباً جديداً بمفتاح جديد' });
        res.writeHead(prev.status_code, { 'content-type': 'application/json; charset=utf-8', 'x-idempotent-replay': '1' });
        return res.end(prev.response_json);
      }
    }
    const bodyHash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
    // مع التخزين الدائم: الرد يُحجز حتى يُحفظ التغيير خارجياً
    const held = {};
    if (durable) res = { writeHead: (c, h) => { held.c = c; held.h = h; }, end: b => { held.b = b; } };
    const captured = send.capture(res);
    try {
      const result = h.fn(db, req, body, q);
      captured.end(result === undefined ? { ok: true } : result);
      if (req.method !== 'GET' && !/^\/api\/(auth\/(login|google|logout)|seen\/mark|push)/.test(url.pathname)) { dataVersion.n++; try { invalidate(db, req, url, u, body); } catch { bumpAll(); } } // الدخول وعلامات «شوهد» لا تغيّر بيانات الآخرين
      if (idem) db.prepare('INSERT OR IGNORE INTO idempotency(key,user_id,endpoint,body_hash,status_code,response_json) VALUES(?,?,?,?,?,?)')
        .run(String(idem), u.id, req.method + ' ' + url.pathname, bodyHash, captured.status, captured.bodyText);
    } catch (e) {
      const code = e instanceof ApiError ? e.code : e instanceof TypeError ? 400 : 500;
      captured.end({ error: e instanceof ApiError ? (e.message || 'خطأ') : e instanceof TypeError ? 'بيانات غير صالحة' : 'خطأ داخلي', ...(e && e.mustChange ? { mustChange: true } : {}) }, code);
      if (idem) db.prepare('INSERT OR IGNORE INTO idempotency(key,user_id,endpoint,body_hash,status_code,response_json) VALUES(?,?,?,?,?,?)')
        .run(String(idem), u.id, req.method + ' ' + url.pathname, bodyHash, captured.status, captured.bodyText);
      if (code === 500 || (code === 400 && !(e instanceof ApiError))) console.error(e);
    }
    if (/^\/api\/auth\/(login|google)$/.test(url.pathname) && captured.status >= 400 && captured.status !== 429) rateAdd(req, 'loginfail', 60_000);
    if (durable) {
      try { await durable.commit(); }
      catch { return send(realRes, 503, { error: 'لم نتأكد من حفظ العملية في التخزين الدائم. افتح القائمة وتأكد أولاً؛ لو لم تجدها أعد الإرسال' }); }
      realRes.writeHead(held.c, held.h); realRes.end(held.b);
    }
    // تسليم الأكواد بعد الحفظ وبعد الرد؛ الفشل لا يطبع الكود
    for (const f of req.afterCommit || []) setImmediate(() => Promise.resolve().then(f).catch(() => console.error('code delivery failed')));
  };
  return { server, db };
}

// طلب التوثيق: ٥ صور حتى ١٥ ميجابايت للواحدة ككود base64؛ نضع سقفاً كلياً ٦٤ ميجابايت للطلب كي لا يستهلك الخادم ذاكرته. الواجهة تصغّر الصور قبل الرفع فيبقى الطلب الحقيقي بضع ميجابايت.
const ROOMY_BODY = 64 * 1024 * 1024;
const MAX_BODY = 3 * 1024 * 1024; // يكفي نصاً وإعدادات؛ الصور تمر عبر نقاط الحد الأكبر فقط
function readBody(req, limit = MAX_BODY) {
  return new Promise((res, rej) => {
    let d = '', over = false; req.on('data', c => { if (over) return; d += c; if (d.length > limit) { over = true; d = ''; rej(new ApiError(413, 'حجم الطلب أكبر من المسموح')); } });
    req.on('end', () => res(d)); req.on('error', rej);
  });
}
const LOGIN_FAIL_LIMIT = 100; // محاولات دخول فاشلة/دقيقة لكل IP؛ التخمين على حساب واحد محدود بـ10/دقيقة مهما كان العنوان
const buckets = new Map();
function rateBucket(req, key, windowMs, global) {
  const ip = (process.env.MEAD_TRUST_PROXY === '1' || process.env.RAILWAY_ENVIRONMENT) ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  const now = Date.now(), k = global ? key : key + '|' + (ip || req.socket.remoteAddress || '');
  const b = buckets.get(k) || { n: 0, reset: now + windowMs };
  if (now > b.reset) { b.n = 0; b.reset = now + windowMs; }
  buckets.set(k, b);
  if (buckets.size > 5000) buckets.clear();
  return b;
}
function rateLimit(req, key, limit, windowMs, global = false) {
  const b = rateBucket(req, key, windowMs, global); b.n++;
  if (b.n > limit) throw new ApiError(429, 'محاولات كثيرة؛ انتظر قليلاً وحاول مجدداً');
}
// فحص دون عدّ: تُعدّ المحاولات الفاشلة فقط (rateAdd) ليبقى حجب التخمين دون أن يحجب مئات المستخدمين الناجحين خلف IP مشترك
function rateCheck(req, key, limit, windowMs) { if (rateBucket(req, key, windowMs, false).n >= limit) throw new ApiError(429, 'محاولات كثيرة؛ انتظر قليلاً وحاول مجدداً'); }
function rateAdd(req, key, windowMs) { rateBucket(req, key, windowMs, false).n++; }
function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
send.capture = (res) => ({
  status: 200, bodyText: '',
  end(obj, code = 200) {
    this.status = code;
    if (obj instanceof Raw) {
      this.bodyText = '';
      res.writeHead(code, { 'content-type': obj.contentType, ...obj.headers });
      res.end(obj.buf);
      return;
    }
    this.bodyText = JSON.stringify(obj);
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' });
    res.end(this.bodyText);
  },
});

// حساب الإدارة الأولي: يُنشأ فقط من متغيرات بيئة صريحة (MEAD_ADMIN_PHONE + MEAD_ADMIN_PASSWORD).
// لا توجد بيانات اعتماد افتراضية في الكود: بدون المتغيرات لا يوجد حساب إدارة إطلاقاً (يفشل مغلقاً).
export function seedAdmin(db, phone, password, promoteId = '') {
  if (!phone || !password) throw new Error('seedAdmin requires explicit phone and password');
  const ex = db.prepare('SELECT id,role,phone FROM users WHERE phone=?').get(phone);
  if (!ex) {
    db.prepare("INSERT INTO users(id,role,name,phone,email,password_hash,method,status) VALUES(?,?,?,?,?,?,'', 'active')")
      .run('ADMIN1', 'admin', 'المهندس طه', phone, '', hashPw(password));
    return 'created';
  }
  if (ex.role === 'admin') return 'exists';
  // ترقية حساب موجود: فقط إذا حدد المالك رقم الحساب صراحةً (MEAD_ADMIN_PROMOTE_ID) ويطابق الرقم
  if (promoteId && ex.id === promoteId) {
    db.prepare("UPDATE users SET role='admin', status='active', password_hash=? WHERE id=?").run(hashPw(password), ex.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(ex.id);
    db.prepare('INSERT INTO admin_audit(user_id,action) VALUES(?,?)').run(ex.id, 'promoted ' + ex.role + ' to admin by explicit owner-approved env, password reset, sessions revoked');
    return 'promoted';
  }
  return 'collision';
}
import { hash as hashPw } from './core.mjs';
import { wipeNonAdmin } from './maintenance-wipe.mjs';

if (process.argv[1] && process.argv[1].endsWith('server.mjs')) {
  const turso = process.env.TURSO_DATABASE_URL && process.env.TURSO_AUTH_TOKEN;
  if (process.env.MEAD_ENV === 'production' && !turso && !process.env.MEAD_DB)
    throw new Error('production requires durable storage (TURSO_DATABASE_URL + TURSO_AUTH_TOKEN) or MEAD_DB on a persistent disk');
  let durable = null;
  if (turso) {
    const store = new TursoStore(process.env.TURSO_DATABASE_URL, process.env.TURSO_AUTH_TOKEN);
    durable = await openDurable(store, '/tmp/mead-live.db',
      { schema: db => openDb(null, db), open: db => openDb(null, db) });
    durable.store = store;
    console.log('durable store restored, journal entries replayed: ' + durable.replayed);
  }
  const { server, db } = createServer(process.env.MEAD_DB || ':memory:', durable);
  if (process.env.MEAD_ADMIN_PHONE && process.env.MEAD_ADMIN_PASSWORD) {
    const r = seedAdmin(db, process.env.MEAD_ADMIN_PHONE, process.env.MEAD_ADMIN_PASSWORD, process.env.MEAD_ADMIN_PROMOTE_ID || '');
    console.log(r === 'collision' ? 'ADMIN NOT CREATED: phone already belongs to a non-admin account; no change made' : 'admin seed result: ' + r);
  } else {
    console.log('no MEAD_ADMIN_PHONE/MEAD_ADMIN_PASSWORD set: no admin account exists');
  }
  // خطوة صيانة لمرة واحدة، تعمل فقط عند ضبط MEAD_WIPE_ONCE=dry:<رمز> أو run:<رمز>. لا تتكرر بعد نجاحها (علامة في الإعدادات).
  { const m = /^(dry|run):([A-Za-z0-9_-]{8,})$/.exec(process.env.MEAD_WIPE_ONCE || '');
    if (m) {
      const marker = 'wipeDone:' + m[2];
      if (db.prepare('SELECT 1 FROM settings WHERE key=?').get(marker)) console.log('maintenance wipe already done for this token; skipped');
      else {
        const r = wipeNonAdmin(db, { dryRun: m[1] === 'dry' });
        db.prepare('INSERT INTO audit_log(action,detail_json) VALUES(?,?)').run(m[1] === 'dry' ? 'maintenanceWipeDry' : 'maintenanceWipe', JSON.stringify(r));
        if (m[1] === 'run') db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run(marker, new Date().toISOString());
        console.log('maintenance wipe ' + m[1] + ': ' + JSON.stringify(r));
      }
    } }
  if (durable) {
    await durable.commit();
    if (durable.replayed > 50) { await durable.compact('/tmp/mead-snap.db'); console.log('journal compacted into snapshot'); }
  }
  server.listen(+(process.env.PORT || 8787), () => console.log('mead backend listening on ' + server.address().port));
  if (durable && process.env.MEAD_DAILY_BACKUP !== '0') startDailyBackups(durable, durable.store);
}
