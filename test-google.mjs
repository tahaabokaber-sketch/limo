// اختبار الدخول بـ Google بمفاتيح مزيفة محلية (لا اتصال بـ Google): التحقق من التوقيع والجمهور والصلاحية ومنع الربط التلقائي
import crypto from 'node:crypto';
import { DRV } from './test-docs.mjs';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' };
const realFetch = globalThis.fetch;
globalThis.fetch = (u, o) => String(u).includes('googleapis.com/oauth2/v3/certs') ? Promise.resolve(new Response(JSON.stringify({ keys: [jwk] }))) : realFetch(u, o);
process.env.MEAD_GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.MEAD_ADMIN_PHONE='01000000000';process.env.MEAD_ADMIN_PASSWORD='admin-demo-123';
const { createServer, seedAdmin } = await import('./app/server.mjs');
const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://localhost:' + server.address().port + '/api';
let ipn = 0; process.env.MEAD_TRUST_PROXY = '1';
const api = async (m, p, body, t) => { const r = await realFetch(base + p, { method: m, headers: { 'x-forwarded-for': '10.0.0.' + (++ipn), 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: body && JSON.stringify(body) }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const tok = (o = {}, key = privateKey) => { const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url'); const now = Math.floor(Date.now() / 1000); const p = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: process.env.MEAD_GOOGLE_CLIENT_ID, sub: '1001', email: 'new.user@gmail.com', email_verified: true, name: 'مستخدم جوجل', iat: now, exp: now + 600, ...o })).toString('base64url'); return h + '.' + p + '.' + crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), key).toString('base64url'); };
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : (fail++, console.log('FAIL', n)); };
const c = await api('GET', '/auth/google/config'); ok(c.j.enabled && c.j.clientId, 'config');
await new Promise(r => setTimeout(r, 300));
let r = await api('POST', '/auth/google', { credential: tok() }); ok(r.s === 200 && r.j.needsProfile && !r.j.token, 'no account created without role+phone ' + JSON.stringify(r.j));
const cnt = () => server.address() && 0;
r = await api('POST', '/auth/google', { credential: tok(), role: 'passenger' }); ok(r.s === 400, 'phone mandatory');
r = await api('POST', '/auth/google', { credential: tok(), role: 'passenger', phone: 'g-1001' }); ok(r.s === 400, 'placeholder phone refused');
r = await api('POST', '/auth/google', { credential: tok(), role: 'passenger', phone: '123' }); ok(r.s === 400, 'bad phone refused');
r = await api('POST', '/auth/google', { credential: tok(), role: 'admin', phone: '01011112222' }); ok(r.s === 400, 'admin role cannot be chosen');
r = await api('POST', '/auth/google', { credential: tok(), role: 'passenger', phone: '01000000000' }); ok(r.s === 409, 'admin phone not auto-linked ' + r.s);
r = await api('POST', '/auth/google', { credential: tok(), role: 'passenger', phone: '01011112222' }); ok(r.s === 200 && r.j.token && r.j.created && r.j.user.role === 'passenger' && r.j.user.phone === '01011112222', 'create customer ' + r.s + JSON.stringify(r.j));
const t1 = r.j.token;
r = await api('POST', '/auth/google', { credential: tok() }); ok(r.s === 200 && !r.j.created, 'repeat login');
ok((await api('GET', '/me', null, r.j.token)).j.email === 'new.user@gmail.com', 'me');
ok((await api('POST', '/auth/google', { credential: tok({ aud: 'other' }) })).s === 401, 'wrong aud');
ok((await api('POST', '/auth/google', { credential: tok({ exp: 1 }) })).s === 401, 'expired');
ok((await api('POST', '/auth/google', { credential: tok({ iss: 'https://evil.example' }) })).s === 401, 'wrong iss');
ok((await api('POST', '/auth/google', { credential: tok({ email_verified: false }) })).s === 401, 'unverified');
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
ok((await api('POST', '/auth/google', { credential: tok({}, other) })).s === 401, 'bad signature');
ok((await api('POST', '/auth/google', { credential: 'a.b.c' })).s === 400, 'garbage');
// حساب قائم بنفس البريد: لا ربط تلقائي
const reg = await api('POST', '/auth/register', { role: 'passenger', name: 'سارة محمد', phone: '01012345678', email: 'sara@gmail.com', password: 'pass123x-longpass-2026' });
r = await api('POST', '/auth/google', { credential: tok({ sub: '2002', email: 'sara@gmail.com' }) }); ok(r.s === 409, 'no auto link ' + r.s);
// ربط بجلسة صالحة
r = await api('POST', '/me/google', { credential: tok({ sub: '2002', email: 'sara@gmail.com' }) }, reg.j.token); ok(r.s === 200, 'link ' + r.s);
r = await api('POST', '/auth/google', { credential: tok({ sub: '2002', email: 'sara@gmail.com' }) }); ok(r.s === 200 && r.j.user.id === reg.j.user.id, 'login after link');
r = await api('POST', '/me/google', { credential: tok({ sub: '1001' }) }, reg.j.token); ok(r.s === 400, 'sub of another account refused');
// كلمة سر مؤقتة قائمة: الدخول بـ Google لا يتجاوز التغيير الإجباري (الجلسة محدودة)
db.prepare("INSERT INTO temp_cred(user_id,expires_at,issued_by,reason) VALUES(?,?,'x','اختبار')").run(reg.j.user.id, new Date(Date.now() + 3600e3).toISOString());
const gl = await api('POST', '/auth/google', { credential: tok({ sub: '2002', email: 'sara@gmail.com' }) });
ok(gl.s === 200 && gl.j.token, 'google login still returns a session');
r = await api('GET', '/settings', null, gl.j.token); ok(r.s === 403 && r.j.mustChange === true, 'google session limited while temp credential pending ' + r.s);
r = await api('POST', '/me/google/unlink', { password: 'x' }, gl.j.token); ok(r.s === 403, 'google session cannot unlink while limited ' + r.s);
r = await api('POST', '/me/google', { credential: tok({ sub: '3003', email: 'sara@gmail.com' }) }, gl.j.token); ok(r.s === 403, 'google session cannot link another identity while limited ' + r.s);
db.prepare('DELETE FROM temp_cred WHERE user_id=?').run(reg.j.user.id);
r = await api('POST', '/me/google', { credential: tok({ sub: '3003', email: 'x@gmail.com' }) }); ok(r.s === 401, 'link needs session');
// الإدارة لا تدخل بـ Google
const adm = await api('POST', '/auth/login', { identifier: '01000000000', password: 'admin-demo-123' });
// سائق: يُنشأ بحالة pending فقط، ولا يستطيع تشغيل رحلات قبل اعتماد الإدارة
const dr = await api('POST', '/auth/google', { credential: tok({ sub: '5005', email: 'drv@gmail.com', name: 'Sayed Driver' }), role: 'driver', phone: '01033334444', ...DRV });
ok(dr.s === 200 && dr.j.user.role === 'driver' && dr.j.user.status === 'pending', 'driver created pending ' + dr.s + JSON.stringify(dr.j));
// Google سائق بلا بيانات التوثيق كاملة: يُرفض ولا يُنشأ حساب
r = await api('POST', '/auth/google', { credential: tok({ sub: '9101', email: 'nodocs@gmail.com' }), role: 'driver', phone: '01090000001' }); ok(r.s === 400, 'google driver without verification data refused ' + r.s);
r = await api('POST', '/auth/google', { credential: tok({ sub: '9101', email: 'nodocs@gmail.com' }), role: 'driver', phone: '01090000001', ...DRV, documents: { identity: DRV.documents.identity, license: DRV.documents.license, vehicle: DRV.documents.vehicle } }); ok(r.s === 400 && /ضهر/.test(r.j.error), 'google driver without ID back refused: ' + r.j.error);
r = await api('POST', '/auth/google', { credential: tok({ sub: '9101', email: 'nodocs@gmail.com' }) }); ok(r.s === 200 && r.j.needsProfile && !r.j.token, 'no account was created by the refused attempts');
r = await api('POST', '/auth/google', { credential: tok({ sub: '5005', email: 'drv@gmail.com' }) }); ok(r.s === 200 && !r.j.created && r.j.user.role === 'driver', 'driver google login');
r = await api('POST', '/trips', { from: 'x', to: 'y' }, dr.j.token); ok(r.s === 403 || r.s === 400 || r.s === 401, 'pending driver cannot publish ' + r.s);
// سائق قائم يربط Google بعد الدخول بكلمة السر؛ الدور والحالة لا يتغيران
const ex = await api('POST', '/auth/driver/apply', { ...DRV, name: 'Old Driver Real', phone: '01055556666', password: 'driverpw1-longpass-2026' });
const exl = await api('POST', '/auth/login', { identifier: '01055556666', password: 'driverpw1-longpass-2026' });
r = await api('POST', '/auth/google', { credential: tok({ sub: '6006', email: 'old@gmail.com' }), role: 'driver', phone: '01055556666' }); ok(r.s === 409, 'existing driver phone not auto-linked');
r = await api('POST', '/me/google', { credential: tok({ sub: '6006', email: 'old@gmail.com' }) }, exl.j.token); ok(r.s === 200, 'driver links google after password login ' + r.s);
r = await api('POST', '/auth/google', { credential: tok({ sub: '6006', email: 'old@gmail.com' }) }); ok(r.s === 200 && r.j.user.id === exl.j.user.id && r.j.user.role === 'driver' && r.j.user.status === 'pending', 'linked driver keeps role/status');
r = await api('POST', '/me/google', { credential: tok({ sub: '7007', email: 'adm@gmail.com' }) }, adm.j.token); ok(r.s === 403, 'admin cannot link google ' + r.s);
// نقل Google من حساب عميل إلى حساب سائق قائم بقرار صريح: فك الربط ثم الربط بعد الدخول بكلمة السر
const own = await api('POST', '/auth/google', { credential: tok({ sub: '8008', email: 'owner@gmail.com', name: 'Owner Person' }), role: 'passenger', phone: '01012120000' });
const own2 = await api('POST', '/auth/driver/apply', { ...DRV, name: 'Owner Driver', phone: '01074839375', password: 'drvpass99-longpass-2026' });
const ownL = await api('POST', '/auth/login', { identifier: '01074839375', password: 'drvpass99-longpass-2026' });
r = await api('POST', '/me/google', { credential: tok({ sub: '8008', email: 'owner@gmail.com' }) }, ownL.j.token); ok(r.s === 400, 'link blocked while bound to customer ' + r.s);
r = await api('POST', '/me/google/unlink', { password: '123' }, own.j.token); ok(r.s === 400, 'unlink needs password >= 6');
r = await api('POST', '/me/google/unlink', { password: 'newpass88-longpass-2026' }); ok(r.s === 401, 'unlink needs session');
r = await api('POST', '/me/google/unlink', { password: 'newpass88-longpass-2026' }, adm.j.token); ok(r.s === 403, 'admin cannot unlink');
r = await api('POST', '/me/google/unlink', { password: 'newpass88-longpass-2026' }, own.j.token); ok(r.s === 200, 'unlink ok ' + r.s);
r = await api('POST', '/auth/login', { identifier: '01012120000', password: 'newpass88-longpass-2026' }); ok(r.s === 200 && r.j.user.id === own.j.user.id, 'customer still logs in with phone+new password');
r = await api('POST', '/me/google/unlink', { password: 'newpass88-longpass-2026' }, own.j.token); ok(r.s === 400, 'second unlink refused');
r = await api('POST', '/me/google', { credential: tok({ sub: '8008', email: 'owner@gmail.com' }) }, ownL.j.token); ok(r.s === 200, 'driver links after unlink ' + r.s);
r = await api('POST', '/auth/google', { credential: tok({ sub: '8008', email: 'owner@gmail.com' }) }); ok(r.s === 200 && r.j.user.id === ownL.j.user.id && r.j.user.role === 'driver', 'google now opens the driver');
ok((await api('GET', '/me', null, own.j.token)).j.id === own.j.user.id, 'customer record preserved');
// حساب بهاتف مؤقت لا يستطيع فك الربط (يُقفل)
db.prepare("INSERT INTO users(id,role,name,phone,email,password_hash,method,status) VALUES('Pleg','passenger','Legacy G','g-77','leg@gmail.com','x','فودافون كاش','active')").run();
db.prepare("INSERT INTO google_identities(sub,user_id,email) VALUES('9999','Pleg','leg@gmail.com')").run();
r = await api('POST', '/auth/google', { credential: tok({ sub: '9999', email: 'leg@gmail.com' }) }); ok(r.s === 200 && r.j.user.id === 'Pleg', 'legacy google login');
r = await api('POST', '/me/google/unlink', { password: 'newpass88-longpass-2026' }, r.j.token); ok(r.s === 400, 'placeholder-phone account cannot unlink');
r = await api('POST', '/push/test', { delay: 5 }, ownL.j.token); ok(r.s === 404, 'push test route removed from production');
console.log(pass + ' passed, ' + fail + ' failed'); server.close(); process.exit(fail ? 1 : 0);
