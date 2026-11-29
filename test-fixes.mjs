process.env.MEAD_DEMO = '1';
import { createServer, seedAdmin } from './app/server.mjs';
import { DRV } from './test-docs.mjs';

const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';

let passed = 0, failed = 0;
const ok = (cond, name) => { if (cond) { passed++; } else { failed++; console.log('FAIL: ' + name); } };

async function call(method, path, { token, body, idem } = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(idem ? { 'idempotency-key': idem } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, replay: res.headers.get('x-idempotent-replay'), json: await res.json().catch(() => ({})) };
}

// صورة PNG صغيرة صالحة
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const img = 'data:image/png;base64,' + PNG;

const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const ADMIN = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;

// 1) خطوط routesV2 المزروعة: نشطان قديمان + ٣ غير مفعلة بأسمائها المنطوقة
const settings = (await call('GET', '/settings', { token: ADMIN })).json.settings;
const routesV2 = JSON.parse(settings.routesV2 || '[]');
ok(routesV2.filter(r => r.active).length === 2, 'routesV2 seeds two active legacy routes');
const inactive = routesV2.filter(r => !r.active).map(r => r.from + '|' + r.to).sort();
ok(JSON.stringify(inactive) === JSON.stringify(['الجامعة القديمة|جهينة', 'جهينة|الجامعة القديمة', 'جهينة|الشهيد'].sort()), 'three inactive admin routes seeded with spoken names');
ok(routesV2.filter(r => r.active).every(r => r.fareSet === true) && routesV2.filter(r => !r.active).every(r => r.fareSet === false), 'seeded fareSet flags: legacy configured, new routes unconfigured');

// 2) سائقان: رحلات متزامنة لسائقين مختلفين مسموحة؛ تزامن السائق الواحد ممنوع
const mk = async (name, phone, pw, docs) => (await call('POST', '/auth/driver/apply', { body: { ...DRV, name, phone, password: pw, } })).json.user;
const dA = await mk('سائق أول تجريبي', '01033333333', 'driver1x-longpass-2026', { identity: img, license: img, vehicle: img });
const dB = await mk('سائق ثان تجريبي', '01044444444', 'driver2x-longpass-2026');
ok(dA && dB, 'two drivers registered');
// مستندات التسجيل محفوظة فعلاً وتظهر للمالك والإدارة فقط
const pendA = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
for (const kind of ['identity', 'license', 'vehicle']) {
  const r = await fetch(base + '/drivers/' + dA.id + '/documents/' + kind, { headers: { authorization: 'Bearer ' + pendA } });
  ok(r.status === 200 && (await r.arrayBuffer()).byteLength > 0, 'registration document visible to owner: ' + kind);
  const ra = await fetch(base + '/drivers/' + dA.id + '/documents/' + kind, { headers: { authorization: 'Bearer ' + ADMIN } });
  ok(ra.status === 200, 'registration document visible to admin: ' + kind);
}
await call('POST', '/admin/drivers/' + dA.id + '/status', { token: ADMIN, body: { status: 'approved' } });
await call('POST', '/admin/drivers/' + dB.id + '/status', { token: ADMIN, body: { status: 'approved' } });
const tA = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
const tB = (await call('POST', '/auth/login', { body: { identifier: '01044444444', password: 'driver2x-longpass-2026' } })).json.token;

const first = await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '08:00', end: '09:00' } });
ok(first.status === 200, 'driver A first trip');
const sameTimeB = await call('POST', '/trips', { token: tB, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '08:00', end: '09:00' } });
ok(sameTimeB.status === 200, 'another driver may publish the same time slot');
const overlapA = await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '08:30', end: '09:30' } });
ok(overlapA.status === 400 && /يتعارض/.test(overlapA.json.error || ''), 'same driver overlapping trip still rejected with clear reason');
ok(/من 8:00 ص إلى 9:00 ص/.test(overlapA.json.error || ''), 'conflict message names the clashing own trip');
// رحلة طلب السائق إنهاءها لا تشغله: لا تمنع رحلة بعدها في نفس الوقت
const endedT = (await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '15:00', end: '16:00' } })).json.trips[0];
await call('POST', `/trips/${endedT.id}/start`, { token: tA, body: {} });
const endReq = await call('POST', `/trips/${endedT.id}/end`, { token: tA, body: {} });
const afterEnd = await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '15:00', end: '16:00' } });
console.log('end request', endReq.status, 'then same slot', afterEnd.status);
ok(afterEnd.status === 200, 'trip in ending status no longer blocks the driver slot');
const secondA = await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '10:00', end: '11:00' } });
ok(secondA.status === 200, 'same driver can register successive trips');
const thirdA = await call('POST', '/trips', { token: tA, body: { from: 'الكوامل', to: 'جهينة', date: tomorrow, time: '12:00', end: '13:00' } });
ok(thirdA.status === 200, 'third successive trip on the reverse route');

