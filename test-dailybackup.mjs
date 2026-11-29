// النسخ الاحتياطي اليومي: لقطة كاملة، استبدال نفس اليوم، الاحتفاظ بآخر 7، ملفات متعددة الأجزاء، الجدولة، الفشل الآمن، ونقاط الإدارة. مخزن ذاكرة بنفس واجهة TursoStore، بلا اتصال بأي خادم.
process.env.MEAD_DEMO = '1';
import { DatabaseSync } from 'node:sqlite';
import { rmSync, writeFileSync, readFileSync } from 'node:fs';
import { openDurable } from './app/durable.mjs';
import { runDailyBackup, listDaily, readDaily, dueNow, cairoParts, startDailyBackups, status, KEEP } from './app/daily-backup.mjs';
import { createServer, seedAdmin } from './app/server.mjs';
import { openDb } from './app/db.mjs';
class MemStore {
  constructor() { this.snap = null; this.journal = []; this.sql = new DatabaseSync(':memory:'); this.fail = false; }
  cell(c) { return c; }
  async init() {}
  async run(stmts) { if (this.fail) throw new Error('store down'); const out = []; for (const s of stmts) { const q = typeof s === 'string' ? s : s.sql, a = typeof s === 'string' ? [] : (s.args || []).map(x => x instanceof Uint8Array ? Buffer.from(x) : x); const st = this.sql.prepare(q); if (/^\s*select/i.test(q)) out.push({ rows: st.all(...a).map(r => Object.values(r)) }); else { st.run(...a); out.push({ rows: [] }); } } return out; }
  async getSnapMeta() { return this.snap ? { id: 1, seq: this.snap.seq, parts: 1 } : null; }
  async readSnap() { return Buffer.from(this.snap.bytes); }
  async readJournal(after) { return this.journal.filter(j => j.seq > after); }
  async appendJournal(seq, data) { this.journal.push({ seq, data: Buffer.from(data) }); }
  async writeSnapshot(seq, bytes) { this.snap = { seq, bytes: Buffer.from(bytes) }; this.journal = this.journal.filter(j => j.seq > seq); }
}
let passed = 0, failed = 0; const ok = (c, n) => c ? passed++ : (failed++, console.log('FAIL: ' + n));
const boot = { schema: db => db.exec('CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, n TEXT)'), open: db => db.exec('CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, n TEXT)') };
const store = new MemStore();
const d = await openDurable(store, '/tmp/db-live.db', boot);
d.db.exec("INSERT INTO users VALUES('A','one')"); await d.commit();
const T = '/tmp/db-daily-test.db';
const t0 = new Date('2026-11-25T08:00:00Z'); // 10:00 بتوقيت القاهرة
ok(cairoParts(new Date('2026-11-24T22:30:00Z')).day === '2026-11-25' && cairoParts(new Date('2026-11-24T22:30:00Z')).hour === 0, 'Cairo day rolls over at local midnight');
// 1) نسخة كاملة صحيحة
const r1 = await runDailyBackup(d, store, { now: t0, tmp: T });
ok(r1.day === '2026-11-25' && r1.bytes > 0, 'backup returns the Cairo day and size');
const bytes = await readDaily(store, '2026-11-25'); writeFileSync('/tmp/db-daily-check.db', bytes);
const chk = new DatabaseSync('/tmp/db-daily-check.db', { readOnly: true });
ok(chk.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'saved backup passes integrity_check');
ok(chk.prepare("SELECT n FROM users WHERE id='A'").get()?.n === 'one', 'saved backup holds the live data');
chk.close();
ok(!(await runDailyBackup(d, store, { now: t0, tmp: T }) && (await listDaily(store)).length !== 1), 'second run on the same day replaces, one row');
// 2) استبدال يعكس آخر بيانات
d.db.exec("INSERT INTO users VALUES('B','two')"); await d.commit();
await runDailyBackup(d, store, { now: new Date('2026-11-25T09:00:00Z'), tmp: T });
writeFileSync('/tmp/db-daily-check.db', await readDaily(store, '2026-11-25'));
const c2 = new DatabaseSync('/tmp/db-daily-check.db', { readOnly: true }); ok(c2.prepare('SELECT count(*) c FROM users').get().c === 2, 'same-day replacement has the newer data'); c2.close();
// 3) الاحتفاظ بآخر 7 أيام
for (let i = 1; i <= 9; i++) await runDailyBackup(d, store, { now: new Date(Date.UTC(2026, 10, 25 + i, 8)), tmp: T });
const list = await listDaily(store);
ok(list.length === KEEP && KEEP === 7, 'only the last 7 days are kept, got ' + list.length);
ok(list[0].day === '2026-12-04' && list.at(-1).day === '2026-11-28', 'kept the newest days: ' + list[0].day + ' .. ' + list.at(-1).day);
const parts = store.sql.prepare('SELECT count(DISTINCT day) c FROM daily_backup').get().c;
ok(parts === 7, 'pruned days also lose their data parts');
ok((await readDaily(store, '2026-11-25')) === null, 'pruned day cannot be read');
ok((await readDaily(store, '../x')) === null && (await readDaily(store, "2026-11-25' OR 1=1")) === null, 'day parameter is validated');
// 4) ملف كبير متعدد الأجزاء
d.db.exec('CREATE TABLE IF NOT EXISTS big(b BLOB)'); d.db.prepare('INSERT INTO big VALUES(?)').run(Buffer.alloc(1_300_000, 7)); await d.commit();
const rb = await runDailyBackup(d, store, { now: new Date('2026-12-10T08:00:00Z'), tmp: T });
const nParts = store.sql.prepare("SELECT parts FROM daily_backup_meta WHERE day='2026-12-10'").get().parts;
const back = await readDaily(store, '2026-12-10');
ok(nParts >= 3 && back.length === rb.bytes, 'large backup is split in parts and reassembles to the same size (' + nParts + ' parts)');
// 5) متى يلزم نسخة
const h = (day, hour) => new Date(Date.UTC(2026, 11, day, hour - 2)); // توقيت القاهرة UTC+2 في الشتاء
ok(dueNow([], h(11, 1)) === true, 'no backups at all: due even at 01:00');
ok(dueNow([{ day: '2026-12-10' }], h(11, 1)) === false, 'yesterday exists and it is 01:00: wait for the quiet hour');
ok(dueNow([{ day: '2026-12-10' }], h(11, 3)) === true, 'yesterday exists and it is 03:00: due');
ok(dueNow([{ day: '2026-12-11' }], h(11, 15)) === false, "today's backup exists: not due");
// 6) فشل التخزين لا يرمي ولا يوقف، ثم يتعافى
const logs = []; store.fail = true;
const sched = startDailyBackups(d, store, { log: m => logs.push(m), checkMs: 3600e3, firstDelayMs: 3600e3 });
let threw = false; try { await sched.tick(); } catch { threw = true; }
ok(!threw && status.lastError && /store down/.test(status.lastError.message) && logs.some(l => /failed/.test(l)), 'store failure is recorded, not thrown');
store.fail = false; store.sql.exec('DELETE FROM daily_backup; DELETE FROM daily_backup_meta');
await sched.tick();
ok(status.lastError === null && status.lastOk && (await listDaily(store)).length === 1, 'next tick recovers and clears the error');
await sched.tick(); ok((await listDaily(store)).length === 1, 'a second tick the same day does nothing');
sched.stop();
// 7) نقاط الإدارة عبر خادم حقيقي
const store2 = new MemStore();
const d2 = await openDurable(store2, '/tmp/db-live2.db', { schema: x => openDb(null, x), open: x => openDb(null, x) }); d2.store = store2;
await runDailyBackup(d2, store2, { now: new Date('2026-12-11T08:00:00Z'), tmp: T });
const { server, db } = createServer(':memory:', d2); seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r)); const base = 'http://localhost:' + server.address().port + '/api';
const call = (p, tok) => fetch(base + p, { headers: tok ? { authorization: 'Bearer ' + tok } : {} });
const lg = await fetch(base + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: '01000000000', password: 'admin-demo-123' }) }).then(r => r.json());
const day = (await listDaily(store2))[0].day;
ok((await call('/admin/daily-backups')).status === 401, 'list needs login');
ok((await call('/admin/daily-backups/' + day)).status === 401, 'download needs login');
const pl = await fetch(base + '/auth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: 'passenger', name: 'راكب عادي', phone: '01099990001', password: 'pass123x-longpass-2026', method: 'فودافون كاش' }) }).then(r => r.json());
ok((await call('/admin/daily-backups', pl.token)).status === 403 && (await call('/admin/daily-backups/' + day, pl.token)).status === 403, 'passenger gets 403 on both');
const L = await call('/admin/daily-backups', lg.token).then(r => r.json());
ok(L.backups?.length === 1 && L.backups[0].day === day && L.keep === 7 && L.scope === 'same-turso', 'admin lists the backups with honest scope');
const dl = await call('/admin/daily-backups/' + day, lg.token); const buf = Buffer.from(await dl.arrayBuffer());
ok(dl.status === 200 && /attachment/.test(dl.headers.get('content-disposition')) && buf.subarray(0, 15).toString() === 'SQLite format 3', 'admin downloads a real SQLite file');
ok((await call('/admin/daily-backups/2020-01-01', lg.token)).status === 404, 'unknown day is 404');
ok((await call('/admin/daily-backups/abc', lg.token)).status === 404, 'malformed day is 404');
ok(d2.db.prepare("SELECT count(*) c FROM audit_log WHERE action='dailyBackupDownload'").get().c === 1, 'download audited');
server.close();
for (const f of ['/tmp/db-live.db', '/tmp/db-daily-test.db', '/tmp/db-daily-check.db', '/tmp/db-live2.db']) rmSync(f, { force: true });
console.log(`${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
