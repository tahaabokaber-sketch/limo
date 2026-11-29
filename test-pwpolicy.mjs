// سياسة كلمات السر الجديدة (١٥ حرفاً، بلا قواعد تركيب، مسافات مسموحة) ولا تمس الدخول بحسابات قديمة (بيانات اصطناعية محلية)
import { createServer, seedAdmin } from './app/server.mjs';
import { hash } from './app/core.mjs';
let passed = 0, failed = 0; const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
process.env.MEAD_TRUST_PROXY = '1';
const { server, db } = createServer(':memory:'); seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api'; let ip = 1;
const call = async (m, p, body, tok) => { const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.2.0.' + (ip++ % 200), ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const reg = (n, phone, password) => call('POST', '/auth/register', { role: 'passenger', name: n, phone, password });
ok((await reg('راكب اختبار', '01090000001', '12345678901234')).s === 400, '14 chars refused');
ok((await reg('راكب اختبار', '01090000002', 'abcdefghijklmno')).s === 200, '15 chars accepted');
ok((await reg('راكب اختبار', '01090000003', 'صباح الخير يا مصر 2026')).s === 200, 'passphrase with spaces accepted');
ok((await reg('راكب اختبار', '01090000004', '               ')).s === 400, 'repeated characters refused');
const r1 = await reg('راكب اختبار', '01090000007', '1234567890123456'); ok(r1.s === 200, 'plain long numeric accepted (no composition rules)');
// حساب قديم بست خانات يدخل كما هو
const old = db.prepare("SELECT 1").get();
db.prepare("INSERT INTO users(id,role,name,phone,email,password_hash,method,status) VALUES('OLD1','passenger','قديم','01090000099','',?,'فودافون كاش','active')").run(hash('abc123'));
const lg = await call('POST', '/auth/login', { identifier: '01090000099', password: 'abc123' }); ok(lg.s === 200 && !lg.j.mustChange, 'existing 6-char account still logs in');
ok((await call('POST', '/me/password', { current: 'abc123', next: 'short-new' }, lg.j.token)).s === 400, 'change to short password refused');
ok((await call('POST', '/me/password', { current: 'abc123', next: 'a long new passphrase' }, lg.j.token)).s === 200, 'change to passphrase accepted');
ok((await call('POST', '/auth/login', { identifier: '01090000099', password: 'a long new passphrase' })).s === 200, 'passphrase with spaces logs in (not trimmed)');
console.log(passed + ' passed, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
