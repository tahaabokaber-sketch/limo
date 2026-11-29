// استرجاع كلمة السر: بوابة القناة، الكود المجزَّأ، المحاولات، الانتهاء، التبريد، وعدم كشف الحسابات. بيانات اصطناعية محلية فقط.
import { createServer, seedAdmin } from './app/server.mjs';
import { configureSender } from './app/recovery.mjs';
let pass = 0, fail = 0;
const ok = (c, n) => { c ? pass++ : (fail++, console.log('FAIL: ' + n)); };
const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'long-test-admin-pass');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';
const call = (m, p, body, token) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})), raw: null }));
const reg = (phone, name = 'مستخدم اختبار', email = '') => call('POST', '/auth/register', { role: 'passenger', name, phone, password: 'oldpass1-longpass-2026', ...(email ? { email } : {}) });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 1) دون قناة: معطّل صراحة، لا كود، لا نجاح مصطنع
let r = await call('GET', '/auth/recover/status'); ok(r.s === 200 && r.j.enabled === false, 'status reports disabled without channel');
const u1 = (await reg('01011110001', 'عميل أول', 'a1@example.com')).j;
r = await call('POST', '/auth/recover', { identifier: '01011110001' }); ok(r.s === 503 && !r.j.sent && !r.j.dev_code, 'disabled: 503, no sent flag, no code');
ok(db.prepare('SELECT COUNT(*) n FROM recovery_codes').get().n === 0, 'disabled: no code row created');
r = await call('POST', '/auth/reset', { identifier: '01011110001', code: '000000', password: 'newpass1-longpass-2026' }); ok(r.s === 400, 'disabled: reset with a guess rejected');

// 2) بقناة تسليم تجريبية في الذاكرة
const sent = []; let failNext = false;
configureSender(async p => { if (failNext) { failNext = false; throw new Error('provider down'); } sent.push(p); });
r = await call('GET', '/auth/recover/status'); ok(r.j.enabled === true, 'status reports enabled when a channel is configured');
const u2 = (await reg('01011110002', 'عميل ثاني')).j;
const known = await call('POST', '/auth/recover', { identifier: '01011110002' });
const unknown = await call('POST', '/auth/recover', { identifier: '01099990000' });
ok(known.s === 200 && unknown.s === 200 && JSON.stringify(known.j) === JSON.stringify(unknown.j) && known.j.sent === true && !('dev_code' in known.j), 'identical reply for known and unknown phone, no code in reply');
await sleep(50);
ok(sent.length === 1 && sent[0].to === '01011110002' && /^\d{6}$/.test(sent[0].code), 'one 6-digit code delivered, only to the registered phone');
const row = db.prepare('SELECT * FROM recovery_codes WHERE user_id=?').get(u2.user.id);
ok(row && row.code === '' && row.code_hash && row.salt && !JSON.stringify(row).includes(sent[0].code), 'code stored hashed, plaintext absent from row');
ok((await call('POST', '/auth/recover', { identifier: '01011110002' })).s === 200 && (await sleep(50), sent.length === 1), 'second request inside cooldown sends nothing');
// email is not a recovery identifier (unverified)
await call('POST', '/auth/recover', { identifier: 'a1@example.com' }); await sleep(50);
ok(sent.length === 1 && db.prepare('SELECT COUNT(*) n FROM recovery_codes').get().n === 1, 'unverified email identifier issues no code');

// 3) محاولات خاطئة: 5 ثم يُلغى الكود حتى لو صحيح
const good = sent[0].code, wrong = good === '123456' ? '654321' : '123456';
for (let i = 0; i < 4; i++) { r = await call('POST', '/auth/reset', { identifier: '01011110002', code: wrong, password: 'newpass1-longpass-2026' }); ok(r.s === 400, 'wrong code ' + (i + 1) + ' rejected'); }
ok(db.prepare('SELECT attempts n FROM recovery_codes WHERE user_id=?').get(u2.user.id).n === 4, 'failed attempts counted');
r = await call('POST', '/auth/reset', { identifier: '01011110002', code: wrong, password: 'newpass1-longpass-2026' }); ok(r.s === 400, 'fifth wrong rejected');
ok(db.prepare('SELECT COUNT(*) n FROM recovery_codes WHERE user_id=?').get(u2.user.id).n === 0, 'code burned after 5 failures');
r = await call('POST', '/auth/reset', { identifier: '01011110002', code: good, password: 'newpass1-longpass-2026' }); ok(r.s === 400, 'correct code rejected after burn');
ok((await call('POST', '/auth/login', { identifier: '01011110002', password: 'oldpass1-longpass-2026' })).s === 200, 'old password still works after failed resets');

