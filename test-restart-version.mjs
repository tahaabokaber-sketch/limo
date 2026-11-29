// عملية خادم حقيقية تُعاد تشغيلها: العميل (بنفس قاعدة store-api: لا تحديث عند أول قراءة، وتحديث عند اختلاف الرقم) يجب أن يحدّث بعد إعادة التشغيل
import { spawn } from 'node:child_process';
let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const code = `process.env.MEAD_DEMO='1';const {createServer,seedAdmin}=await import('./app/server.mjs');const {server,db}=createServer(':memory:');seedAdmin(db,'01000000000','admin-demo-123');server.listen(0,()=>console.log('PORT '+server.address().port));`;
const start = () => new Promise((res) => { const c = spawn('node', ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] }); c.stdout.on('data', d => { const m = /PORT (\d+)/.exec(d); if (m) res({ c, base: 'http://127.0.0.1:' + m[1] + '/api' }); }); });
const api = (base, m, p, token, body) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ s: r.status, j: await r.json() }));
let A = await start();
const login = async base => (await api(base, 'POST', '/auth/login', null, { identifier: '01000000000', password: 'admin-demo-123' })).j.token;
let tok = await login(A.base);
// نموذج العميل
let lastV = null, refreshes = 0;
const refresh = async (base, t) => { const v = (await api(base, 'GET', '/version', t)).j.v; refreshes++; lastV = v; };       // refresh يسجل الرقم عند البدء
const tick = async (base, t) => { const r = (await api(base, 'GET', '/version', t)).j.v; if (lastV !== null && r !== lastV) await refresh(base, t); };
await refresh(A.base, tok);                       // التحميل الأول
await tick(A.base, tok); ok(refreshes === 1, 'no refresh when version unchanged');
await api(A.base, 'POST', '/auth/register', null, { role: 'passenger', name: 'طه رزق', phone: '01011111111', password: 'pass123x-longpass-2026' });
await tick(A.base, tok); ok(refreshes === 2, 'refresh after a successful write (register bumps version)');
const vBefore = lastV;
A.c.kill(); await new Promise(r => A.c.on('exit', r));
const B = await start(); tok = await login(B.base);   // نفس العميل يستمر لكن الخادم الجديد بجلسة جديدة
const vAfter = (await api(B.base, 'GET', '/version', tok)).j.v;
ok(vAfter !== vBefore, 'version after restart differs from every earlier value');
ok(vAfter > vBefore, 'version after restart is larger (startup time based), got ' + vBefore + ' -> ' + vAfter);
await tick(B.base, tok); ok(refreshes === 3, 'client refreshes on first poll after restart');
await tick(B.base, tok); ok(refreshes === 3, 'no repeated refresh once synced');
// عميل جديد يبدأ من null: لا تحديث إضافي عند أول قراءة
lastV = null; const r0 = refreshes; await tick(B.base, tok); ok(refreshes === r0, 'client with null initial version does not refresh on first poll (initial load covers it)');
ok((await api(B.base, 'GET', '/version', null)).s === 401, '/version needs login');
B.c.kill();
console.log(passed + ' passed, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
