// اختبار النسخ الاحتياطي والاسترجاع لقاعدة SQLite
process.env.MEAD_DEMO = '1';
import { createServer, seedAdmin } from './app/server.mjs';
import { backupTo, verifyBackup } from './app/backup.mjs';
import { DatabaseSync } from 'node:sqlite';

import { rmSync } from 'node:fs';
import { DRV } from './test-docs.mjs';
rmSync('/tmp/mead-backup.db', { force: true });
rmSync('/tmp/mead-livedata.db', { force: true });
const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';
const call = (m, p, { token, body } = {}) => fetch(base + p, {
  method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}).then(async r => ({ status: r.status, json: await r.json() }));

let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };

// أنشئ بيانات حقيقية عبر الـ API (في قاعدة ملف هذه المرة لاختبار واقعي)
const fileDb = new DatabaseSync('/tmp/mead-livedata.db');
// نستخدم قاعدة الذاكرة للسيرفر وننسخها — VACUUM INTO يعمل من الذاكرة أيضاً
const ADMIN = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const p = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'طه رزق', phone: '01011111111', password: 'pass123x-longpass-2026' } })).json;
const d = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'أحمد محمود', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
await call('POST', '/admin/drivers/' + d.id + '/status', { token: ADMIN, body: { status: 'approved' } });
const tD = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
const tm = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const trip = (await call('POST', '/trips', { token: tD, body: { from: 'جهينة', to: 'الكوامل', date: tm, time: '08:00', end: '09:00' } })).json.trips[0];
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

const bk = (await call('POST', '/bookings', { token: p.token, body: { trip_id: trip.id, stop: 'الموقف', seats: 2, receipt: 'data:image/png;base64,' + PNG } })).json.booking;
const counts = t => Object.fromEntries(['users', 'trips', 'bookings', 'ledger', 'withdrawals', 'sessions', 'receipts', 'user_photos', 'driver_documents'].map(x => [x, t.prepare('SELECT COUNT(*) n FROM ' + x).get().n]));

await call('PATCH','/me',{token:tD,body:{photo:'data:image/png;base64,'+PNG}});
await call('PUT','/me/documents',{token:tD,body:{identity:'data:image/png;base64,'+PNG}});
// نسخ أثناء عمل الخادم
backupTo(db, '/tmp/mead-backup.db');
const v = verifyBackup('/tmp/mead-backup.db');
ok(v.ok, 'backup integrity_check passes: ' + v.integrity);
ok(['users', 'trips', 'bookings', 'ledger', 'withdrawals', 'seen', 'idempotency', 'audit_log', 'receipts', 'user_photos', 'driver_documents'].every(x => v.tables.includes(x)), 'all tables present in backup');

// الاسترجاع: افتح النسخة وقارن المحتوى بالأصل
const restored = new DatabaseSync('/tmp/mead-backup.db');
const before = counts(db), after = counts(restored);
ok(Buffer.from(restored.prepare('SELECT data FROM driver_documents WHERE user_id=?').get(d.id).data).equals(Buffer.from(PNG,'base64')),'driver document bytes intact in backup');
ok(Buffer.from(restored.prepare('SELECT data FROM user_photos WHERE user_id=?').get(d.id).data).equals(Buffer.from(PNG,'base64')),'driver photo bytes intact in backup');
ok(JSON.stringify(before) === JSON.stringify(after), 'row counts identical after restore: ' + JSON.stringify(after));
ok(restored.prepare('SELECT name FROM users WHERE phone=?').get('01011111111')?.name === 'طه رزق', 'passenger data intact in restored copy');
ok(restored.prepare('SELECT stops_json FROM trips WHERE id=?').get(trip.id)?.stops_json.includes('عصارة سروجه'), 'trip stops intact in restored copy');
const rb = restored.prepare('SELECT data FROM receipts WHERE booking_id=?').get(bk.id)?.data;
ok(!!rb && Buffer.from(rb).equals(Buffer.from(PNG, 'base64')), 'receipt blob intact in restored copy');
restored.close();

// استرجاع فعلي: شغّل خادماً جديداً من ملف النسخة وتأكد أن البيانات تعمل عبر الـ API
const { server: s2 } = createServer('/tmp/mead-backup.db');
await new Promise(r => s2.listen(0, r));
const base2 = 'http://127.0.0.1:' + s2.address().port + '/api';
const login2 = await fetch(base2 + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: '01011111111', password: 'pass123x-longpass-2026' }) }).then(r => r.json());
ok(login2.token, 'restored server accepts login of backed-up user');
const trips2 = await fetch(base2 + '/trips', { headers: { authorization: 'Bearer ' + login2.token } }).then(r => r.json());
ok(trips2.trips.length === 1 && trips2.trips[0].id === trip.id, 'restored server serves backed-up trips');

fileDb.close();
server.close(); s2.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
