// حجز في متصفح حقيقي: ضغطتان، ضياع الرد، إعادة المحاولة، إعادة تحميل الصفحة، زر «جارٍ التنفيذ». بيانات اختبار محلية فقط.
import { DRV } from '../test-docs.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';
const PORT = 8797;
for (const sfx of ['', '-wal', '-shm']) rmSync('/tmp/mead-bkui.db' + sfx, { force: true });
const server = spawn('node', ['../app/server.mjs'], { env: { ...process.env, PORT: String(PORT), MEAD_DB: '/tmp/mead-bkui.db', MEAD_DEMO: '1', MEAD_ADMIN_PHONE: '01000000000', MEAD_ADMIN_PASSWORD: 'admin-demo-123', MEAD_STATIC: process.cwd() + '/dist' }, stdio: 'pipe' });
process.on('exit', () => server.kill());
await new Promise(r => setTimeout(r, 900));
const base = `http://localhost:${PORT}`;
const api = (m, p, { token, body } = {}) => fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
let passed = 0, failed = 0; const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
writeFileSync('/tmp/bk-receipt.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
const AT = (await api('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const dr = (await api('POST', '/auth/driver/apply', { body: { ...DRV, name: 'أحمد محمود علي', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
await api('POST', `/admin/drivers/${dr.id}/status`, { token: AT, body: { status: 'approved' } });
const TD = (await api('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
const tm = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const trip = (await api('POST', '/trips', { token: TD, body: { from: 'جهينة', to: 'الكوامل', date: tm, time: '08:00', end: '09:00' } })).json.trips[0];
const PH = '01077777777';
const pass = (await api('POST', '/auth/register', { body: { role: 'passenger', name: 'سارة محمد أحمد', phone: PH, password: 'pass123x-longpass-2026', method: 'فودافون كاش' } })).json;
const mine = async () => (await api('GET', '/bookings', { token: AT })).json.bookings.filter(b => b.passenger_id === pass.user.id);
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 1280, height: 900 });
const clickByText = (re, sel = 'button') => p.evaluate(([reS, sel]) => { const b = [...document.querySelectorAll(sel)].find(x => new RegExp(reS).test(x.textContent.trim())); b?.click(); return !!b; }, [re.source, sel]);
const toastText = () => p.evaluate(() => document.querySelector('.mead-toast')?.textContent || '');
const field = (label, value) => p.evaluate(([l, v]) => { const f = [...document.querySelectorAll('.mead-field')].find(x => x.querySelector('span')?.textContent.includes(l)); const i = f?.querySelector('input,textarea,select'); if (!i) return false; Object.getOwnPropertyDescriptor(i.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(i, v); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return true; }, [label, value]);
const upload = async () => { const h = await p.evaluateHandle(() => document.querySelector('.mead-modal input[type=file]')); await h.asElement().uploadFile('/tmp/bk-receipt.png'); };
const login = async () => { await p.goto(base, { waitUntil: 'networkidle0' }); await p.type('input[autocomplete="username"]', PH); await p.type('input[type="password"]', 'pass123x-longpass-2026'); await clickByText(/^دخول$/, 'form button'); await sleep(1600); };
const openForm = async () => { await p.evaluate(() => [...document.querySelectorAll('article.mead-trip footer button')].find(x => /احجز/.test(x.textContent))?.click()); await sleep(600); await clickByText(/التالي/, '.mead-modal button'); await sleep(300); await p.screenshot({ path: '/downloads/vis-booking-step2.png' }); await clickByText(/التالي/, '.mead-modal button'); await sleep(300); await field('المحوّل منه', PH); await upload(); await sleep(400); };
const sendBtn = () => p.evaluate(() => { const b = [...document.querySelectorAll('.mead-modal button')].find(x => /إرسال الطلب|جارٍ التنفيذ/.test(x.textContent)); return b ? { text: b.textContent, disabled: b.disabled, busy: b.getAttribute('aria-busy') } : null; });
// اعتراض: delay = تأخير الرد، lost = الخادم ينفّذ ثم يضيع الرد عن المتصفح
let mode = null, posts = 0;
await p.setRequestInterception(true);
p.on('request', async req => {
  if (req.method() === 'POST' && /\/api\/bookings$/.test(req.url())) {
    posts++;
    if (mode === 'lost') { await fetch(req.url(), { method: 'POST', headers: req.headers(), body: req.postData() }); return req.abort('failed'); }
    if (mode === 'delay') { await sleep(1500); }
  }
  req.continue();
});
await login();
// 1) زر جارٍ التنفيذ + ضغطتان سريعتان = حجز واحد
mode = 'delay'; await openForm();
await p.evaluate(() => { const b = [...document.querySelectorAll('.mead-modal button')].find(x => /إرسال الطلب/.test(x.textContent)); b.click(); b.click(); });
await sleep(400); const pending = await sendBtn(); await p.evaluate(() => [...document.querySelectorAll('.mead-modal button')].find(x => /إرسال الطلب|جارٍ التنفيذ/.test(x.textContent))?.scrollIntoView({ block: 'center' })); await sleep(300); await p.screenshot({ path: '/downloads/bk-1-pending.png' });
ok(pending && pending.disabled && /جارٍ التنفيذ/.test(pending.text) && pending.busy === 'true', 'booking button shows pending state and is disabled while request is in flight: ' + JSON.stringify(pending));
await sleep(2200); mode = null;
ok(posts === 1 && (await mine()).length === 1, 'double click sent ONE request and created ONE booking (posts=' + posts + ')');
// 2) ضياع الرد: المتصفح يرى فشلاً، الخادم نفّذ
await sleep(600); mode = 'lost'; posts = 0;
await p.evaluate(() => document.querySelector('.mead-sidebar,nav')?.querySelector('button')?.click()); await sleep(500);
await p.goto(base, { waitUntil: 'networkidle0' }); await sleep(1200);
await openForm(); await clickByText(/إرسال الطلب/, '.mead-modal button'); await sleep(1500);
const t = await toastText(); await p.evaluate(() => [...document.querySelectorAll('.mead-modal button')].find(x => /إرسال الطلب|جارٍ التنفيذ/.test(x.textContent))?.scrollIntoView({ block: 'center' })); await p.screenshot({ path: '/downloads/bk-2-lost-reply-error.png' });
ok(/تأكد|القائمة/.test(t), 'lost reply -> user is told to check the list first: ' + t.slice(0, 80));
ok((await mine()).length === 2 && (await p.$('.mead-modal')) !== null, 'server saved it once (2 total), form stays open');
// 3) إعادة المحاولة بنفس البيانات من نفس النموذج = لا تكرار
mode = null; await clickByText(/إرسال الطلب/, '.mead-modal button'); await sleep(1800);
ok((await mine()).length === 2, 'retry from the same form -> still 2 bookings, no duplicate'); await p.screenshot({ path: '/downloads/bk-3-after-retry-result.png' });
ok(/تم إرسال حجزك/.test(await toastText()) || (await p.$('.mead-ticket')) !== null, 'retry shows success / ticket list');
// 4) فشل غامض ثم إعادة تحميل الصفحة ثم نفس البيانات
mode = 'lost'; await p.goto(base, { waitUntil: 'networkidle0' }); await sleep(1200);
await field('', ''); await p.evaluate(() => {});
await openForm(); await p.evaluate(() => { const i = [...document.querySelectorAll('.mead-modal .mead-field')].find(x => x.querySelector('span')?.textContent.includes('عدد'))?.querySelector('input'); });
await clickByText(/إرسال الطلب/, '.mead-modal button'); await sleep(1500);
const n3 = (await mine()).length;
await p.reload({ waitUntil: 'networkidle0' }); await sleep(1500); mode = null;
await openForm(); await clickByText(/إرسال الطلب/, '.mead-modal button'); await sleep(1800);
ok(n3 === 3 && (await mine()).length === 3, 'ambiguous failure, page reload, same data again -> no duplicate (saved ' + n3 + ' then ' + (await mine()).length + ')');
// 5) بعد رد نهائي ناجح، حجز متعمَّد جديد = حجز جديد
await p.goto(base, { waitUntil: 'networkidle0' }); await sleep(1200);
await openForm(); await clickByText(/إرسال الطلب/, '.mead-modal button'); await sleep(1800);
ok((await mine()).length === 4, 'a new deliberate booking after success is a separate booking (4)');
await browser.close();
console.log(passed + ' passed, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
