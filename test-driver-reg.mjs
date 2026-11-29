// تسجيل السائق بكل بيانات التوثيق، حدود الصور ١٥MB، ترحيل قاعدة قديمة، والتحقق غير المتزامن من كلمة السر
process.env.MEAD_DEMO = '1'; process.env.MEAD_TRUST_PROXY = '1';
import { DatabaseSync } from 'node:sqlite';
import { DRV } from './test-docs.mjs';
const { createServer, seedAdmin } = await import('./app/server.mjs');
const { openDb } = await import('./app/db.mjs');
const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : (fail++, console.log('FAIL: ' + n)); };
let ip = 0;
const call = async (m, p, { token, body, raw } = {}) => { const r = await fetch(base + p, { method: m, headers: { 'x-forwarded-for': '10.1.0.' + (++ip), 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }); return raw ? r : { status: r.status, json: await r.json().catch(() => ({})) }; };
const ADMIN = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const good = (phone, extra = {}) => ({ ...DRV, name: 'سائق تسجيل كامل', phone, password: 'driver1x-longpass-2026', ...extra });

// ١) الحقول المطلوبة: كل واحد ناقص يُرفض برسالة مفهومة ولا يُنشأ حساب
const noDoc = k => { const d = { ...DRV.documents }; delete d[k]; return d; };
for (const [k, re] of [['identity', /وش/], ['identity_back', /ضهر/], ['license', /رخصة/], ['vehicle', /السيارة/]]) {
  const r = await call('POST', '/auth/driver/apply', { body: good('01010000001', { documents: noDoc(k) }) });
  ok(r.status === 400 && re.test(r.json.error), 'missing ' + k + ' refused: ' + r.json.error);
}
for (const k of ['photo', 'car', 'plate']) { const b = good('01010000001'); delete b[k]; const r = await call('POST', '/auth/driver/apply', { body: b }); ok(r.status === 400, 'missing ' + k + ' refused'); }
ok((await call('POST', '/auth/driver/apply', { body: good('01010000001', { documents: { ...DRV.documents, passport: DRV.photo } }) })).status === 400, 'unknown document kind refused');
ok((await call('POST', '/auth/driver/apply', { body: good('01010000001', { photo: 'data:text/html;base64,PGI+' }) })).status === 400, 'non-image photo refused');
ok(!db.prepare("SELECT 1 FROM users WHERE phone='01010000001'").get(), 'refused attempts created no account');

// ٢) تسجيل كامل: تُخزَّن الخمس صور والسيارة واللوحة، والحساب بانتظار الإدارة
const r1 = await call('POST', '/auth/driver/apply', { body: good('01010000002') });
ok(r1.status === 200 && r1.json.user.status === 'pending', 'full registration accepted, pending');
const did = r1.json.user.id;
const kinds = db.prepare('SELECT kind FROM driver_documents WHERE user_id=? ORDER BY kind').all(did).map(x => x.kind).join(',');
ok(kinds === 'identity,identity_back,license,vehicle', 'four documents stored: ' + kinds);
ok(!!db.prepare('SELECT 1 FROM user_photos WHERE user_id=?').get(did), 'photo stored');
const row = db.prepare('SELECT car,plate,status FROM users WHERE id=?').get(did);
ok(row.car === DRV.car && row.plate === DRV.plate && row.status === 'pending', 'car and plate saved');

// ٣) الخصوصية: الإدارة تقرأ المستند، السائق صاحبه فقط، الراكب وسائق آخر لا
const dTok = (await call('POST', '/auth/login', { body: { identifier: '01010000002', password: 'driver1x-longpass-2026' } })).json.token;
const p = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب تجريبي', phone: '01011111111', password: 'pass123x-longpass-2026' } })).json;
const d2 = (await call('POST', '/auth/driver/apply', { body: good('01010000003') })).json.user;
const d2Tok = (await call('POST', '/auth/login', { body: { identifier: '01010000003', password: 'driver1x-longpass-2026' } })).json.token;
const get = (tok, id, kind) => call('GET', '/drivers/' + id + '/documents/' + kind, { token: tok, raw: true }).then(r => r.status);
ok(await get(ADMIN, did, 'identity_back') === 200, 'admin can read ID back');
ok(await get(dTok, did, 'identity_back') === 200, 'owner can read ID back');
ok(await get(p.token, did, 'identity_back') === 403, 'passenger cannot read documents');
ok(await get(d2Tok, did, 'identity_back') !== 200, 'other driver cannot read documents');
ok((await call('GET', '/drivers/' + did + '/documents/identity_back', { raw: true })).status === 401, 'anonymous cannot read documents');
const hdr = (await call('GET', '/drivers/' + did + '/documents/identity', { token: ADMIN, raw: true })).headers.get('cache-control');
ok(/no-store/.test(hdr), 'documents are not cached');

// ٤) استبدال ظهر البطاقة بعد التسجيل يعيد الحساب المعتمد للمراجعة
db.prepare("UPDATE users SET status='approved' WHERE id=?").run(did);
const put = await call('PUT', '/me/documents', { token: dTok, body: { identity_back: DRV.photo } });
ok(put.status === 200 && db.prepare('SELECT status FROM users WHERE id=?').get(did).status === 'pending', 'replacing ID back returns approved driver to review');

// ٥) حدود الحجم: ١٥MB بالضبط تُقبل، ١٥MB+٣ بايت تُرفض، ورسالة الخطأ تقول ١٥ ميجابايت
const img = n => 'data:image/jpeg;base64,' + 'A'.repeat(n);
const exact = await call('PUT', '/me/documents', { token: dTok, body: { license: img(20_971_520) } });
ok(exact.status === 200, 'exactly 15MB accepted');
const over = await call('PUT', '/me/documents', { token: dTok, body: { license: img(20_971_524) } });
ok(over.status === 400 && /١٥/.test(over.json.error), 'over 15MB refused with a clear message: ' + over.json.error);
ok((await call('PATCH', '/me', { token: dTok, body: { photo: img(20_971_524) } })).status === 400, 'profile photo over 15MB refused');
ok((await call('PATCH', '/me', { token: dTok, body: { photo: img(8_000_000) } })).status === 200, '6MB profile photo accepted (old limit was 2MB)');
// الإيصالات تبقى بحد ٢MB على الخادم (الواجهة تصغّر الصورة قبل الرفع)
const huge = await fetch(base + '/auth/driver/apply', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.9' }, body: JSON.stringify({ x: 'A'.repeat(70 * 1024 * 1024) }) }).then(r => r.status).catch(() => -1);
ok(huge === 413 || huge === -1, 'request over 64MB cut off (' + huge + ')');

// ٦) ترحيل قاعدة قديمة: جدول بدون identity_back يُحدَّث وتبقى الصفوف
{
  const old = new DatabaseSync(':memory:');
  openDb(null, old);
  old.exec("PRAGMA foreign_keys=OFF; DROP TABLE driver_documents; CREATE TABLE driver_documents(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('identity','license','vehicle')), mime TEXT NOT NULL, data BLOB NOT NULL, byte_size INTEGER NOT NULL, PRIMARY KEY(user_id,kind)); PRAGMA foreign_keys=ON;");
  old.prepare("INSERT INTO users(id,role,name,phone,email,password_hash,method,status) VALUES('Dold','driver','قديم','01099999999','','x','m','approved')").run();
  old.prepare("INSERT INTO driver_documents VALUES('Dold','identity','image/png',x'0102',2)").run();
  let threw = false; try { old.prepare("INSERT INTO driver_documents VALUES('Dold','identity_back','image/png',x'0102',2)").run(); } catch { threw = true; }
  ok(threw, 'old schema rejects identity_back (precondition)');
  openDb(null, old);
  old.prepare("INSERT INTO driver_documents VALUES('Dold','identity_back','image/png',x'0102',2)").run();
  ok(old.prepare("SELECT count(*) n FROM driver_documents WHERE user_id='Dold'").get().n === 2, 'migration kept the old row and accepts identity_back');
  openDb(null, old); // مرة ثانية: لا خطأ
  ok(old.prepare("SELECT count(*) n FROM driver_documents").get().n === 2, 'migration is idempotent');
}

// ٧) التحقق غير المتزامن: الدخول صحيح/خاطئ، ولا يجمّد باقي الطلبات أثناء زحمة دخول
ok((await call('POST', '/auth/login', { body: { identifier: '01010000002', password: 'driver1x-longpass-2026' } })).status === 200, 'login right password');
ok((await call('POST', '/auth/login', { body: { identifier: '01010000002', password: 'wrong-pw' } })).status === 401, 'login wrong password');
ok((await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'whatever' } })).status === 401, 'login unknown user');
const users = Array.from({ length: 40 }, (_, i) => '0102000' + String(1000 + i));
await Promise.all(users.map(ph => call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب ' + ph, phone: ph, password: 'pass123x-longpass-2026' } })));
let worst = 0, stop = false;
const poller = (async () => { while (!stop) { const t = performance.now(); await call('GET', '/version', { token: p.token }); worst = Math.max(worst, performance.now() - t); await new Promise(r => setTimeout(r, 5)); } })();
const t0 = performance.now();
const rs = await Promise.all(users.map(ph => call('POST', '/auth/login', { body: { identifier: ph, password: 'pass123x-longpass-2026' } })));
const total = performance.now() - t0; stop = true; await poller;
ok(rs.every(r => r.status === 200), '40 simultaneous logins all succeed');
console.log('info: 40 logins took ' + Math.round(total) + 'ms; slowest /version during them ' + Math.round(worst) + 'ms');
ok(worst < total * 0.6, 'a poll is not blocked for the whole login burst (slowest ' + Math.round(worst) + 'ms of ' + Math.round(total) + 'ms)');
console.log(pass + ' passed, ' + fail + ' failed'); server.close(); process.exit(fail ? 1 : 0);
