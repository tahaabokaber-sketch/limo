// تغطية شاملة لكل زرار في الموقع (وضع الخادم): كل ضغطة لها أثر ملحوظ — توست، تغيير في الخادم، مودال، أو رسالة خطأ مسماة
import { DRV } from '../test-docs.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';

const PORT = 8797;
for(const suffix of ['', '-wal', '-shm'])rmSync('/tmp/mead-tripform.db'+suffix,{force:true});
const server = spawn('node', ['../app/server.mjs'], {
  env: { ...process.env, PORT: String(PORT), MEAD_DB: '/tmp/mead-tripform.db', MEAD_DEMO: '1', MEAD_ADMIN_PHONE: '01000000000', MEAD_ADMIN_PASSWORD: 'admin-demo-123', MEAD_STATIC: process.cwd() + '/dist' },
  stdio: 'pipe',
});
process.on('exit',()=>server.kill());
await new Promise(r => setTimeout(r, 900));
const base = `http://localhost:${PORT}`;
const api = (m, p, { token, body } = {}) => fetch(base + '/api' + p, {
  method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
const trips = async (token) => (await api('GET', '/trips', { token })).json.trips || [];
const users = async () => (await api('GET', '/admin/users', { token: adminTok })).json.users || [];
const bookingsAdm = async () => (await api('GET', '/bookings', { token: adminTok })).json.bookings || [];

let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const sleep = ms => new Promise(r => setTimeout(r, Math.max(150,ms*0.55)));
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
writeFileSync('/tmp/btn-receipt.png', Buffer.from(PNG_B64, 'base64'));

// ── تجهيز بيانات عبر الـ API ──

const adminTok = (await api('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const mkDrv = async (name, phone) => { const u = (await api('POST', '/auth/driver/apply', { body: { ...DRV, name, phone, password: 'driver1x-longpass-2026' } })).json.user; await api('POST', `/admin/drivers/${u.id}/status`, { token: adminTok, body: { status: 'approved' } }); return (await api('POST', '/auth/login', { body: { identifier: phone, password: 'driver1x-longpass-2026' } })).json; };
const A = await mkDrv('سائق أول للتجربة', '01033333333');
const B = await mkDrv('سائق ثان للتجربة', '01044444444');
const tm = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const mk = (tok, time, end) => api('POST', '/trips', { token: tok, body: { from: 'جهينة', to: 'الكوامل', date: tm, time, end } });
const a1 = (await mk(A.token, '08:00', '09:00')).json.trips[0];
ok((await mk(B.token, '08:00', '09:00')).status === 200, 'driver B same slot ok');
// نصف الحالات: ملغاة لا تمنع، منتهية تمنع
const c1 = (await mk(A.token, '20:00', '21:00')).json.trips[0];
console.log('cancel route test');
for (const act of ['cancel']) { const r1 = await api('POST', `/trips/${c1.id}/${act}`, { token: A.token, body: {} }); ok(r1.status === 403, 'driver cancel refused'); const r = await api('POST', `/trips/${c1.id}/${act}`, { token: adminTok, body: {} }); console.log(act, r.status, JSON.stringify(r.json).slice(0,80)); }
const again = await mk(A.token, '20:30', '21:30'); console.log('after cancel same-driver overlap status', again.status);
ok(again.status === 200, 'cancelled trip does not block');
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const clickByText = (p, re, sel = 'button') => p.evaluate(([reS, sel]) => { const r = new RegExp(reS); const b = [...document.querySelectorAll(sel)].find(x => !x.disabled && r.test(x.textContent.trim())); if (b) { b.click(); return true; } return false; }, [re.source, sel]);
const field = async (p, label, value) => p.evaluate(([l, v]) => {
  const f = [...document.querySelectorAll('.mead-field')].find(x => x.querySelector('span')?.textContent.includes(l));
  const tw = f?.querySelector('.mead-time12');
  if (tw) { const m = /^(\d+):(\d+)$/.exec(v); const h = +m[1], pm = h >= 12; const ti = tw.querySelector('input');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(ti, ((h % 12) || 12) + ':' + m[2]); ti.dispatchEvent(new Event('input', { bubbles: true }));
    [...tw.querySelectorAll('button')].find(b => b.textContent.trim() === (pm ? 'م' : 'ص')).click(); return true; }
  const inp = f?.querySelector('input,textarea,select'); if (!inp) return false;
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(inp, v); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); return true;
}, [label, value]);
const val = (p, label) => p.evaluate(l => { const f = [...document.querySelectorAll('.mead-field')].find(x => x.querySelector('span')?.textContent.includes(l)); const tw = f?.querySelector('.mead-time12'); if (tw) { const [h, m] = tw.querySelector('input').value.split(':').map(Number); const pm = [...tw.querySelectorAll('button')].find(b => b.getAttribute('aria-pressed') === 'true')?.textContent.trim() === 'م'; return String((h % 12) + (pm ? 12 : 0)).padStart(2, '0') + ':' + String(m).padStart(2, '0'); } return f?.querySelector('input')?.value; }, label);
const toastText = async p => { await sleep(900); return p.evaluate(() => document.querySelector('.mead-toast')?.textContent || ''); };
const ctx = await browser.createBrowserContext(); const p = await ctx.newPage(); await p.setViewport({ width: 390, height: 844 });
await p.goto(base, { waitUntil: 'networkidle0', timeout: 30000 });
await p.type('input[autocomplete="username"]', '01033333333'); await p.type('input[type="password"]', 'driver1x-longpass-2026');
await clickByText(p, /^دخول$/, 'form button'); await sleep(1800);
await clickByText(p, /تسجيل رحلة جديدة/); await sleep(700);
await field(p, 'تاريخ الرحلة', tm);
await field(p, 'وقت التحرك', '08:30'); await sleep(300);
const end1 = await val(p, 'وقت الوصول'); console.log('end after dep 08:30 =', end1);
ok(end1 === '09:30', 'arrival follows departure (kept 1h)');
await p.screenshot({ path: '/downloads/tripform-390.png' });
await clickByText(p, /نشر الرحلة/, '.mead-modal button');
const t1 = await toastText(p); console.log('toast1:', t1);
ok(/8:00 ص/.test(t1) && /9:00 ص/.test(t1) && /لك/.test(t1), 'clash toast names own trip');
await p.screenshot({ path: '/downloads/tripform-clash-390.png' });
await field(p, 'وقت التحرك', '12:00'); await sleep(300);
const end2 = await val(p, 'وقت الوصول'); console.log('end after dep 12:00 =', end2);
ok(end2 === '13:00', 'arrival follows again');
await clickByText(p, /نشر الرحلة/, '.mead-modal button');
const t2 = await toastText(p); console.log('toast2:', t2);
ok(/تم نشر الرحلة/.test(t2), 'non-overlapping departure publishes');
console.log(`passed ${passed} failed ${failed}`);
await browser.close(); server.kill(); process.exit(failed ? 1 : 0);
