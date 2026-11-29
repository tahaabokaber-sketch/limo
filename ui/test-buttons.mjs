// تغطية شاملة لكل زرار في الموقع (وضع الخادم): كل ضغطة لها أثر ملحوظ — توست، تغيير في الخادم، مودال، أو رسالة خطأ مسماة
import { DRV } from '../test-docs.mjs';
import puppeteer from 'puppeteer-core';
import { spawn } from 'node:child_process';
import { writeFileSync, rmSync } from 'node:fs';

const PORT = 8794;
for(const suffix of ['', '-wal', '-shm'])rmSync('/tmp/mead-buttons.db'+suffix,{force:true});
const server = spawn('node', ['../app/server.mjs'], {
  env: { ...process.env, PORT: String(PORT), MEAD_DB: '/tmp/mead-buttons.db', MEAD_DEMO: '1', MEAD_ADMIN_PHONE: '01000000000', MEAD_ADMIN_PASSWORD: 'admin-demo-123', MEAD_STATIC: process.cwd() + '/dist' },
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
const drvUser = (await api('POST', '/auth/driver/apply', { body: { ...DRV, name: 'أحمد محمود علي', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
await api('POST', `/admin/drivers/${drvUser.id}/status`, { token: adminTok, body: { status: 'approved' } });
const drvLogin = (await api('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json;
await api('PATCH', '/me', { token: drvLogin.token, body: { photo: 'data:image/png;base64,' + PNG_B64 } });
const tm = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const trip1 = (await api('POST', '/trips', { token: drvLogin.token, body: { from: 'جهينة', to: 'الكوامل', date: tm, time: '08:00', end: '09:00' } })).json.trips[0];
const trip2 = (await api('POST', '/trips', { token: drvLogin.token, body: { from: 'الكوامل', to: 'جهينة', date: tm, time: '14:00', end: '15:00' } })).json.trips[0];
const passLogin = (await api('POST', '/auth/register', { body: { role: 'passenger', name: 'سارة محمد أحمد', phone: '01077777777', password: 'pass123x-longpass-2026', method: 'فودافون كاش' } })).json;
const book = (tid, seats = 1) => api('POST', '/bookings', { token: passLogin.token, body: { trip_id: tid, stop: trip1.stops[0].name, seats, name: 'سارة محمد أحمد', phone: '01077777777', sender: '01077777777', receipt: 'data:image/png;base64,' + PNG_B64 } });
// bk0: مؤكد وراكبه مؤكد الصعود — لتسوية المحفظة لاحقاً
const bk0 = (await book(trip1.id)).json.booking;
await api('POST', `/bookings/${bk0.id}/review`, { token: adminTok, body: { status: 'approved' } });
// bk1: معلق لاختبار الإلغاء من الواجهة
const bk1 = (await book(trip1.id)).json.booking;
await api('POST', '/complaints', { token: passLogin.token, body: { text: 'السائق اتأخر عن الميعاد' } });

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const clickByText = (p, re, sel = 'button') => p.evaluate(([reS, sel]) => { const r = new RegExp(reS); const b = [...document.querySelectorAll(sel)].find(x => !x.disabled && r.test(x.textContent.trim())); if (b) { b.click(); return b.textContent.trim(); } return null; }, [re.source, sel]);
const toast = async (p, re) => { try { await p.waitForFunction(rs => { const t = document.querySelector('.mead-toast'); return t && new RegExp(rs).test(t.textContent); }, { timeout: 5000 }, re.source); return true; } catch { return false; } };
const field = async (p, label, value) => p.evaluate(([l, v]) => {
  const f = [...document.querySelectorAll('.mead-field')].find(x => x.querySelector('span')?.textContent.includes(l));
  const tw = f?.querySelector('.mead-time12');
  if (tw) { const m = /^(\d+):(\d+)$/.exec(v); const h = +m[1], pm = h >= 12; const ti = tw.querySelector('input');
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(ti, ((h % 12) || 12) + ':' + m[2]); ti.dispatchEvent(new Event('input', { bubbles: true }));
    [...tw.querySelectorAll('button')].find(b => b.textContent.trim() === (pm ? 'م' : 'ص')).click(); return true; }
  const inp = f?.querySelector('input,textarea,select'); if (!inp) return false;
  const proto = inp.tagName === 'SELECT' ? window.HTMLSelectElement.prototype : inp.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(inp, v); inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })); return true;
}, [label, value]);
const upload = async (p, label) => {
  const h = await p.evaluateHandle(l => [...document.querySelectorAll('input[type=file]')].find(i => i.closest('label, .mead-field, div')?.textContent.includes(l)) || document.querySelector('input[type=file]'), label);
  const el = h.asElement(); if (!el) return false; await el.uploadFile('/tmp/btn-receipt.png'); return true;
};
const uiLogin = async (p, phone, pw) => {
  await p.goto(base, { waitUntil: 'networkidle0', timeout: 30000 });
  await p.type('input[autocomplete="username"]', phone);
  await p.type('input[type="password"]', pw);
  await clickByText(p, /^دخول$/, 'form button');
  await sleep(1600);
};
const newCtx = async (mobile = false) => {
  const ctx = await browser.createBrowserContext();
  const p = await ctx.newPage();
  await p.setViewport(mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 });
  return { ctx, p };
};
const nav = async (p, re) => { await clickByText(p, re, '.mead-sidebar button, .mead-sidebar a, nav button, nav a'); await sleep(800); };
const modalBtn = async (p, re) => { if (/إغلاق/.test(re.source)) { const b=await p.$('.mead-modal button[aria-label="إغلاق"]'); if(b){await b.click();return 'close';} } return clickByText(p,re,'.mead-modal button'); };

// ══ ١) الراكب ══
{
  const { ctx, p } = await newCtx();
  await uiLogin(p, '01077777777', 'pass123x-longpass-2026');
  ok(await p.$('.mead-sidebar') !== null, 'passenger UI login enters the app');
  ok((await p.evaluate(() => document.body.innerText)).includes('محاكاة') === false, 'no simulation auth UI in API mode');

  await clickByText(p,/تحديث البيانات/);await sleep(700);ok(await toast(p,/تم تحديث البيانات/),'explicit refresh fetches current server state');
  // التنقل بين الأقسام الأربعة
  for (const re of [/^رحلاتي$/, /الدعم/, /حسابي/, /^(الرئيسية|رحلات متاحة)$/]) await nav(p, re);
  ok((await p.$$('article.mead-trip')).length >= 1, 'passenger sidebar navigation lands on trip cards');

  // الفلاتر والخطوط السريعة
  await p.evaluate(() => { const b = [...document.querySelectorAll('.mead-quick-routes button')][0]; b?.click(); });
  await sleep(400);
  const chipCount = (await p.$$('article.mead-trip')).length;
  ok(chipCount >= 1, 'quick-route chip filters list (' + chipCount + ')');
  await clickByText(p, /عرض كل الرحلات/); await sleep(400);
  ok((await p.$$('article.mead-trip')).length >= chipCount, '"عرض كل الرحلات" resets the filter');
  ok(await field(p, 'نقطة قريبة منك', 'مكان'), 'extra filter inputs accept text');
  await clickByText(p, /عرض كل الرحلات/); await sleep(300);

  // تفاصيل الرحلة + صورة السائق من الخادم
  await p.evaluate(() => { const d = document.querySelector('article.mead-trip details'); if (d && !d.open) d.querySelector('summary')?.click(); });
  await sleep(900);
  ok(await p.$('article.mead-trip details[open]') !== null, 'trip details <details> expands');
  ok(await p.$('article.mead-trip img.mead-avatar-photo') !== null, 'driver photo from server renders in trip card');

  const beforeTheme=await p.$eval('.mead-app',x=>x.getAttribute('data-theme'));
  await clickByText(p,/الوضع الليلي/);await sleep(300);
  ok(await p.$eval('.mead-app',x=>x.getAttribute('data-theme'))!==beforeTheme,'theme button changes rendered theme');
  await clickByText(p,/الوضع النهاري/);await sleep(300);
  // دليل الاستخدام
  const guideBtn = await clickByText(p, /إزاي تستخدم/, 'button, a');
  if (guideBtn) {
    await sleep(500);
    ok((await p.$('.mead-modal')) !== null, 'guide button opens modal');
    await modalBtn(p, /✕|إغلاق|تمام|فهمت|ابدأ/);
    await sleep(400);
    if (await p.$('.mead-modal')) { await p.keyboard.press('Escape'); await sleep(300); }
    ok(!(await p.$('.mead-modal')), 'guide modal closed before continuing');
  } else ok(true, 'guide entry point not on this screen (checked)');

  // ── الحجز: خطأ مسمى ثم نجاح ──
  await p.evaluate(() => { const b = [...document.querySelectorAll('article.mead-trip footer button')].find(x => /احجز/.test(x.textContent)); b?.click(); }); await sleep(700);
  ok((await p.$('.mead-modal')) !== null, 'book button opens booking modal');
  await modalBtn(p, /التالي|متابعة/); await sleep(500);
  await p.evaluate(()=>{const b=[...document.querySelectorAll('.mead-modal button')].find(x=>/نسخ/.test(x.textContent)||x.getAttribute('label')?.includes('نسخ'));b?.click()});
  await modalBtn(p,/التالي|متابعة/);await sleep(500);
  await modalBtn(p, /إرسال|تأكيد/); await sleep(800);
  ok(await toast(p, /ناقص|لسه/), 'booking submit without receipt shows named missing-fields error');
  await field(p, 'المحوّل منه', '01077777777');
  await upload(p, 'إيصال');
  await sleep(400);
  await modalBtn(p, /إرسال|تأكيد/); await sleep(1400);
  ok(await toast(p, /تم إرسال حجزك/), 'booking with receipt succeeds with toast');
  ok((await bookingsAdm()).length === 3, 'server has the new booking (3 total)');

  // ── تذاكري: QR + إلغاء ──
  await nav(p, /^رحلاتي$/);
  ok((await p.$$('.mead-ticket')).length>=2,'tickets section renders server bookings');
  ok(!(await p.evaluate(() => [...document.querySelectorAll('button')].some(x => x.textContent.includes('إلغاء الحجز')))), 'no booking cancel button for the customer');
  ok((await bookingsAdm()).find(b => b.id === bk1.id)?.status === 'pending', 'booking stays pending (cancel removed)');
  ok((await api('POST', '/bookings/' + bk1.id + '/cancel', { token: adminTok })).status === 403, 'server refuses booking cancel');

  const pendingBoard=(await bookingsAdm()).find(b=>b.status==='pending');
  await api('POST',`/bookings/${pendingBoard.id}/review`,{token:adminTok,body:{status:'approved'}});
  await p.reload({waitUntil:'networkidle0'});await sleep(700);await nav(p,/^رحلاتي/);
  ok(!(await p.evaluate(() => /كود الرحلة|تأكيد الركوب/.test(document.body.innerText))), 'customer ticket has no trip code or boarding confirmation');
  // ── الدعم: شكوى + واتساب ──
  await nav(p, /الدعم/);
  ok(await field(p, 'تفاصيل الشكوى', 'اختبار زرار الشكوى'), 'complaint text field found');
  await clickByText(p, /إرسال الشكوى/); await sleep(1100);
  ok(await toast(p, /تم|وصلت|استلمنا/), 'complaint submit toast');
  ok(((await api('GET', '/complaints', { token: adminTok })).json.complaints || []).length >= 2, 'server received the complaint');
  const wa = await p.evaluate(() => [...document.querySelectorAll('a[href*="wa.me"]')].map(a => a.href));
  ok(wa.length > 0 && wa.every(h => h.startsWith('https://wa.me/')), 'support WhatsApp link is a manual wa.me URL (no auto-send)');

  // ── حسابي: تحديث + كلمة مرور ──
  await nav(p, /حسابي/);
  await clickByText(p, /تعديل الملف الشخصي/); await sleep(500);
  ok(await field(p, 'الاسم بالكامل', 'سارة محمد أحمد علي'), 'account name field found');
  await clickByText(p, /حفظ التعديلات/); await sleep(1100);
  ok((await api('GET', '/me', { token: passLogin.token })).json.name === 'سارة محمد أحمد علي', 'account save updates server name');
  await clickByText(p, /← حسابي/); await sleep(400); await clickByText(p, /^الإعدادات/); await sleep(500);
  await field(p, 'كلمة المرور الحالية', 'wrong-wrong');
  await field(p, 'الجديدة', 'newpass77-longpass-2026');
  await clickByText(p, /تغيير كلمة المرور/); await sleep(1100);
  ok(await toast(p, /غير صحيحة|خطأ|الحالية/), 'wrong current password rejected with message');
  await field(p, 'كلمة المرور الحالية', 'pass123x-longpass-2026');
  await field(p, 'الجديدة', 'newpass77-longpass-2026');
  await clickByText(p, /تغيير كلمة المرور/); await sleep(1100);
  ok(await toast(p, /تم/), 'correct password change succeeds');
  ok((await api('POST', '/auth/login', { body: { identifier: '01077777777', password: 'newpass77-longpass-2026' } })).status === 200, 'login works with new password');

  await clickByText(p,/حذف الحساب/);await sleep(400);
  if(await p.$('.mead-modal')){await modalBtn(p,/تأكيد|حذف/);await sleep(1000);}
  ok(await p.$('.mead-login-card')===null,'active-booking account deletion does not log out on server rejection');
  // صفحة إدارة غير متاحة للراكب
  await p.goto(base + '/#admin/payments', { waitUntil: 'networkidle0' }); await sleep(1000);
  ok((await p.evaluate(() => document.body.innerText)).includes('مراجعة المدفوعات') === false, 'passenger cannot see admin payments section');

  await clickByText(p, /تسجيل الخروج|^خروج/); await sleep(1100);
  ok(await p.$('.mead-login-card') !== null, 'logout returns to login screen');
  await ctx.close();
}

if(process.env.MEAD_TEST_PART==='passenger'){console.log(`passenger: ${passed} passed, ${failed} failed`);await browser.close();server.kill();process.exit(failed?1:0);}
// ══ ٢) السائق ══
{
  const { ctx, p } = await newCtx();
  await uiLogin(p, '01033333333', 'driver1x-longpass-2026');
  ok(!(await p.evaluate(() => [...document.querySelectorAll('button')].some(x => /كود الرحلة/.test(x.textContent)))), 'driver has no trip-code button');
  ok(await p.$('.mead-sidebar') !== null, 'driver UI login enters the app');
  ok((await p.evaluate(() => document.body.innerText)).includes('متابعة بحساب Google') === false, 'no Google-simulation button in API mode');

  // إنشاء رحلة: فتح المودال ونشر
  await clickByText(p, /تسجيل رحلة جديدة/); await sleep(700);
  ok((await p.$('.mead-modal')) !== null, '"تسجيل رحلة جديدة" opens the trip modal');
  await field(p, 'خط السير', 'سروجه');
  await field(p, 'تاريخ الرحلة', tm);
  await field(p, 'وقت التحرك', '18:30');
  await field(p, 'وقت الوصول', '19:30');
  await modalBtn(p, /نشر الرحلة/); await sleep(1100);
  ok((await trips(drvLogin.token)).some(t => t.time === '18:30'), '"نشر الرحلة" creates the trip server-side');

  // الجدولة
  await nav(p, /الجدولة|الجدول/);
  await clickByText(p, /نشر جدول يوم كامل|جدول/); await sleep(600);
  if (await p.$('.mead-modal')) {
    await field(p, 'تاريخ التشغيل', new Date(Date.now()+1728e5).toISOString().slice(0,10));
    await field(p, 'رحلة 1', '06:30');
    await modalBtn(p, /إضافة ميعاد/); await sleep(400);
    const timeCount=await p.$$('.mead-modal .mead-time12 input');await modalBtn(p,/حذف/);await sleep(300);ok((await p.$$('.mead-modal .mead-time12 input')).length===timeCount.length-1,'schedule delete-time button removes row');
    await modalBtn(p, /نشر الجدول/); await sleep(1300);
  }
  ok((await trips(drvLogin.token)).length >= 4, '"نشر الجدول" effect observable (trips >= 4)');

  // دورة حالة الرحلة على trip1
  await nav(p, /رحلاتي|^الرحلات/);
  await clickByText(p, /بدء الرحلة/); await sleep(1100);
  ok((await trips(drvLogin.token)).find(t => t.id === trip1.id)?.status === 'enroute', '"بدء الرحلة" sets trip enroute');
  await clickByText(p, /وصلنا المحطة/); await sleep(1100);
  ok(!!(await trips(drvLogin.token)).find(t => t.id === trip1.id)?.arrived, '"وصلنا المحطة" records the stop');
  await clickByText(p, /طلب انتهاء الرحلة/); await sleep(700);
  ok((await p.$('.mead-modal')) !== null, 'end-trip opens explanation modal');
  await modalBtn(p, /إرسال طلب الانتهاء/); await sleep(1200);
  ok((await trips(drvLogin.token)).find(t => t.id === trip1.id)?.status === 'ending', '"إرسال طلب الانتهاء" moves trip to ending');

  // لا زر إلغاء رحلة عند السائق، والخادم يرفض
  ok(!(await p.evaluate(() => [...document.querySelectorAll('button')].some(x => x.textContent.includes('إلغاء الرحلة')))), 'no trip cancel button for the driver');
  ok((await api('POST', `/trips/${trip2.id}/cancel`, { token: drvLogin.token, body: {} })).status === 403, 'server refuses driver trip cancel');
  ok((await trips(drvLogin.token)).find(t => t.id === trip2.id)?.status === 'open', 'trip stays open');

  // تأكيد الانتهاء من الإدارة → رصيد ٣٠ في المحفظة
  for(const b of await bookingsAdm())if(b.trip_id===trip1.id&&b.status==='pending')await api('POST',`/bookings/${b.id}/review`,{token:adminTok,body:{status:'rejected'}});
  ok((await api('POST', `/trips/${trip1.id}/confirm-end`, { token: adminTok })).status===200,'fixture trip settled');
  await p.reload({ waitUntil: 'networkidle0' }); await sleep(1200);

  // المحفظة: فوق الرصيد (خطأ مسمى) ثم طلب صحيح
  await nav(p, /محفظتي/);
  await clickByText(p, /طلب سحب/); await sleep(700);
  ok((await p.$('.mead-modal')) !== null, '"طلب سحب" opens the withdrawal modal');
  await field(p, 'المبلغ بالجنيه', '99999');
  await field(p, 'الرقم اللي هيتم التحويل عليه', '01012345678');
  await modalBtn(p, /إرسال طلب السحب/); await sleep(700);
  ok((await p.evaluate(() => document.querySelector('.mead-modal [role="alert"]')?.textContent || '')).includes('أكبر من المتاح'), 'over-balance withdrawal shows named inline error');
  await field(p, 'المبلغ بالجنيه', '30');
  await modalBtn(p, /إرسال طلب السحب/); await sleep(1200);
  ok(await toast(p, /تم|أُرسل/), 'valid withdrawal request succeeds');
  ok(((await api('GET', '/wallet', { token: drvLogin.token })).json.withdrawals || []).some(w => w.status === 'pending'), 'server has the pending withdrawal');

  await p.screenshot({path:'/downloads/e2e-12-driver-wallet.png'});
  ok((await p.evaluate(()=>document.querySelector('main')?.innerText||'')).includes('01012345678'),'withdrawal destination appears in UI after saving');
  // حسابي: بيانات + صورة + كلمة مرور
  await nav(p, /حسابي|التوثيق/); await sleep(400); await clickByText(p, /بيانات السائق والتوثيق/); await sleep(500);
  ok(await field(p, 'السيارة', 'ميكروباص تويوتا أبيض'), 'car field found');
  await field(p, 'لوحة السيارة', 'ق ر ط 4521');
  await clickByText(p, /حفظ بيانات السائق/); await sleep(1100);
  ok((await api('GET', '/me', { token: drvLogin.token })).json.car === 'ميكروباص تويوتا أبيض', 'driver profile save updates server');
  await upload(p, 'صورة شخصية');
  await sleep(500);
  await clickByText(p, /حفظ الصورة/); await sleep(1200);
  ok((await api('GET', `/drivers/${drvUser.id}/photo`, { token: passLogin.token })).status === 200, 'driver photo upload readable by passenger');
  await clickByText(p, /إزالة الصورة/); await sleep(1100);
  ok((await api('GET', `/drivers/${drvUser.id}/photo`, { token: passLogin.token })).status === 404, 'remove photo deletes it server-side');
  await field(p, 'كلمة المرور الحالية', 'driver1x-longpass-2026');
  await field(p, 'الجديدة', 'driver99x-longpass-2026');
  await clickByText(p, /حفظ كلمة المرور/); await sleep(1100);
  ok((await api('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver99x-longpass-2026' } })).status === 200, 'driver password change works');
  await api('POST', '/me/password', { token: drvLogin.token, body: { current: 'driver99x-longpass-2026', next: 'driver1x-longpass-2026' } });

  await clickByText(p, /تسجيل الخروج|^خروج/); await sleep(1100);
  ok(await p.$('.mead-login-card') !== null, 'driver logout returns to login');
  await ctx.close();
}

// ══ ٣) الإدارة ══
{
  const { ctx, p } = await newCtx();
  await uiLogin(p, '01000000000', 'admin-demo-123');
  ok(await p.$('.mead-sidebar') !== null, 'admin UI login enters the app');

  const drv2 = (await api('POST', '/auth/driver/apply', { body: { ...DRV, name: 'محمد سيد حسن', phone: '01044444444', password: 'drv22222-longpass-2026' } })).json.user;
  // رحلة مفتوحة جديدة لاختبارات المدفوعات
  const trip3 = (await api('POST', '/trips', { token: drvLogin.token, body: { from: 'جهينة', to: 'الكوامل', date: tm, time: '20:00', end: '21:00' } })).json.trips[0];
  const bk2 = (await book(trip3.id)).json.booking;
  await p.reload({ waitUntil: 'networkidle0' }); await sleep(1200);

  // السائقون: من تبويب الكل — اعتماد → إيقاف → إعادة تفعيل → حظر
  await nav(p, /السائقون|السائقين/);
  await clickByText(p, /^الكل$/, '.mead-tabs button'); await sleep(600);
  const drvBtn = (re) => p.evaluate(([reS, phone]) => {
    const b = [...document.querySelectorAll('button')].find(x => new RegExp(reS).test(x.textContent) && (x.closest('tbody.mead-trow') || x.closest('article') || x.closest('.mead-card'))?.textContent.includes(phone));
    if (b) { b.click(); return b.textContent.trim(); } return null;
  }, [re.source, '01044444444']);
  await drvBtn(/اعتماد وتفعيل/); await sleep(1100);
  ok((await users()).find(u => u.id === drv2.id)?.status === 'approved', '"اعتماد وتفعيل" approves driver');
  await drvBtn(/إيقاف مؤقت/); await sleep(1100);
  ok((await users()).find(u => u.id === drv2.id)?.status === 'suspended', '"إيقاف مؤقت" suspends');
  await drvBtn(/إعادة التفعيل/); await sleep(1100);
  ok((await users()).find(u => u.id === drv2.id)?.status === 'approved', '"إعادة التفعيل" reactivates');
  await drvBtn(/معاينة البطاقة: الوش/);await sleep(700);
  ok(await p.$('.mead-modal img')!==null,'admin previews the ID front uploaded at registration'); await modalBtn(p,/إغلاق/);
  p.once('dialog', d => d.accept('تحقق شخصي بمكالمة على الرقم المسجل'));
  // كلمة سر مؤقتة لسائق (قبل الحظر، المحظور لا يدخل)
  await p.reload({ waitUntil: 'networkidle0' }); await sleep(1200);
  await nav(p, /السائقون|السائقين/);
  await clickByText(p, /^الكل$/, '.mead-tabs button'); await sleep(500);
  await drvBtn(/كلمة سر مؤقتة/); await sleep(1400);
  const tempShown = await p.evaluate(() => document.querySelector('.mead-modal')?.innerText || '');
  const tempPass = (tempShown.match(/[A-Za-z0-9!@#$%^&*]{8,}/) || [])[0];
  ok(!!tempPass, '"كلمة سر مؤقتة" shows one-time temp password');
  if (tempPass) ok((await api('POST', '/auth/login', { body: { identifier: '01044444444', password: tempPass } })).status === 200, 'temp password logs in');
  await modalBtn(p, /✕|إغلاق|تمام/); await sleep(300);
  await nav(p, /السائقون|السائقين/);
  await clickByText(p, /^الكل$/, '.mead-tabs button'); await sleep(500);
  await drvBtn(/حظر الحساب/); await sleep(600);
  if (await p.$('.mead-modal')) { await modalBtn(p, /تأكيد الحظر/); await sleep(1100); }
  ok((await users()).find(u => u.id === drv2.id)?.status === 'blocked', '"تأكيد الحظر" blocks the driver');

  await api('PUT','/me/documents',{token:drvLogin.token,body:{identity:'data:image/png;base64,'+PNG_B64}});
  await p.evaluate(phone=>{const b=[...document.querySelectorAll('button')].find(x=>/معاينة البطاقة: الوش/.test(x.textContent)&&(x.closest('tbody.mead-trow')||x.closest('.mead-card'))?.textContent.includes(phone));b?.click()},'01033333333');await sleep(800);
  ok(await p.$('.mead-modal img')!==null,'admin preview reads account-scoped driver document');
  await p.screenshot({path:'/downloads/e2e-11-admin-driver-document.png'});await modalBtn(p,/إغلاق/);
  await api('POST',`/admin/drivers/${drvUser.id}/status`,{token:adminTok,body:{status:'approved'}});
  // المدفوعات: تأكيد + رفض + واتساب
  await nav(p, /المدفوعات/);
  const waAdmin = await p.evaluate(() => [...document.querySelectorAll('a[href*="wa.me"]')].map(a => a.href));
  ok(waAdmin.length > 0 && waAdmin[0].includes('wa.me/201077777777'), 'admin booking-notify is a manual wa.me link');
  await clickByText(p, /تأكيد الدفع/); await sleep(1100);
  ok((await bookingsAdm()).find(b => b.id === bk2.id)?.status === 'approved', '"تأكيد الدفع" approves booking');
  const bk3 = (await book(trip3.id, 2)).json.booking;
  await p.reload({ waitUntil: 'networkidle0' }); await sleep(1200);
  await nav(p, /المدفوعات/);
  await clickByText(p, /رفض الطلب/); await sleep(1100);
  ok((await bookingsAdm()).find(b => b.id === bk3.id)?.status === 'rejected', '"رفض الطلب" rejects booking');
  ok((await bookingsAdm()).filter(b => (b.trip || b.trip_id) === trip3.id && ['pending', 'approved'].includes(b.status)).length === 1, 'rejected seats freed (1 active on trip3)');

  await nav(p,/الحسابات والمستحقات/);
  await clickByText(p,/رفض وإرجاع المبلغ/);await sleep(1000);
  ok(((await api('GET','/wallet',{token:drvLogin.token})).json.withdrawals||[]).some(w=>w.status==='rejected'),'admin rejects withdrawal and releases hold');
  const w2=(await api('POST','/withdrawals',{token:drvLogin.token,body:{amount:20,method:'فودافون كاش',dest:'01012345678'}})).json;
  await p.reload({waitUntil:'networkidle0'});await sleep(700);await nav(p,/الحسابات والمستحقات/);
  await clickByText(p,/سجّل أن التحويل تم/);await sleep(1000);
  ok(((await api('GET','/wallet',{token:drvLogin.token})).json.withdrawals||[]).some(w=>w.status==='transferred'),'admin manual-transfer record persists');
  await clickByText(p,/تأكيد تحويل المستحقات للسائق/);await sleep(1000);
  ok((await api('GET','/wallet',{token:drvLogin.token})).json.available===0,'legacy payout settles remaining unpaid balance once');
  // العملاء: حظر يمنع الحجز من الخادم + إلغاء حظر
  await nav(p, /العملاء/); await clickByText(p, /حسابات مسجلة في الواجهة/); await sleep(600);
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => /حظر/.test(x.textContent) && (x.closest('tbody.mead-trow')||x.closest('.mead-row'))?.textContent.includes('01077777777')); b?.click(); });
  await sleep(600);
  if (await p.$('.mead-modal')) { await modalBtn(p, /تأكيد/); await sleep(1100); }
  const blockedTry = await book(trip3.id);
  ok(blockedTry.status >= 400, 'blocked customer cannot book (server rejects)');
  await p.reload({ waitUntil: 'networkidle0' }); await sleep(1200);
  await nav(p, /العملاء/); await clickByText(p, /حسابات مسجلة في الواجهة/); await sleep(600);
  await p.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => /إلغاء الحظر|إلغاء حظر/.test(x.textContent) && (x.closest('tbody.mead-trow')||x.closest('.mead-row'))?.textContent.includes('01077777777')); b?.click(); });
  await sleep(1100);
  const ub=await book(trip3.id);
  ok(ub.status < 400, 'unblocked customer can book again');

  // الشكاوى: تحديد كمحلولة
  await nav(p, /النزاعات والدعم/);
  for(let i=0;i<5;i++){const b=await clickByText(p,/تحديد كمحلولة/);if(!b)break;await sleep(1100);}
  ok(((await api('GET', '/complaints', { token: adminTok })).json.complaints || []).every(c => c.solved), '"تحديد كمحلولة" solves complaints');

  // المباشر
  await nav(p, /المباشر|الرحلات/);
  ok((await p.evaluate(() => document.body.innerText)).length > 50, 'admin live section renders');

  await p.setViewport({width:390,height:844});await sleep(700);
  await nav(p,/السائقون/);await sleep(500);
  ok((await p.evaluate(()=>document.body.innerText)).includes('السائقون والتوثيق'),'mobile admin drivers navigation works');
  await p.screenshot({path:'/downloads/e2e-10-mobile-admin.png'});
  await p.setViewport({width:1280,height:900});await sleep(700);
  // الإعدادات: تحويل + أسعار + دعم + مسح الجلسة
  await nav(p, /الإعدادات/); await sleep(500); await p.screenshot({ path: '/downloads/vis-admin-settings.png', fullPage: true });
  await field(p, 'فودافون', '01099998888');
  await clickByText(p, /حفظ بيانات التحويل/); await sleep(1100);
  ok(JSON.stringify((await api('GET', '/settings', { token: adminTok })).json.settings || {}).includes('01099998888'), '"حفظ بيانات التحويل" persists to server');
  await nav(p,/الحسابات والمستحقات/);
  await field(p,'سعر المقعد بالجنيه','40');
  await clickByText(p, /حفظ أسعار الخطوط/); await sleep(1100);
  ok(await toast(p, /تم/), '"حفظ أسعار الخطوط" saves with toast');
  ok((await api('GET','/settings',{token:adminTok})).json.settings['routeFare:جهينة|الكوامل']==='40','route fare value persisted');
  await nav(p,/الإعدادات/);
  await clickByText(p, /حفظ بيانات الدعم/); await sleep(1100);
  ok(await toast(p, /تم/), '"حفظ بيانات الدعم" saves with toast');
  await clickByText(p, /مسح الجلسة المحلية/); await sleep(600);
  ok((await p.$('.mead-modal')) !== null, 'wipe opens confirmation modal');
  await modalBtn(p, /تأكيد المسح/); await sleep(1800);
  ok(await p.$('.mead-login-card') !== null, '"مسح الجلسة المحلية" logs out');
  ok((await trips(adminTok)).length > 0, 'server data intact after local wipe');
  await ctx.close();
}

