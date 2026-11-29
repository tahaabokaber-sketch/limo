// اختبار إجراء الاسترجاع على مخزن ذاكرة يحاكي TursoStore (نفس الواجهة). لا اتصال بأي خادم حي.
import { DatabaseSync } from 'node:sqlite';
import { openDurable, restoreFromBackup } from './app/durable.mjs';
import { backupTo } from './app/backup.mjs';
import { rmSync } from 'node:fs';
class MemStore {
  constructor() { this.snap = null; this.journal = []; }
  cell(c) { return c; }
  async init() {}
  async run(stmts) { const out = []; for (const s of stmts) { if (typeof s === 'string' && /MAX\(seq\)/.test(s)) out.push({ rows: [[Math.max(0, ...this.journal.map(j => j.seq))]] }); else out.push({ rows: [] }); } return out; }
  async getSnapMeta() { return this.snap ? { id: 1, seq: this.snap.seq, parts: 1 } : null; }
  async readSnap() { return Buffer.from(this.snap.bytes); }
  async readJournal(after) { return this.journal.filter(j => j.seq > after); }
  async appendJournal(seq, data) { this.journal.push({ seq, data: Buffer.from(data) }); }
  async writeSnapshot(seq, bytes) { this.snap = { seq, bytes: Buffer.from(bytes) }; this.journal = this.journal.filter(j => j.seq > seq); }
}
let passed = 0, failed = 0; const ok = (c, n) => c ? passed++ : (failed++, console.log('FAIL: ' + n));
const boot0 = db => db.exec('CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, n TEXT)');
const boot = { schema: db => db.exec('CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, n TEXT)'), open: db => boot0(db) };
const store = new MemStore();
let d = await openDurable(store, '/tmp/rs-live.db', boot);
d.db.exec("INSERT INTO users VALUES('A','one')"); await d.commit();
d.db.exec("INSERT INTO users VALUES('B','two')"); await d.commit();
// نسخة احتياطية في هذه اللحظة (مستخدمان)
backupTo(d.db, '/tmp/rs-backup.db');
// ثم "تلف": حذف الجميع، يُسجَّل في السجل
d.db.exec('DELETE FROM users'); await d.commit();
d = await openDurable(store, '/tmp/rs-live.db', boot);
ok(d.db.prepare('SELECT count(*) c FROM users').get().c === 0, 'after damage live state is empty (replayed)');
const r = await restoreFromBackup(store, '/tmp/rs-backup.db');
d = await openDurable(store, '/tmp/rs-live.db', boot);
ok(d.db.prepare('SELECT count(*) c FROM users').get().c === 2, 'after restore both users are back');
d.db.exec("INSERT INTO users VALUES('C','three')"); await d.commit();
d = await openDurable(store, '/tmp/rs-live.db', boot);
ok(d.db.prepare('SELECT count(*) c FROM users').get().c === 3 && r.seq === 3, 'writes after restore persist, seq continues');
writeBad: { rmSync('/tmp/rs-bad.db', { force: true }); const b = new DatabaseSync('/tmp/rs-bad.db'); b.exec('CREATE TABLE x(a)'); b.close(); let threw = false; try { await restoreFromBackup(store, '/tmp/rs-bad.db'); } catch { threw = true; } ok(threw, 'file without users table refused'); }
for (const f of ['/tmp/rs-live.db', '/tmp/rs-backup.db', '/tmp/rs-bad.db']) rmSync(f, { force: true });
console.log(`${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
