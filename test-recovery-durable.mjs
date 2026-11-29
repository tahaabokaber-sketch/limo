// الاسترجاع مع التخزين الدائم: الكود المجزَّأ وعدّاد المحاولات يعودان سليمين بعد انهيار وإعادة تشغيل (إعادة تشغيل السجل بعد ترقية المخطط). معزول: ذاكرة + مخزن وهمي.
process.env.MEAD_TRUST_PROXY = '1';
import { createServer, seedAdmin } from './app/server.mjs';
import { openDurable } from './app/durable.mjs';
import { openDb } from './app/db.mjs';
import { configureSender } from './app/recovery.mjs';
let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const boot = { schema: d => openDb(null, d), open: d => openDb(null, d) };
class Fake {
  constructor(lat = 0) { this.lat = lat; this.journal = []; this.snap = null; this.calls = 0; this.failAfter = Infinity; this.writes = 0; }
  async init() {}
  async getSnapMeta() { return this.snap ? { id: 1, seq: this.snap.seq, parts: 1 } : null; }
  async readSnap() { return this.snap.bytes; }
  async readJournal(after) { return this.journal.filter(j => j.seq > after); }
  async appendJournal(seq, data) { return this.appendJournalBatch([{ seq, data }]); }
  async appendJournalBatch(entries) {
    this.calls++; await sleep(this.lat);
    if (this.writes >= this.failAfter) throw new Error('injected store failure');
    for (const e of entries) this.journal.push({ seq: e.seq, data: Buffer.from(e.data) });
    this.writes += entries.length;
  }
  async writeSnapshot(seq, bytes) { await sleep(this.lat); this.snap = { seq, bytes: Buffer.from(bytes) }; this.journal = this.journal.filter(j => j.seq > seq); }
  async run(stmts) { return stmts.map(s => typeof s === 'string' && /MAX\(seq\)/.test(s) ? { rows: [[{ type: 'integer', value: String(Math.max(0, ...this.journal.map(j => j.seq), this.snap?.seq || 0)) }]] } : { rows: [] }); }
  cell(c) { return c?.value != null ? Number(c.value) : null; }
}
const store = new Fake(0);
const sent = []; configureSender(async p => { sent.push(p); });
let gen = 0;
async function start() {
  const d = await openDurable(store, '/tmp/rd' + (gen++) + '.db', boot);
  const { server, db } = createServer(null, d);
  seedAdmin(db, '01000000000', 'admin-demo-123'); await d.commit();
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  const call = (m, p, body) => fetch(base + p, { method: m, headers: { 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }));
  return { d, db, server, call };
}
let S = await start();
await S.call('POST', '/auth/register', { role: 'passenger', name: 'عميل دائم', phone: '01011113333', password: 'oldpass1-longpass-2026' });
await S.call('POST', '/auth/recover', { identifier: '01011113333' }); await sleep(60);
const code = sent[0]?.code; ok(/^\d{6}$/.test(code || ''), 'code delivered after durable commit');
for (let i = 0; i < 2; i++) await S.call('POST', '/auth/reset', { identifier: '01011113333', code: '000000' === code ? '111111' : '000000', password: 'newpass1-longpass-2026' });
await S.d.commit(); await new Promise(r => S.server.close(r));
S = await start(); // إعادة تشغيل: استرجاع من السجل
const row = S.db.prepare('SELECT * FROM recovery_codes').get();
ok(row && row.code === '' && row.code_hash && row.attempts === 2, 'hashed code and attempt counter survive restart (attempts=' + row?.attempts + ')');
let r = await S.call('POST', '/auth/reset', { identifier: '01011113333', code, password: 'newpass1-longpass-2026' }); ok(r.s === 200, 'code from before the restart still works');
await S.d.commit(); await new Promise(r => S.server.close(r));
S = await start();
ok(S.db.prepare('SELECT COUNT(*) n FROM recovery_codes').get().n === 0, 'consumed code stays consumed after another restart');
r = await S.call('POST', '/auth/login', { identifier: '01011113333', password: 'newpass1-longpass-2026' }); ok(r.s === 200, 'new password survives restart');
console.log(passed + ' passed, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
