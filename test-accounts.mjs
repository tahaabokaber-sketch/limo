// صور السائقين وإعادة تعيين كلمة السر من الإدارة: تخزين، صلاحيات، إبطال جلسات
process.env.MEAD_DEMO = '1';
import { createServer, seedAdmin } from './app/server.mjs';
import { DRV } from './test-docs.mjs';

const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';
const call = (m, p, { token, body } = {}) => fetch(base + p, {
  method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));

let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PNG2 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const admin = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const drv = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'أحمد محمود علي', phone: '01033333333', password: 'driver1x-longpass-2026', photo: 'data:image/png;base64,' + PNG } }));
ok(drv.status === 200, 'driver apply with photo accepted');
const drvId = drv.json.user.id;
const drvTok = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
const p = (await call('POST', '/auth/register', { body: { name: 'طه رزق', phone: '01077777777', password: 'ui-pass-1-longpass-2026', role: 'passenger' } })).json;

// قراءة الصورة وصلاحياتها
const noAuth = await fetch(base + '/drivers/' + drvId + '/photo');
ok(noAuth.status === 401, 'driver photo requires authentication');
const asP = await fetch(base + '/drivers/' + drvId + '/photo', { headers: { authorization: 'Bearer ' + p.token } });
ok(asP.status === 200 && Buffer.from(await asP.arrayBuffer()).equals(Buffer.from(PNG, 'base64')), 'authenticated passenger reads driver photo bytes');
// علم الصورة في الرحلات
await call('POST', '/admin/drivers/' + drvId + '/status', { token: admin, body: { status: 'approved' } });
await call('POST', '/trips', { token: drvTok, body: { from: 'جهينة', to: 'الكوامل', date: new Date(Date.now() + 864e5).toISOString().slice(0, 10), time: '08:00', end: '09:00' } });
ok((await call('GET', '/trips', { token: p.token })).json.trips[0]?.driver_has_photo === 1, 'trip feed carries driver_has_photo');
// تحديث الصورة من الملف الشخصي
ok((await call('PATCH', '/me', { token: drvTok, body: { photo: 'data:image/png;base64,' + PNG2 } })).status === 200, 'driver updates own photo');
const asP2 = await fetch(base + '/drivers/' + drvId + '/photo', { headers: { authorization: 'Bearer ' + p.token } });
ok(Buffer.from(await asP2.arrayBuffer()).equals(Buffer.from(PNG2, 'base64')), 'updated photo served');
ok((await call('PATCH', '/me', { token: drvTok, body: { photo: 'data:text/html;base64,PGI+' } })).status === 400, 'non-image photo rejected');
const big = await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق ثان تجريبي', phone: '01055555555', password: 'driver2x-longpass-2026', photo: 'data:image/png;base64,' + 'A'.repeat(22_000_000) } }).catch(e => ({ status: -1 }));
ok(big.status === 400 || big.status === 413 || big.status === -1, 'oversized photo rejected (400/413/socket cut)');
// حذف الصورة
await call('PATCH', '/me', { token: drvTok, body: { photo: null } });
ok((await fetch(base + '/drivers/' + drvId + '/photo', { headers: { authorization: 'Bearer ' + p.token } })).status === 404, 'photo removed returns 404');

// إعادة تعيين كلمة السر من الإدارة
ok((await call('POST', '/admin/users/' + p.user.id + '/reset-password', { token: p.token })).status === 403, 'passenger cannot reset passwords');
ok((await call('POST', '/admin/users/NOPE/reset-password', { token: admin })).status !== 200, 'unknown account reset fails');
const rs = await call('POST', '/admin/users/' + p.user.id + '/reset-password', { token: admin, body: { reason: 'تحقق شخصي بمكالمة' } });
ok(rs.status === 200 && typeof rs.json.password === 'string' && rs.json.password.length >= 6, 'admin reset returns one-time temp password');
ok((await call('GET', '/me', { token: p.token })).status === 401, 'all old sessions invalidated on reset');
ok((await call('POST', '/auth/login', { body: { identifier: '01077777777', password: 'ui-pass-1-longpass-2026' } })).status !== 200, 'old password rejected after reset');
const relog = await call('POST', '/auth/login', { body: { identifier: '01077777777', password: rs.json.password } });
ok(relog.status === 200 && relog.json.mustChange === true, 'temp password logs in (must change)');
ok((await call('POST', '/me/password', { token: relog.json.token, body: { current: rs.json.password, next: 'ui-pass-2-longpass-2026' } })).status === 200, 'forced change succeeds');
ok(db.prepare("SELECT 1 FROM audit_log WHERE action='resetPassword'").get() !== undefined, 'reset recorded in audit log');
// إعادة التعيين لا تكشف كلمة السر في أي نقطة قراءة
ok(JSON.stringify((await call('GET', '/admin/users', { token: admin })).json).includes(rs.json.password) === false, 'temp password never appears in user feeds');

// Account-scoped documents: storage, role/owner checks and review state.
ok((await call('PUT','/me/documents',{token:drvTok,body:{identity:'data:image/png;base64,'+PNG}})).status===200,'driver saves identity document');
ok((await call('GET','/me',{token:drvTok})).json.status==='pending','updated document returns approved driver to review');
const docResp=await fetch(base+'/drivers/'+drvId+'/documents/identity',{headers:{authorization:'Bearer '+admin}});
ok(docResp.status===200&&Buffer.from(await docResp.arrayBuffer()).equals(Buffer.from(PNG,'base64')),'admin reads correct driver document bytes');
ok((await call('GET','/drivers/'+drvId+'/documents/identity',{token:relog.json.token})).status===403,'passenger cannot read driver documents');
ok((await call('PUT','/me/documents',{token:drvTok,body:{identity:'data:text/plain;base64,YQ=='}})).status===400,'non-image document rejected');
ok((await call('POST','/admin/drivers/'+drvId+'/status',{token:admin,body:{status:'suspended'}})).status===200,'suspended driver status persists in schema');
// Migration of the previous users CHECK constraint preserves account references.
const {writeFileSync,readFileSync,rmSync}=await import('node:fs');
const {DatabaseSync}=await import('node:sqlite');const {openDb}=await import('./app/db.mjs');
rmSync('/tmp/mead-old-migrate.db',{force:true});
const old=new DatabaseSync('/tmp/mead-old-migrate.db');
old.exec(readFileSync(new URL('./app/schema.sql',import.meta.url),'utf8').replace(",'suspended'",''));
old.prepare("INSERT INTO users(id,role,name,phone,password_hash,status)VALUES('old','driver','Old Driver','01012345678','x','approved')").run();old.close();
const migrated=openDb('/tmp/mead-old-migrate.db');
migrated.prepare("UPDATE users SET status='suspended' WHERE id='old'").run();
ok(migrated.prepare("SELECT status FROM users WHERE id='old'").get().status==='suspended','old schema migration preserves account and adds suspended status');migrated.close();
const emptyP=(await call('POST','/auth/register',{body:{role:'passenger',name:'عميل اختبار حذف',phone:'01022222222',password:'delete77-longpass-2026'}})).json;
ok((await call('DELETE','/me',{token:emptyP.token})).status===200,'empty account deletion succeeds');
ok((await call('POST','/auth/login',{body:{identifier:'01022222222',password:'delete77-longpass-2026'}})).status===401,'deleted account cannot log in');
server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
