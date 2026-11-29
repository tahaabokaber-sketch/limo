// اختبارات الإطلاق: رؤوس الأمان، الملفات الثابتة، إساءة المدخلات، الجلسات، والتخزين الدائم (فشل واسترجاع)
process.env.MEAD_DEMO = '1';
process.env.MEAD_STATIC = new URL('./app/public', import.meta.url).pathname;
import { createServer, seedAdmin } from './app/server.mjs';
import { openDurable } from './app/durable.mjs';
import { openDb } from './app/db.mjs';
import { rmSync } from 'node:fs';
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); };
const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const origin = 'http://127.0.0.1:' + server.address().port;
const call = (m, p, { token, body, raw, headers } = {}) => fetch(origin + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers }, body: raw ?? (body ? JSON.stringify(body) : undefined) }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})), h: r.headers }));
// رؤوس وطرق ثابتة
for (const [m, p] of [['GET', '/'], ['HEAD', '/'], ['GET', '/api/settings'], ['GET', '/nope']]) {
  const r = await fetch(origin + p, { method: m });
  ok(r.headers.get('x-frame-options') === 'DENY' && r.headers.get('x-content-type-options') === 'nosniff' && /default-src 'self'/.test(r.headers.get('content-security-policy') || ''), m + ' ' + p + ' carries security headers');
}
ok((await fetch(origin + '/', { method: 'HEAD' })).status === 200, 'HEAD / returns 200');
for (const p of ['/../app/server.mjs', '/%2e%2e/app/server.mjs', '/..%2fapp%2fserver.mjs', '/assets/../../app/server.mjs', '/%2e%2e%2f%2e%2e%2fetc/passwd', '/\\..\\app\\server.mjs']) {
  const r = await fetch(origin + p), t = await r.text();
  ok(!/createServer|import /.test(t) || /<div id="root">/.test(t), 'no traversal: ' + p);
}
ok((await fetch(origin + '/sw.js')).headers.get('content-type').startsWith('text/javascript'), 'sw.js served as javascript');
// إساءة المدخلات
ok((await call('POST', '/auth/login', { raw: '{bad json' })).status === 400, 'malformed JSON -> 400');
ok((await call('POST', '/auth/login', { raw: '"str"' })).status < 500, 'non-object JSON body is not a 500');
ok((await call('POST', '/auth/login', { raw: '[]' })).status < 500, 'array JSON body is not a 500');
ok((await call('POST', '/auth/login', { raw: 'null' })).status < 500, 'null JSON body is not a 500');
ok((await call('POST', '/auth/login', { body: { identifier: { $ne: 1 }, password: ['x'] } })).status < 500, 'object-typed credentials not a 500');
ok((await call('POST', '/auth/register', { raw: JSON.stringify({ role: 'passenger', name: 'x'.repeat(5 * 1024 * 1024), phone: '01000000000', password: 'zxcv-5678-ok-longpass-2026' }) })).status === 413, 'oversized body -> 413');
ok((await call('POST', '/auth/register', { body: { role: 'admin', name: 'مخترق ما', phone: '01000000001', password: 'zxcv-5678-ok-longpass-2026' } })).status >= 400, 'cannot self-register as admin');
const P = await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب اول', phone: '01012345678', password: 'zxcv-5678-ok-longpass-2026', method: 'فودافون كاش' } });
ok(P.status === 200 && P.json.token, 'passenger registers');
ok((await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب ثاني', phone: '01012345678', password: 'zxcv-5678-ok-longpass-2026', method: 'فودافون كاش' } })).status >= 400, 'duplicate phone rejected');
ok((await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب ثالث', phone: '٠١٠١٢٣٤٥٦٧٨', password: 'zxcv-5678-ok-longpass-2026', method: 'فودافون كاش' } })).status >= 400, 'Arabic-digit phone rejected');
ok(!JSON.stringify(P.json).includes('password_hash'), 'register response leaks no password hash');
// الجلسات
const me = await call('GET', '/me', { token: P.json.token });
ok(me.status === 200, 'session works');
ok((await call('GET', '/me', { token: P.json.token + 'x' })).status === 401, 'tampered token rejected');
ok((await call('GET', '/admin/users', { token: P.json.token })).status === 403, 'passenger forbidden from admin users');
ok((await call('GET', '/admin/audit', { token: P.json.token })).status === 403, 'passenger forbidden from audit');
ok((await call('GET', '/admin/users')).status === 401, 'anonymous forbidden from admin users');
const lo = await call('POST', '/auth/logout', { token: P.json.token });
ok(lo.status === 200, 'logout ok');
ok((await call('GET', '/me', { token: P.json.token })).status === 401, 'token dead after logout');
// حظر عميل: يمنع الحجز والدخول حتى بجلسة قائمة
const BP = await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب محظور', phone: '01012300000', password: 'zxcv-5678-ok-longpass-2026', method: 'فودافون كاش' } });
const ADM = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
ok((await call('POST', '/admin/users/' + BP.json.user.id + '/block', { token: ADM, body: { blocked: true } })).status === 200, 'admin blocks customer');
const afterBlock = await call('POST', '/bookings', { token: BP.json.token, body: { trip_id: 'X', stop: 'x', seats: 1, name: 'راكب محظور', phone: '01012300000' } });
ok(afterBlock.status === 403, 'blocked customer with live session is refused (403): ' + afterBlock.status);
ok((await call('POST', '/auth/login', { body: { identifier: '01012300000', password: 'zxcv-5678-ok-longpass-2026' } })).status === 403, 'blocked customer cannot log in');
ok(!JSON.stringify((await call('GET', '/settings')).json).includes('hash'), 'settings public leaks nothing sensitive');
server.close();
// التخزين الدائم: استرجاع من لقطة + سجل، وفشل الحفظ لا يُظهر نجاحاً
class Fake {
  constructor() { this.snap = null; this.j = []; this.failing = false; }
  async init() {}
  async getSnapMeta() { return this.snap ? { id: 1, seq: this.snap.seq, parts: 1 } : null; }
  async readSnap() { return this.snap.bytes; }
  async readJournal(after) { return this.j.filter(e => e.seq > after); }
  async appendJournal(seq, data) { if (this.failing) throw new Error('store down'); this.j.push({ seq, data: Buffer.from(data) }); }
  async writeSnapshot(seq, bytes) { this.snap = { seq, bytes: Buffer.from(bytes) }; this.j = this.j.filter(e => e.seq > seq); }
}
const store = new Fake();
const boot = { schema: d => openDb(null, d), open: d => openDb(null, d) };
const realExit = process.exit; let exited = false; process.exit = () => { exited = true; };
const d1 = await openDurable(store, '/tmp/mead-test-live.db', boot);
const s1 = createServer(null, d1);
seedAdmin(d1.db, '01000000000', 'admin-demo-123'); await d1.commit();
await new Promise(r => s1.server.listen(0, r));
const o1 = 'http://127.0.0.1:' + s1.server.address().port + '/api';
const c1 = (m, p, b, t) => fetch(o1 + p, { method: m, headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: b && JSON.stringify(b) }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
const R = await c1('POST', '/auth/register', { role: 'passenger', name: 'راكب دائم', phone: '01099887766', password: 'zxcv-5678-ok-longpass-2026', method: 'فودافون كاش' });
ok(R.status === 200 && store.j.length >= 1, 'durable: write journaled before reply');
await d1.compact('/tmp/mead-test-snap.db');
const R2 = await c1('POST', '/auth/register', { role: 'passenger', name: 'راكب بعد اللقطة', phone: '01077665544', password: 'zxcv-5678-ok-longpass-2026', method: 'فودافون كاش' });
ok(R2.status === 200, 'second user after snapshot');
// استرجاع في «خادم جديد»
const d2 = await openDurable(store, '/tmp/mead-test-live2.db', boot);
ok(d2.db.prepare('SELECT COUNT(*) n FROM users WHERE phone IN (?,?)').get('01099887766', '01077665544').n === 2, 'restore: snapshot + journal replay recovers both users');
ok(d2.db.prepare('SELECT COUNT(*) n FROM users WHERE role=?').get('admin').n === 1, 'restore: admin intact');
const login = await c1('POST', '/auth/login', { identifier: '01099887766', password: 'zxcv-5678-ok-longpass-2026' });
ok(login.status === 200, 'login works on the live server');
// فشل التخزين
store.failing = true;
const F = await c1('POST', '/auth/register', { role: 'passenger', name: 'راكب فاشل', phone: '01055554444', password: 'zxcv-5678-ok-longpass-2026', method: 'فودافون كاش' });
ok(F.status === 503 && !F.json.token, 'storage failure -> 503, no success claimed');
await new Promise(r => setTimeout(r, 120));
ok(exited, 'storage failure stops the process (restart restores from the store)');
const d3 = await openDurable(store, '/tmp/mead-test-live3.db', boot);
ok(d3.db.prepare('SELECT COUNT(*) n FROM users WHERE phone=?').get('01055554444').n === 0, 'restart after failure: unacknowledged write is not present');
process.exit = realExit; s1.server.close();
for (const f of ['/tmp/mead-test-live.db', '/tmp/mead-test-live2.db', '/tmp/mead-test-live3.db']) rmSync(f, { force: true });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
