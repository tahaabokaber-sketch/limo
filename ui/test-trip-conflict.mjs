// المحرك: التعارض يخص سائقاً واحداً فقط. سائق آخر يستطيع نفس الميعاد والخط.
import { transact, initial, stopTimes, day } from './src/model.js';
let pass = 0, fail = 0; const ok = (c, n) => c ? pass++ : (fail++, console.log('FAIL: ' + n));
const D2 = { id: 'D2', name: 'سائق ثان', phone: '01000000001', password: null, status: 'approved', car: 'ميكروباص', plate: 'ب ب ١', verification: null };
const base = { ...initial, drivers: [...initial.drivers, D2] };
const trip = (from, to, time, end) => ({ type: 'trip', value: { from, to, date: day, time, end, stops: stopTimes(from, to, time, end) } });
const [f, t] = ['جهينة', 'الكوامل'];
// D1 عنده M801 من 08:00 إلى 09:00
const asD2 = { ...base, driverLogged: 'D2' }, asD1 = { ...base, driverLogged: 'D1' };
let r1; try { r1 = transact(asD2, trip(f, t, '08:00', '09:00')); ok(r1.trips.length === 3, 'سائق آخر ينشر نفس الميعاد'); } catch (e) { ok(false, 'D2 same time: ' + e.message); }
let blocked = false; try { transact(asD1, trip(f, t, '08:30', '09:30')); } catch (e) { blocked = /لك/.test(e.message); }
ok(blocked, 'نفس السائق يُمنع من رحلتين متداخلتين');
let free = false; try { transact(asD1, trip(f, t, '12:00', '13:00')); free = true; } catch {} ok(free, 'نفس السائق ينشر ميعاداً غير متداخل');
let sch = false; try { sch = transact(asD2, { type: 'schedule', value: { from: f, to: t, date: day, times: ['08:00', '10:00'] } }).trips.length === 4; } catch (e) { console.log(e.message); } ok(sch, 'جدول سائق آخر في نفس الميعاد');
console.log(`passed ${pass} failed ${fail}`); process.exit(fail ? 1 : 0);
