// كلمة سر مؤقتة وكود استرجاع: سباق الاثنين وبقاء الحالة بعد إعادة التشغيل. معزول: ذاكرة + مخزن وهمي.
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
  return { d, db, server, call, base };
}
let S = await start();
const PW = 'oldpassword-long-1';
const reg = await S.call('POST', '/auth/register', { role: 'passenger', name: 'عميل مؤقت', phone: '01011114444', password: PW });
const uid = reg.j.user.id;
const adm = (await S.call('POST', '/auth/login', { identifier: '01000000000', password: 'admin-demo-123' })).j.token;
const callA = (m, p, body, tok) => fetch(S.base + p, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: m === 'GET' ? undefined : JSON.stringify(body || {}) }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }));
// سباق: كود استرجاع معلق ثم إصدار الأدمن لكلمة مؤقتة: الكود يُلغى
await S.call('POST', '/auth/recover', { identifier: '01011114444' }); await sleep(60);
const code = sent[0]?.code; ok(!!code, 'code issued');
const rs = await callA('POST', `/admin/users/${uid}/reset-password`, { reason: 'تحقق شخصي بمكالمة' }, adm); const temp = rs.j.password;
ok(rs.s === 200, 'admin reset ok');
let r = await S.call('POST', '/auth/reset', { identifier: '01011114444', code, password: 'another-long-password-2' }); ok(r.s === 400, 'pending code dead after admin reset (' + r.s + ')');
await S.d.commit(); await new Promise(r => S.server.close(r));
S = await start(); // إعادة تشغيل: المؤقت يبقى مفعّلاً بنفس الصلاحية
ok(S.db.prepare('SELECT COUNT(*) n FROM temp_cred WHERE user_id=?').get(uid).n === 1, 'temp_cred survives restart');
r = await S.call('POST', '/auth/login', { identifier: '01011114444', password: temp }); ok(r.s === 200 && r.j.mustChange === true, 'temp login after restart flags mustChange');
const tk = r.j.token;
r = await callA('GET', '/settings', null, tk); ok(r.s === 403 && r.j.mustChange, 'limited after restart');
// سباق معاكس: استرجاع بالكود بعد المؤقت يلغي المؤقت
await S.call('POST', '/auth/recover', { identifier: '01011114444' }); await sleep(60);
const code2 = sent[sent.length - 1]?.code;
r = await S.call('POST', '/auth/reset', { identifier: '01011114444', code: code2, password: 'another-long-password-2' }); ok(r.s === 200, 'code reset after temp ok (' + r.s + ')');
ok(S.db.prepare('SELECT COUNT(*) n FROM temp_cred WHERE user_id=?').get(uid).n === 0, 'temp_cred cleared by code reset');
await S.d.commit(); await new Promise(r => S.server.close(r));
S = await start();
r = await S.call('POST', '/auth/login', { identifier: '01011114444', password: 'another-long-password-2' }); ok(r.s === 200 && !r.j.mustChange, 'normal login after restart');
console.log(passed + ' passed, ' + failed + ' failed'); process.exit(failed ? 1 : 0);
