// تسجيل سائق جديد من واجهة الموبايل (٣٩٠px) بصور كبيرة حقيقية الحجم (ضوضاء اصطناعية، ليست مستندات حقيقية)
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync, statSync } from 'node:fs';
const PORT = 8799, DB = '/tmp/mead-signup.db';
for (const s of ['', '-wal', '-shm']) rmSync(DB + s, { force: true });
const server = spawn('node', ['../app/server.mjs'], { env: { ...process.env, PORT: String(PORT), MEAD_DB: DB, MEAD_DEMO: '1', MEAD_ADMIN_PHONE: '01000000000', MEAD_ADMIN_PASSWORD: 'admin-demo-123', MEAD_STATIC: process.cwd() + '/dist' }, stdio: 'pipe' });
process.on('exit', () => server.kill());
await new Promise(r => setTimeout(r, 900));
const base = `http://localhost:${PORT}`;
const api = (m, p, { token, body } = {}) => fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
let passed = 0, failed = 0; const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
const errors = []; p.on('pageerror', e => errors.push(e.message)); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await p.goto(base, { waitUntil: 'networkidle0', timeout: 30000 });
const click = async txt => { const h = await p.evaluateHandle(t => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t)), txt); await h.asElement().click(); await new Promise(r => setTimeout(r, 250)); };
const body = () => p.evaluate(() => document.body.innerText);
const type = async (sel, v) => { await p.click(sel); await p.type(sel, v); };
await click('حساب جديد'); await click('سائق');
const inputs = await p.$$('.mead-login-card input:not([type=file])');
ok(inputs.length >= 5, 'driver registration shows name, phone, password, car and plate fields: ' + inputs.length);
const t = await body();
ok(/صورة الوش/.test(t) && /صورة الضهر/.test(t) && /رخصة/.test(t) && /صورة السيارة/.test(t) && /صورتك الشخصية/.test(t), 'all five uploads are on the registration form');
ok(/١٥ ميجابايت/.test(t), 'form states the 15MB limit');
ok((await p.$$('input[type=file]')).length === 5, 'five file inputs');
// الحقول النصية بالترتيب: الاسم، الموبايل (tel)، السيارة، اللوحة، كلمة السر
const setv = async (sel, idx, v) => { const els = await p.$$(sel); await els[idx].click({ clickCount: 3 }); await els[idx].type(v); };
await setv('.mead-login-card input:not([type=file]):not([type=tel]):not([type=password])', 0, 'سائق تجربة كامل');
await setv('.mead-login-card input[type=tel]', 0, '01066667777');
await setv('.mead-login-card input:not([type=file]):not([type=tel]):not([type=password])', 1, 'هاي إيس بيضاء');
await setv('.mead-login-card input:not([type=file]):not([type=tel]):not([type=password])', 2, 'س ع د 1234');
await setv('.mead-login-card input[type=password]', 0, 'driver1x-longpass-2026');
const files = await p.$$('input[type=file]');
// صورة أكبر من ١٥MB (PNG ١٦٫٥MB) ترفضها الواجهة برسالة واضحة
await files[0].uploadFile('/tmp/imgs/big.png'); await new Promise(r => setTimeout(r, 1200));
ok(/أكبر من ١٥ ميجابايت/.test(await body()), 'a 16.5MB image is refused with a clear message');
// صور كبيرة صالحة (١٣٫٤MB و١٠MB ...) تُقبل وتُصغَّر
const t0 = Date.now();
await files[0].uploadFile('/tmp/imgs/photo.jpg'); await files[1].uploadFile('/tmp/imgs/front.jpg');
await new Promise(r => setTimeout(r, 4000));
// ننقر "إنشاء الحساب" قبل اكتمال الصور: رسالة تسمّي الناقص
await click('إنشاء الحساب');
ok(/أضف صورة ضهر البطاقة/.test(await body()), 'missing ID back is named in the error: ' + (await body()).match(/أضف[^\n]*/)?.[0]);
await files[2].uploadFile('/tmp/imgs/back.jpg'); await files[3].uploadFile('/tmp/imgs/lic.jpg'); await files[4].uploadFile('/tmp/imgs/veh.jpg');
await new Promise(r => setTimeout(r, 5000));
const previews = await p.$$eval('.mead-upload-preview', els => els.map(e => e.src.length));
ok(previews.length === 5, 'five previews shown: ' + previews.length);
console.log('info: preview data sizes (chars, after browser downscale): ' + previews.join(', '));
ok(previews.every(n => n < 2_600_000), 'every image was downscaled below the 2MB server-friendly size');
await p.setViewport({ width: 390, height: 3600, isMobile: true, hasTouch: true }); await new Promise(r => setTimeout(r, 400)); await p.screenshot({ path: '/downloads/signup-full-390.png' }); await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
ok(!/أضف صورة ضهر/.test(await body()), 'old error message cleared after fixing the data');
await click('إنشاء الحساب'); await new Promise(r => setTimeout(r, 2500));
const adminTok = (await api('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const drv = ((await api('GET', '/admin/users', { token: adminTok })).json.users || []).find(u => u.phone === '01066667777');
ok(drv && drv.role === 'driver' && drv.status === 'pending', 'driver created and pending admin review: ' + JSON.stringify(drv && { s: drv.status, car: drv.car, plate: drv.plate }));
ok(drv && drv.car === 'هاي إيس بيضاء' && drv.plate === 'س ع د 1234', 'car and plate saved');
const sizes = {};
for (const k of ['identity', 'identity_back', 'license', 'vehicle']) { const r = await fetch(base + '/api/drivers/' + drv.id + '/documents/' + k, { headers: { authorization: 'Bearer ' + adminTok } }); sizes[k] = r.status === 200 ? (await r.arrayBuffer()).byteLength : r.status; }
const ph = await fetch(base + '/api/drivers/' + drv.id + '/photo', { headers: { authorization: 'Bearer ' + adminTok } }); sizes.photo = ph.status === 200 ? (await ph.arrayBuffer()).byteLength : ph.status;
console.log('info: stored sizes (bytes): ' + JSON.stringify(sizes) + '; originals were 5.6 to 13.4MB; ' + (Date.now() - t0) + 'ms from first upload');
ok(Object.values(sizes).every(n => n > 1000), 'all five images stored and readable by admin');
ok(Object.values(sizes).every(n => n < 2 * 1024 * 1024), 'stored images are under 2MB after browser downscale');
ok(errors.filter(e => !/favicon|manifest|\/api\/(me|auth)/.test(e)).length === 0, 'no console or page errors: ' + errors.join(' | ').slice(0, 300));
console.log(passed + ' passed, ' + failed + ' failed'); await browser.close(); server.kill(); process.exit(failed ? 1 : 0);
