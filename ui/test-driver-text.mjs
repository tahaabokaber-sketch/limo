// قراءة النص بعد التصغير + رسالة HEIC + حجم الطلب الكامل (صور اصطناعية فيها نص، ليست مستندات حقيقية)
import puppeteer from 'puppeteer-core';
import { spawn, execSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
const PORT = 8798, DB = '/tmp/mead-text.db';
for (const s of ['', '-wal', '-shm']) rmSync(DB + s, { force: true });
const server = spawn('node', ['../app/server.mjs'], { env: { ...process.env, PORT: String(PORT), MEAD_DB: DB, MEAD_DEMO: '1', MEAD_ADMIN_PHONE: '01000000000', MEAD_ADMIN_PASSWORD: 'admin-demo-123', MEAD_STATIC: process.cwd() + '/../app/public' }, stdio: 'ignore' });
process.on('exit', () => server.kill());
await new Promise(r => setTimeout(r, 900));
const base = `http://localhost:${PORT}`;
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const p = await (await browser.createBrowserContext()).newPage(); await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
await p.goto(base, { waitUntil: 'networkidle0' });
const click = async t => { const h = await p.evaluateHandle(t => [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(t)), t); await h.asElement().click(); await new Promise(r => setTimeout(r, 500)); };
const body = () => p.evaluate(() => document.body.innerText);
await click('حساب جديد'); await click('سائق');
const files = await p.$$('input[type=file]');
let pass = 0, fail = 0; const ok = (c, n) => { c ? pass++ : (fail++, console.log('FAIL: ' + n)); };
// HEIC
await files[0].uploadFile('/tmp/txt/fake.heic'); await new Promise(r => setTimeout(r, 1500));
const t1 = await body(); console.log('HEIC 3MB message:', t1.match(/تعذر[^\n]*/)?.[0]);
ok(/تعذر قراءة الصورة/.test(t1) && (await p.$$('.mead-upload-preview')).length === 0, 'undecodable HEIC refused, no preview');
await files[0].uploadFile('/tmp/txt/fake-small.heic'); await new Promise(r => setTimeout(r, 1500));
ok((await p.$$('.mead-upload-preview')).length === 0, 'small undecodable heic also refused (type not allowed)');
// نص بعد التصغير
await files[0].uploadFile('/tmp/txt/t1.jpg'); await files[1].uploadFile('/tmp/txt/t2.jpg'); await files[2].uploadFile('/tmp/txt/t1.jpg'); await files[3].uploadFile('/tmp/txt/t2.jpg'); await files[4].uploadFile('/tmp/txt/t1.jpg');
await new Promise(r => setTimeout(r, 7000));
const srcs = await p.$$eval('.mead-upload-preview', els => els.map(e => e.src));
ok(srcs.length === 5, 'five previews ' + srcs.length);
let tot = 0; srcs.forEach((s, i) => { tot += s.length; writeFileSync(`/tmp/txt/out${i}.jpg`, Buffer.from(s.split(',')[1], 'base64')); });
console.log('sum of data-url chars for 5 images:', tot, '(~' + (tot / 1048576).toFixed(1) + ' MB)');
for (const i of [0, 1]) {
  const o = execSync(`tesseract /tmp/txt/out${i}.jpg - 2>/dev/null`).toString();
  console.log('OCR of downscaled', i, JSON.stringify(o.replace(/\s+/g, ' ').trim().slice(0, 140)));
  ok(/29001010100000/.test(o.replace(/\s/g, '')) && /SAMPLE/.test(o) && /ALPHA/.test(o), 'text still readable after downscale ' + i);
}
console.log(execSync('python3 -c "from PIL import Image;im=Image.open(\'/tmp/txt/out0.jpg\');print(im.size)"').toString().trim());
// حجم طلب التسجيل الفعلي
let reqLen = 0; p.on('request', r => { if (r.url().includes('/auth/driver/apply')) reqLen = (r.postData() || '').length; });
const setv = async (sel, idx, v) => { const els = await p.$$(sel); await els[idx].click({ clickCount: 3 }); await els[idx].type(v); };
const S = '.mead-login-card input:not([type=file]):not([type=tel]):not([type=password])';
await setv(S, 0, 'سائق نص'); await setv('.mead-login-card input[type=tel]', 0, '01055556666'); await setv(S, 1, 'سيارة'); await setv(S, 2, 'ا ب ج 123'); await setv('.mead-login-card input[type=password]', 0, 'driver1x-longpass-2026');
await click('إنشاء الحساب'); await new Promise(r => setTimeout(r, 3000));
console.log('actual registration request body bytes:', reqLen, '(~' + (reqLen / 1048576).toFixed(1) + ' MB) vs server cap 64 MB');
ok(reqLen > 0 && reqLen < 64 * 1048576, 'full request under 64MB');
const ad = (await (await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: '01000000000', password: 'admin-demo-123' }) })).json()).token;
const us = (await (await fetch(base + '/api/admin/users', { headers: { authorization: 'Bearer ' + ad } })).json()).users;
const u = us.find(x => x.phone === '01055556666'); ok(u && u.status === 'pending', 'created pending: ' + u?.status);
console.log(`PASS ${pass} FAIL ${fail}`); await browser.close(); process.exit(fail ? 1 : 0);
