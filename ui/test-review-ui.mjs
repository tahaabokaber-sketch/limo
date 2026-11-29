// واجهة مراجعة الإيصال والمستندات: خادم محلي وبيانات تركيبية فقط، الأدمن يكتب القراءة بيده
import { DRV } from '../test-docs.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const PORT = 8798; for (const s of ['', '-wal', '-shm']) rmSync('/tmp/mead-rev.db' + s, { force: true });
const srv = spawn('node', ['../app/server.mjs'], { env: { ...process.env, PORT: String(PORT), MEAD_DB: '/tmp/mead-rev.db', MEAD_DEMO: '1', MEAD_ADMIN_PHONE: '01000000000', MEAD_ADMIN_PASSWORD: 'admin-demo-123', MEAD_STATIC: process.cwd() + '/dist' }, stdio: 'ignore' });
process.on('exit', () => srv.kill());
await new Promise(r => setTimeout(r, 900));
const base = `http://localhost:${PORT}`;
const api = (m, p, { token, body } = {}) => fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : (fail++, console.log('FAIL: ' + n)); };
const adm = (await api('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const d = (await api('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق تركيبي', phone: '01033333398', password: 'driver1x-longpass-2026' } })).json.user;
await api('POST', `/admin/drivers/${d.id}/status`, { token: adm, body: { status: 'approved' } });
const dl = (await api('POST', '/auth/login', { body: { identifier: '01033333398', password: 'driver1x-longpass-2026' } })).json;
const tm = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const trip = (await api('POST', '/trips', { token: dl.token, body: { from: 'جهينة', to: 'الكوامل', date: tm, time: '08:00', end: '09:00' } })).json.trips[0];
for (const [n, ph, snd] of [['راكب تركيبي ١', '01077777781', '01077777781'], ['راكب تركيبي ٢', '01077777782', '']]) {
  const pl = (await api('POST', '/auth/register', { body: { role: 'passenger', name: n, phone: ph, password: 'pass123x-longpass-2026', method: 'فودافون كاش' } })).json;
  await api('POST', '/bookings', { token: pl.token, body: { trip_id: trip.id, stop: trip.stops[0].name, seats: 1, name: n, phone: ph, sender: snd, receipt: PNG } });
}
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const p = await b.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
const click = (re, scope = 'button') => p.evaluate((src, scope) => { const x = [...document.querySelectorAll(scope)].find(x => new RegExp(src).test(x.textContent.trim())); if (x) { x.click(); return true; } return false; }, re.source, scope);
const txt = () => p.evaluate(() => document.body.innerText);
await p.setViewport({ width: 1280, height: 900 });
await p.goto(base, { waitUntil: 'networkidle0' });
await p.type('input[autocomplete="username"]', '01000000000'); await p.type('input[type="password"]', 'admin-demo-123');
await click(/^دخول$/, 'form button'); await sleep(1800);
const labels = await p.evaluate(() => [...document.querySelectorAll('.mead-sidebar button, .mead-sidebar a, nav button, nav a')].map(x => x.textContent.trim()));
const pay = labels.findIndex(l => /مدفوعات|الدفع/.test(l));
ok(pay >= 0, 'payments nav found: ' + labels.join('|'));
await p.evaluate(i => [...document.querySelectorAll('.mead-sidebar button, .mead-sidebar a, nav button, nav a')][i]?.click(), pay); await sleep(1500);
let t = await txt();
ok(/فرز المراجعة|كل المعلّقة/.test(t) && /فيها تنبيه/.test(t), 'queue bar visible');
ok(await click(/^فيها تنبيه/), 'flag filter clickable'); await sleep(800);
t = await txt(); ok(/احتمال صورة مكررة/.test(t), 'possible-duplicate chip in queue');
await p.screenshot({ path: '/downloads/review-queue-1280.png' });
// فتح لوحة المراجعة
const btns = await p.evaluate(() => [...document.querySelectorAll('button')].filter(x => /^مراجعة وتنبيهات/.test(x.textContent.trim())).length);
ok(btns === 2, 'review button per pending booking (' + btns + ')');
ok(await click(/^مراجعة وتنبيهات/), 'open panel'); await sleep(900);
t = await txt();
ok(/ليست دليلاً على وصول المال/.test(t) && /القراءة الآلية غير مفعّلة/.test(t), 'honest banner');
ok(/لم تسجّل أي قراءة بعد/.test(t), 'no fabricated reading');
ok(/نفس صورة الإيصال مرفوعة في حجز آخر/.test(t), 'duplicate warning shown');
ok(/المبلغ المتوقع/.test(t) && /35 جنيه/.test(t), 'expected amount raw');
await p.screenshot({ path: '/downloads/review-panel-initial-1280.png' });
// الأدمن يكتب قراءة مبلغ مختلف
await p.select('.mead-review-add select', 'amount');
await p.type('.mead-review-add input:not([type])', '40');
ok(await click(/^سجّل القراءة/), 'add reading'); await sleep(900);
t = await txt(); ok(/كتبه الأدمن بيده/.test(t) && /يختلف عن المتوقع/.test(t), 'suggestion with provenance + mismatch flag');
await p.screenshot({ path: '/downloads/review-panel-suggestion-1280.png' });
// تصحيح
ok(await click(/^تصحيح$/), 'correct'); await sleep(300);
await p.evaluate(() => { const i = document.querySelector('.mead-review .mead-actions input'); i.focus(); i.select(); });
await p.keyboard.type('35'); ok(await click(/^حفظ التصحيح/), 'save correction'); await sleep(900);
t = await txt(); ok(/صحّحته/.test(t) && !/يختلف عن المتوقع/.test(t), 'corrected, mismatch cleared');
// حالة الحجز لم تتغير
const bk = (await api('GET', '/bookings', { token: adm })).json.bookings;
ok(bk.every(x => x.status === 'pending'), 'bookings still pending');
await p.screenshot({ path: '/downloads/review-panel-corrected-1280.png' });
// جوال 390
await p.setViewport({ width: 390, height: 844 }); await sleep(500);
await p.screenshot({ path: '/downloads/review-panel-corrected-390.png' });
ok(await p.evaluate(() => document.documentElement.scrollWidth <= 392), 'no horizontal overflow at 390');
ok(errs.length === 0, 'no page errors ' + errs.join(';'));
console.log(`review-ui: ${pass} passed, ${fail} failed`); await b.close(); process.exit(fail ? 1 : 0);