// 4) نجاح: كلمة جديدة، الجلسات القديمة تسقط، الكود لا يعاد استخدامه
db.prepare('UPDATE recovery_codes SET last_sent_at=NULL,window_start=NULL').run();
await call('POST', '/auth/recover', { identifier: '01011110002' }); await sleep(50);
const c2 = sent[sent.length - 1].code;
const oldTok = (await call('POST', '/auth/login', { identifier: '01011110002', password: 'oldpass1-longpass-2026' })).j.token;
r = await call('POST', '/auth/reset', { identifier: '01011110002', code: c2, password: 'abc' }); ok(r.s === 400, 'short new password rejected');
ok(db.prepare('SELECT COUNT(*) n FROM recovery_codes WHERE user_id=?').get(u2.user.id).n === 1, 'weak-password rejection does not consume the code');
r = await call('POST', '/auth/reset', { identifier: '01011110002', code: c2, password: 'newpass1-longpass-2026' }); ok(r.s === 200 && r.j.ok === true && !('password' in r.j), 'reset succeeds and returns no password');
ok((await call('GET', '/me', null, oldTok)).s === 401, 'old sessions revoked');
ok((await call('POST', '/auth/login', { identifier: '01011110002', password: 'newpass1-longpass-2026' })).s === 200 && (await call('POST', '/auth/login', { identifier: '01011110002', password: 'oldpass1-longpass-2026' })).s === 401, 'new password works, old one does not');
r = await call('POST', '/auth/reset', { identifier: '01011110002', code: c2, password: 'another1-longpass-2026' }); ok(r.s === 400, 'code cannot be reused');

// 5) انتهاء الصلاحية
await call('POST', '/auth/recover', { identifier: '01011110002' }); await sleep(50);
const c3 = sent[sent.length - 1].code;
db.prepare('UPDATE recovery_codes SET created_at=? WHERE user_id=?').run(new Date(Date.now() - 11 * 60_000).toISOString(), u2.user.id);
r = await call('POST', '/auth/reset', { identifier: '01011110002', code: c3, password: 'newpass2-longpass-2026' }); ok(r.s === 400, 'expired code (11 min) rejected');

// 6) سقف الإرسال في الساعة
const u3 = (await reg('01011110003', 'عميل ثالث')).j; let n0 = sent.length;
for (let i = 0; i < 8; i++) { db.prepare('UPDATE recovery_codes SET last_sent_at=? WHERE user_id=?').run(new Date(Date.now() - 2 * 60_000).toISOString(), u3.user.id); await call('POST', '/auth/recover', { identifier: '01011110003' }); await sleep(30); }
ok(sent.length - n0 === 5, 'at most 5 codes per hour per account (got ' + (sent.length - n0) + ')');

// 7) حساب محظور لا يستلم كوداً، وفشل المزوّد لا يغيّر الرد ولا يكشف الكود
const u4 = (await reg('01011110004', 'عميل رابع')).j; db.prepare("UPDATE users SET status='blocked' WHERE id=?").run(u4.user.id); n0 = sent.length;
r = await call('POST', '/auth/recover', { identifier: '01011110004' }); await sleep(50); ok(r.s === 200 && sent.length === n0, 'blocked account: same reply, no code sent');
const u5 = (await reg('01011110005', 'عميل خامس')).j; failNext = true;
const origErr = console.error; let logged = ''; console.error = (...a) => { logged += a.join(' '); };
r = await call('POST', '/auth/recover', { identifier: '01011110005' }); await sleep(80); console.error = origErr;
ok(r.s === 200 && r.j.sent === true && !/\d{6}/.test(logged), 'provider failure: same reply, nothing logged with a code');

// 8) لا إشعار ولا كود يظهر في أي رد، وبدون جلسة
ok(db.prepare("SELECT COUNT(*) n FROM recovery_codes WHERE code!=''").get().n === 0, 'no plaintext code in any row');
console.log(pass + ' passed, ' + fail + ' failed'); server.close(); process.exit(fail ? 1 : 0);
