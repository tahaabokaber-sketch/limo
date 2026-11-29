// تراجع: إعادة التشغيل بعد حذف متسلسل (حجز بإيصال، سائق بمستندات) يجب أن تنجح وتعطي نفس الحالة
process.env.MEAD_DEMO = '1';
import { createServer, seedAdmin } from './app/server.mjs';
import { openDurable } from './app/durable.mjs';
import { openDb } from './app/db.mjs';
import { rmSync } from 'node:fs';
import { DRV } from './test-docs.mjs';
let pass = 0, fail = 0; const ok = (c, m) => { c ? pass++ : (fail++, console.log('FAIL', m)); };
class Fake { constructor() { this.snap = null; this.j = []; } async init() {} async getSnapMeta() { return this.snap ? { id: 1, seq: this.snap.seq, parts: 1 } : null; } async readSnap() { return this.snap.bytes; } async readJournal(a) { return this.j.filter(e => e.seq > a); } async appendJournal(s, d) { this.j.push({ seq: s, data: Buffer.from(d) }); } async writeSnapshot(s, b) { this.snap = { seq: s, bytes: Buffer.from(b) }; this.j = this.j.filter(e => e.seq > s); } }
const store = new Fake(); const boot = { schema: d => openDb(null, d), open: d => openDb(null, d) };
const d1 = await openDurable(store, '/tmp/dp1.db', boot);
const { server } = createServer(null, d1);
seedAdmin(d1.db, '01000000000', 'admin-demo-123'); await d1.commit();
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api';
const call = (m, p, { token, body } = {}) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body && JSON.stringify(body) }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAEklEQVR42mP8z8Dwn4EIwDiqEAD4WQ3xTB1Z3QAAAABJRU5ErkJggg==';
const admin = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
const d = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق اختبار اول', phone: '01099990001', password: 'driver1x-longpass-2026' } })).json.user;
await call('POST', '/admin/drivers/' + d.id + '/status', { token: admin, body: { status: 'approved' } });
const dt = (await call('POST', '/auth/login', { body: { identifier: '01099990001', password: 'driver1x-longpass-2026' } })).json.token;
const day = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const trip = (await call('POST', '/trips', { token: dt, body: { from: 'جهينة', to: 'الكوامل', date: day, time: '08:00', end: '09:00' } })).json.trips[0];
const p = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب اختبار اول', phone: '01099990003', password: 'Test1234-longpass-2026', method: 'فودافون كاش' } })).json;
const bk = await call('POST', '/bookings', { token: p.token, body: { trip_id: trip.id, stop: trip.stops[0].name, seats: 1, name: 'راكب اختبار اول', phone: '01099990003', receipt: PNG } });
ok(bk.status === 200, 'booking with receipt created: ' + bk.status);
await d1.commit();
const real = (await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب حقيقي اول', phone: '01274000438', password: 'Real12345-longpass-2026', method: 'فودافون كاش' } })).json;
db1: { d1.db.prepare("UPDATE bookings SET status='cancelled'").run(); }
// حذف يدوي متسلسل كالذي نُفِّذ حياً (الحذف الدائم صار بلا أداة مدمجة): حجوزات ثم رحلات ثم مستخدمون
for (const id of [d.id, p.user.id]) { d1.db.prepare('DELETE FROM bookings WHERE passenger_id=? OR trip_id IN (SELECT id FROM trips WHERE driver_id=?)').run(id, id); d1.db.prepare('DELETE FROM trips WHERE driver_id=?').run(id); d1.db.prepare('DELETE FROM sessions WHERE user_id=?').run(id); d1.db.prepare('DELETE FROM seen WHERE account_id=?').run(id); d1.db.prepare('DELETE FROM idempotency WHERE user_id=?').run(id); d1.db.prepare('DELETE FROM users WHERE id=?').run(id); }
await d1.commit();
ok(d1.db.prepare('SELECT COUNT(*) n FROM receipts').get().n === 0 && d1.db.prepare('SELECT COUNT(*) n FROM driver_documents').get().n === 0, 'cascades happened in the live db');
const snapshot = t => JSON.stringify(['users', 'trips', 'bookings', 'receipts', 'driver_documents', 'user_photos', 'audit_log', 'purge_backups'].map(t => d1.db.prepare('SELECT COUNT(*) n FROM ' + t).get().n));
import crypto from 'node:crypto';
const TABLES = ['users','sessions','trips','bookings','ledger','withdrawals','complaints','receipts','driver_documents','user_photos','audit_log','admin_audit','settings','idempotency','seen','purge_backups'];
const fullHash = db => TABLES.map(t => { const rows = db.prepare('SELECT * FROM ' + t).all().map(r => JSON.stringify(r, (k, v) => v instanceof Uint8Array ? 'b64:' + Buffer.from(v).toString('base64') : v)).sort(); return t + ':' + crypto.createHash('sha256').update(rows.join('\n')).digest('hex').slice(0, 12) + ':' + rows.length; }).join(' ');
const liveFull = fullHash(d1.db);
const live = snapshot();
server.close();
const d2 = await openDurable(store, '/tmp/dp2.db', boot);
const rep = JSON.stringify(['users', 'trips', 'bookings', 'receipts', 'driver_documents', 'user_photos', 'audit_log', 'purge_backups'].map(t => d2.db.prepare('SELECT COUNT(*) n FROM ' + t).get().n));
ok(live === rep, 'restart after cascade purge replays to identical state: ' + live + ' vs ' + rep);
ok(fullHash(d2.db) === liveFull, 'every row value in 16 tables identical after replay (hash per table)');
ok(d2.db.prepare('SELECT id FROM users WHERE id=?').get(real.user.id), 'real passenger survives restart');
ok(d2.db.prepare('PRAGMA foreign_key_check').all().length === 0, 'no FK violations after replay');
// تعارض غير متوقع يوقف الإقلاع (لا تجاهل صامت): نحذف سجل منتصف السلسلة ثم نعيد التشغيل
const broken = new Fake(); broken.j = store.j.slice(-1);
let failedClosed = false; try { await openDurable(broken, '/tmp/dp3.db', boot); } catch (e) { failedClosed = /failed closed|foreign-key/.test(e.message); }
ok(failedClosed, 'missing journal entry makes boot fail closed instead of silently diverging');
for (const f of ['/tmp/dp1.db', '/tmp/dp2.db']) rmSync(f, { force: true });
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