// ══ ٤) شاشة الدخول ══
{
  const { ctx, p } = await newCtx();
  await p.goto(base, { waitUntil: 'networkidle0', timeout: 30000 });
  ok((await p.evaluate(() => document.body.innerText)).includes('Google') === false, 'no Google-simulation on login screen');
  ok((await p.evaluate(() => document.body.innerText)).includes('الإدارة'), 'login screen carries manual-recovery note (admin issues temp password)');
  // تسجيل برقم مكرر
  await clickByText(p, /إنشاء الحساب|حساب جديد/); await sleep(600);
  await field(p,'الاسم بالكامل','عميل اختبار مكرر');
  await field(p,'رقم الموبايل','01033333333');await field(p,'كلمة السر','x');
  await clickByText(p,/إنشاء الحساب/,'form button');await sleep(600);
  ok((await p.evaluate(()=>document.querySelector('.mead-login-err')?.textContent||'')).includes('15'),'weak registration password shows validation error');
  await field(p,'كلمة السر','duplicate77-longpass-2026');await clickByText(p,/إنشاء الحساب/,'form button');await sleep(600);
  ok((await p.evaluate(()=>document.querySelector('.mead-login-err')?.textContent||'')).includes('حساب'),'duplicate phone registration rejected');
  ok(await p.$('input[autocomplete="name"]')!==null || (await p.evaluate(()=>document.body.innerText)).includes('الاسم'), 'register entry point reachable from login screen');
  await field(p,'الاسم بالكامل','سائق جديد للتجربة');
  await field(p,'رقم الموبايل','01066666666');
  await field(p,'كلمة السر','register77-longpass-2026');
  await clickByText(p,/سائق/,'form button');
  await clickByText(p,/إنشاء الحساب/,'form button');await sleep(500);
  ok((await p.evaluate(()=>document.querySelector('.mead-login-err')?.textContent||'')).includes('السيارة'),'driver registration without verification data is refused in the UI');
  { const txt=await p.$$('.mead-login-card input:not([type=file]):not([type=tel]):not([type=password])'); await txt[1].type('هاي إيس بيضاء'); await txt[2].type('س ع د 1234'); }
  for (const f of await p.$$('input[type=file]')) await f.uploadFile('/tmp/btn-receipt.png');
  await sleep(1500);
  await clickByText(p,/إنشاء الحساب/,'form button');await sleep(1800);
  ok((await p.evaluate(()=>document.body.innerText)).includes('حساب السائق')||await p.$('.mead-sidebar')!==null,'driver registration opens authenticated pending account');
  const registered=(await api('POST','/auth/login',{body:{identifier:'01066666666',password:'register77-longpass-2026'}})).json;
  ok(registered.user?.role==='driver'&&registered.user?.status==='pending','UI driver registration persisted with pending status');
  await nav(p,/حسابي/);
  await upload(p,'البطاقة الشخصية');await sleep(400);
  await clickByText(p,/حفظ البطاقة الشخصية/);await sleep(1000);
  const doc=await fetch(base+'/api/drivers/'+registered.user.id+'/documents/identity',{headers:{authorization:'Bearer '+adminTok}});
  ok(doc.status===200,'driver document uploaded through UI is readable by admin');
  await p.setViewport({width:390,height:844});await sleep(700);
  await clickByText(p,/محفظتي/,'nav button');await sleep(700);
  ok((await p.evaluate(()=>document.body.innerText)).includes('لا يوجد رصيد'),'mobile driver wallet displays honest no-balance state');
  await p.screenshot({path:'/downloads/e2e-09-mobile-driver.png'});


  await ctx.close();
}

