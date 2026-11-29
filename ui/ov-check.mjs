// لقطات كاملة الطول لكل شاشة، فاتح/داكن، موبايل 390 + ديسكتوب 1280. node sshots2.mjs TAG
import { DRV } from '../test-docs.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
const TAG = process.argv[2] || 'r2', PORT = +(process.env.SKP||8812), OUT = '/downloads/sikka/r2/';
for (const s of ['', '-wal', '-shm']) rmSync('/tmp/sk-shots2-'+(process.env.SKP||8812)+'.db' + s, { force: true });
const server = spawn('node', ['../app/server.mjs'], { env: { ...process.env, PORT: String(PORT), MEAD_DB: '/tmp/sk-shots2-'+(process.env.SKP||8812)+'.db', MEAD_DEMO: '1', MEAD_ADMIN_PHONE: '01000000000', MEAD_ADMIN_PASSWORD: 'admin-demo-123', MEAD_STATIC: process.cwd() + '/dist' }, stdio: 'pipe' });
process.on('exit', () => server.kill());
await new Promise(r => setTimeout(r, 1000));
const base = `http://localhost:${PORT}`;
const api = (m, p, { token, body } = {}) => fetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const adm = (await api('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const du = (await api('POST', '/auth/driver/apply', { body: { ...DRV, name: 'أحمد محمود علي', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
await api('POST', '/auth/driver/apply', { body: { ...DRV, name: 'محمد السيد حسن', phone: '01044444444', password: 'driver2x-longpass-2026' } });
await api('POST', `/admin/drivers/${du.id}/status`, { token: adm, body: { status: 'approved' } });
const dl = (await api('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json;
await api('PATCH', '/me', { token: dl.token, body: { photo: 'data:image/png;base64,' + PNG } });
const tm = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const t1 = (await api('POST', '/trips', { token: dl.token, body: { from: 'جهينة', to: 'الكوامل', date: tm, time: '08:00', end: '09:00' } })).json.trips[0];
await api('POST', '/trips', { token: dl.token, body: { from: 'الكوامل', to: 'جهينة', date: tm, time: '14:00', end: '15:00' } });
const pl = (await api('POST', '/auth/register', { body: { role: 'passenger', name: 'سارة محمد أحمد', phone: '01077777777', password: 'pass123x-longpass-2026', method: 'فودافون كاش' } })).json;
const p2 = (await api('POST', '/auth/register', { body: { role: 'passenger', name: 'يوسف علي', phone: '01066666666', password: 'pass456x-longpass-2026', method: 'فودافون كاش' } })).json;
const book = (tok, nm, ph) => api('POST', '/bookings', { token: tok, body: { trip_id: t1.id, stop: t1.stops[0].name, seats: 1, name: nm, phone: ph, sender: ph, receipt: 'data:image/png;base64,' + PNG } });
const bk = await book(pl.token, 'سارة محمد أحمد', '01077777777');
if (bk.json.booking) await api('POST', `/bookings/${bk.json.booking.id}/review`, { token: adm, body: { status: 'approved' } });
await book(p2.token, 'يوسف علي', '01066666666');
await api('POST', '/complaints', { token: pl.token, body: { text: 'السائق اتأخر عن الميعاد شوية' } });
const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clickT = (p, re, sel = 'button') => p.evaluate(([r, sel]) => { const x = [...document.querySelectorAll(sel)].find(e => !e.disabled && new RegExp(r).test(e.textContent.trim())); if (x) { x.click(); return true } return false }, [re, sel]);
const roles = {
  passenger: ['01077777777', 'pass123x-longpass-2026', [['home'], ['booking', 'home', async p => { await clickT(p, 'احجز'); await sleep(700) }], ['tickets'], ['account'], ['account-edit', 'account', async p => { await clickT(p, '← حسابي'); await sleep(300); await clickT(p, 'تعديل الملف الشخصي'); await sleep(500) }], ['account-settings', 'account', async p => { await clickT(p, '← حسابي'); await sleep(400); await clickT(p, '^الإعدادات'); await sleep(500) }], ['support']]],
  driver: ['01033333333', 'driver1x-longpass-2026', [['home'], ['wallet'], ['account'], ['account-data', 'account', async p => { await clickT(p, 'بيانات السائق والتوثيق'); await sleep(700) }]]],
  admin: ['01000000000', 'admin-demo-123', [['home'], ['payments'], ['drivers'], ['accounts'], ['live'], ['customers'], ['customers-accounts'], ['disputes'], ['settings']]],
};
const only = process.argv[4], themes = (process.argv[3] || 'light,dark').split(',');
for (const theme of themes) for (const [role, [ph, pw, shots]] of Object.entries(roles)) for (const dev of ['m', 'd']) {
  if (only && only !== role) continue;
  const ctx = await b.createBrowserContext(); const p = await ctx.newPage();
  await p.setViewport(dev === 'm' ? { width: +(process.env.VW||390), height: 844, isMobile: true } : { width: 1280, height: 860 });
  await p.goto(base, { waitUntil: 'networkidle0' });
  if (theme === 'dark') { await p.evaluate(() => { const b = document.querySelector('.mead-theme,.mead-mobile-theme'); }); }
  await p.type('input[autocomplete="username"]', ph); await p.type('input[type="password"]', pw);
  await clickT(p, '^دخول$', 'form button'); await sleep(1800);
  if (theme === 'dark') { await p.evaluate(() => { const b = [...document.querySelectorAll('.mead-mobile-theme,.mead-theme')].find(x => x.offsetParent); b?.click(); }); await sleep(500); }
  for (const [name, sec, pre] of shots) {
    await p.evaluate(([r, s]) => { location.hash = r + '/' + s; }, [role, sec || name]); await sleep(900);
    if (pre) await pre(p);
    if (dev === 'm' && name === 'booking') { await p.setViewport({ width: +(process.env.VW||390), height: 1000, isMobile: true }); await sleep(500) } else if (dev === 'm') {
      const h = await p.evaluate(() => { const l = document.querySelector('.mead-layout'); return l ? l.scrollHeight : 800 });
      await p.setViewport({ width: +(process.env.VW||390), height: Math.min(Math.max(h + 330, 844), 4200), isMobile: true }); await sleep(500);
    }
    {const ov=await p.evaluate(()=>{const w=document.documentElement.clientWidth;const bad=[...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.right>w+1||r.left<-1)&&!e.closest('.mead-bottom-nav,.mead-modal,table,.mead-table,[class*=scroll]')}).slice(0,3).map(e=>e.className+'@'+Math.round(e.getBoundingClientRect().left)+'..'+Math.round(e.getBoundingClientRect().right));return {sw:document.documentElement.scrollWidth,bw:document.body.scrollWidth,w,bad}});console.log('OV',theme,role,dev,name,JSON.stringify(ov))}
    if (process.env.CHK) { const bad = await p.evaluate(() => { const out=[]; const pr=c=>{const m=c.match(/[\d.]+/g).map(Number);return [m[0],m[1],m[2],m[3]===undefined?1:m[3]]}; const L=a=>{const f=v=>{v/=255;return v<=.03928?v/12.92:Math.pow((v+.055)/1.055,2.4)};return .2126*f(a[0])+.7152*f(a[1])+.0722*f(a[2])}; const cr=(a,b)=>{const x=L(a),y=L(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)}; for (const e of document.querySelectorAll('button,.mead-btn,[role=button]')) { if(!e.offsetParent) continue; const cs=getComputedStyle(e); let bg=pr(cs.backgroundColor); const bi=cs.backgroundImage; if(bi.includes('gradient')){const ms=[...bi.matchAll(/rgb\([^)]*\)/g)].map(m=>pr(m[0])); if(!ms.length) continue; let worst=0; for(const g of ms){const c=cr(pr(cs.color),g); if(!worst||c<worst)worst=c} if(worst<4.5) out.push((e.textContent||'').trim().slice(0,24)+' grad '+worst.toFixed(2)); continue} if(bg[3]<0.9) continue; const c=cr(pr(cs.color),bg); if(c<4.5) out.push((e.textContent||'').trim().slice(0,24)+' '+c.toFixed(2)); } return out }); console.log('CHK',theme,role,dev,name,JSON.stringify(bad)); }
    if (dev === 'm') await p.setViewport({ width: +(process.env.VW||390), height: 844, isMobile: true });
    await p.evaluate(() => { const c = document.querySelector('.mead-modal button[aria-label="إغلاق"]'); c?.click(); });
  }
  await ctx.close();
}
await b.close(); server.kill(); console.log('done');