// 3) خط غير مفعل: السائق لا ينشر عليه؛ التفعيل من الإدارة يتيحه فوراً بمحطاته
ok((await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الشهيد', date: tomorrow, time: '14:00', end: '15:00' } })).status === 400, 'inactive route not bookable by drivers');
ok((await call('PUT', '/settings', { token: ADMIN, body: { values: { routesV2: 'not json' } } })).status === 400, 'malformed routesV2 rejected');
const badRoutes = JSON.stringify([{ from: 'جهينة', to: 'الشهيد', stops: ['جهينة'], active: true }]);
ok((await call('PUT', '/settings', { token: ADMIN, body: { values: { routesV2: badRoutes } } })).status === 400, 'route with one stop rejected');
const enabled = routesV2.map(r => r.from === 'جهينة' && r.to === 'الشهيد' ? { ...r, stops: ['جهينة', 'الشهيد'], active: true } : r);
ok((await call('PUT', '/settings', { token: ADMIN, body: { values: { routesV2: JSON.stringify(enabled) } } })).status === 400, 'activation without an explicitly saved seat fare rejected');
const en = await call('PUT', '/settings', { token: ADMIN, body: { values: { routesV2: JSON.stringify(enabled.map(r => r.from === 'جهينة' && r.to === 'الشهيد' ? { ...r, fareSet: true } : r)), 'routeFare:جهينة|الشهيد': '40' } } });
ok(en.status === 200, 'admin enables the inactive route after setting its fare');
// مسح السعر الصريح يحذف المفتاح ويعيد الخط لحالة «غير مضبوط» فيُرفض التفعيل مجدداً
const cleared = JSON.parse((await call('GET', '/settings', { token: ADMIN })).json.settings.routesV2).map(r => r.from === 'جهينة' && r.to === 'الشهيد' ? { ...r, fareSet: false } : r);
ok((await call('PUT', '/settings', { token: ADMIN, body: { values: { routesV2: JSON.stringify(cleared), 'routeFare:جهينة|الشهيد': '' } } })).status === 400, 'clearing the fare deletes the key and blocks re-activation');
const after = JSON.parse((await call('GET', '/settings', { token: ADMIN })).json.settings.routesV2);
ok(after.find(r => r.from === 'جهينة' && r.to === 'الشهيد')?.active === true, 'route active after save');
const legacyRoutes = JSON.parse((await call('GET', '/settings', { token: ADMIN })).json.settings.routes);
ok(legacyRoutes.some(([f, t]) => f === 'جهينة' && t === 'الشهيد'), 'legacy routes key synced');
const onNew = await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الشهيد', date: tomorrow, time: '14:00', end: '15:00' } });
ok(onNew.status === 200 && onNew.json.trips[0].stops.length === 2, 'driver publishes on newly enabled route with its stops');
// تعطيل خط عليه رحلات قائمة لا يحذف الرحلات ولا محطاتها
const disabledBack = after.map(r => r.from === 'جهينة' && r.to === 'الشهيد' ? { ...r, active: false } : r);
ok((await call('PUT', '/settings', { token: ADMIN, body: { values: { routesV2: JSON.stringify(disabledBack) } } })).status === 200, 'route disabled again');
const tripsAfter = (await call('GET', '/trips', { token: tA })).json.trips;
ok(tripsAfter.find(t => t.id === onNew.json.trips[0].id)?.stops.length === 2, 'disabling a route keeps existing trips and stops');
ok((await call('POST', '/trips', { token: tA, body: { from: 'جهينة', to: 'الشهيد', date: tomorrow, time: '16:00', end: '17:00' } })).status === 400, 'disabled route closed for new trips again');
// لا يسمح بإيقاف كل الخطوط
const noneActive = after.map(r => ({ ...r, active: false }));
ok((await call('PUT', '/settings', { token: ADMIN, body: { values: { routesV2: JSON.stringify(noneActive) } } })).status === 400, 'cannot disable every route');

// 4) حد جسم التسجيل: ٤ صور (٣ مستندات + شخصية) تمر دفعة واحدة
const big = 'data:image/png;base64,' + 'A'.repeat(13_000_000); // ~9.75MB ثنائية للصورة، خمس صور بالطلب
const dC = await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق ثالث تجريبي', phone: '01066666666', password: 'driver3x-longpass-2026', photo: big, documents: { identity: big, identity_back: big, license: big, vehicle: big } } });
ok(dC.status === 200, 'registration carrying five ~10MB images within the roomy limit');
// لكن صورة واحدة فوق ٢MB ثنائية تُرفض
const tooBig = 'data:image/png;base64,' + 'A'.repeat(20_971_524); // ١٥ ميجابايت + ٣ بايت
const exact = 'data:image/png;base64,' + 'A'.repeat(20_971_520); // ١٥ ميجابايت بالضبط
ok((await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق رابع تجريبي', phone: '01077777777', password: 'driver4x-longpass-2026', documents: { ...DRV.documents, identity: tooBig } } })).status === 400, 'single image over 15MB rejected');
ok((await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق خامس تجريبي', phone: '01088888888', password: 'driver5x-longpass-2026', documents: { ...DRV.documents, identity: exact } } })).status === 200, 'image of exactly 15MB accepted');

// 5) العميل يرى رحلات السائقين المفتوحة القادمة (بما فيها رحلة الخط الجديد)
const p1 = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'عميل تجريبي أول', phone: '01011111111', password: 'pass123x-longpass-2026' } })).json;
const feed = (await call('GET', '/trips', { token: p1.token })).json.trips;
ok(feed.filter(t => t.status === 'open').length >= 4, 'passenger sees all open upcoming driver trips');

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