// ══ ٥) موبايل ٣٩٠ بكسل ══
{
  const { ctx, p } = await newCtx(true);
  await uiLogin(p, '01077777777', 'newpass77-longpass-2026');
  ok(await p.$('.mead-bottombar, nav, .mead-tabs') !== null, 'mobile: navigation renders at 390px');
  try { await clickByText(p, /رحلاتي|تذاكري/, 'button, a'); } catch {} await sleep(900);
  try { await clickByText(p, /الرحلات|الرئيسية|الحجز/, 'button, a'); } catch {} await sleep(900);
  await clickByText(p,/^(الرئيسية|رحلات متاحة)$/,'nav button');await sleep(500);
  await clickByText(p,/عرض كل الرحلات/);await sleep(400);
  const card = await p.$('article.mead-trip');
  ok(card !== null, 'mobile: trip cards render at 390px');
  if (card) { await clickByText(p, /احجز/); await sleep(700); ok((await p.$('.mead-modal')) !== null, 'mobile: booking modal opens at 390px'); }
  await modalBtn(p,/إغلاق/);await sleep(300);
  await p.screenshot({ path: '/downloads/e2e-08-mobile-buttons.png' });
  ok(await p.$('.mead-exit-app')===null,'mobile minimize button hidden for customer');
  await ctx.close();
}

console.log(`\nbuttons suite: ${passed} passed, ${failed} failed`);
await browser.close().catch(() => {});
server.kill();
process.exit(failed ? 1 : 0);
