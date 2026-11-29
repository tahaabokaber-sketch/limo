// مراجعة الإيصالات: بقاء الاقتراحات عبر إعادة تشغيل متينة، رد بعد الحفظ فقط، عدم تغيير القرارات، سلامة التنبيهات، حدود الأداء. بيانات تركيبية. معزول: ذاكرة + مخزن وهمي.
process.env.MEAD_TRUST_PROXY = '1';
import crypto from 'node:crypto';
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
const call2 = (m, p, body, tok) => fetch(S.base + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: m === 'GET' ? undefined : JSON.stringify(body || {}) }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) }));
const adm = (await call2('POST', '/auth/login', { identifier: '01000000000', password: 'admin-demo-123' })).j.token;
const reg = await call2('POST', '/auth/register', { role: 'passenger', name: 'راكب تركيبي', phone: '01055553001', password: 'synthetic-long-pass-2026' });
const drv = await call2('POST', '/auth/register', { role: 'passenger', name: 'سائق تركيبي', phone: '01055553002', password: 'synthetic-long-pass-2026' });
S.db.prepare("UPDATE users SET role='driver', status='approved' WHERE id=?").run(drv.j.user.id);
const pid = reg.j.user.id;
S.db.prepare("INSERT INTO trips(id,from_place,to_place,date,time,end,driver_id,fare,status,stops_json) VALUES('Tx','جهينة','الكوامل','2099-01-01','08:00','09:00',?,35,'open','[]')").run(drv.j.user.id);
const bk = (id, seats, sender) => S.db.prepare("INSERT INTO bookings(id,trip_id,passenger_id,name,phone,stop,seats,fare,sender) VALUES(?,?,?,?,?,?,?,35,?)").run(id, 'Tx', pid, 'راكب', '01055553001', 'الموقف', seats, sender);
const rc = (id, buf) => S.db.prepare('INSERT INTO receipts(booking_id,mime,data,byte_size) VALUES(?,?,?,?)').run(id, 'image/png', buf, buf.length);
bk('X1', 1, '01055553001'); bk('X2', 2, '01055553001'); bk('X3', 1, '01055553001');
rc('X1', crypto.randomBytes(2000)); rc('X2', crypto.randomBytes(2100));
await S.d.commit();
const snap = () => JSON.stringify([S.db.prepare('SELECT id,status,fare,seats FROM bookings ORDER BY id').all(), S.db.prepare('SELECT COUNT(*) n FROM ledger').get?.() ?? 0, S.db.prepare('SELECT id,status FROM users ORDER BY id').all()]);
let ledgerOk = true; try { S.db.prepare('SELECT 1 FROM ledger LIMIT 1').get(); } catch { ledgerOk = false; }
const before = snap();
// صلاحيات
const dtok = (await call2('POST', '/auth/login', { identifier: '01055553002', password: 'synthetic-long-pass-2026' })).j.token;
ok((await call2('POST', '/admin/review/receipt/X1/suggestions', { field: 'amount', value: '35' }, dtok)).s === 403, 'driver cannot add');
ok((await call2('POST', '/admin/review/suggestions/1/resolve', { status: 'confirmed' })).s === 401, 'anon cannot resolve');
ok((await call2('POST', '/admin/review/suggestions/1/resolve', { status: 'confirmed' }, dtok)).s === 403, 'driver cannot resolve');
ok((await call2('GET', '/admin/review-queue', null, dtok)).s === 403, 'driver cannot read queue');
ok((await call2('POST', '/admin/review/receipt/X1/suggestions', { field: 'amount', value: '35', source: 'model', model: 'x', confidence: 0.99 }, adm)).s === 200, 'create ok');
let row = S.db.prepare('SELECT * FROM review_suggestions').get();
ok(row.source === 'admin_typed' && row.model === '', 'client cannot forge source/model');
// الرد يأتي بعد الحفظ المتين
const w0 = store.writes; const rr = await call2('POST', '/admin/review/receipt/X1/suggestions', { field: 'reference', value: 'REF-777' }, adm);
ok(rr.s === 200 && store.writes > w0, 'ack only after journal write (' + w0 + '->' + store.writes + ')');
const sid2 = rr.j.id;
ok((await call2('POST', `/admin/review/suggestions/${sid2}/resolve`, { status: 'corrected', final_value: 'REF-778' }, adm)).s === 200, 'resolve corrected');
// ردّ ضائع: الطلب يُرسَل ويُقطع الاتصال قبل قراءة الرد، ثم إعادة تشغيل
const ac = new AbortController();
const lost = fetch(S.base + '/admin/review/receipt/X2/suggestions', { method: 'POST', signal: ac.signal, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + adm }, body: JSON.stringify({ field: 'amount', value: '70' }) }).catch(() => 'aborted');
ac.abort(); await lost; await sleep(100);
await S.d.commit(); await new Promise(r => S.server.close(r));
S = await start();
const rows = S.db.prepare('SELECT kind,subject_id,field,value,status,final_value,source FROM review_suggestions ORDER BY id').all();
ok(rows.length >= 2 && rows.length <= 3, 'suggestions survive restart (' + rows.length + ')');
ok(rows.filter(x => x.subject_id === 'X1' && x.field === 'reference' && x.status === 'corrected' && x.final_value === 'REF-778').length === 1, 'corrected value survives restart');
ok(rows.filter(x => x.subject_id === 'X2').length <= 1, 'lost-ack request applied at most once');
const adm2 = (await call2('POST', '/auth/login', { identifier: '01000000000', password: 'admin-demo-123' })).j.token;
ok(S.db.prepare("SELECT COUNT(*) n FROM review_suggestions WHERE source!='admin_typed'").get().n === 0, 'no non-admin source');
// لا تغيير للقرارات
ok(snap() === before, 'bookings/users unchanged by suggestions (status/fare/seats)');
// قيم فعّالة: المصححة تُستخدم، الملغاة لا تُحسب
let d1 = await call2('GET', '/admin/review/receipt/X1', null, adm2);
ok(d1.s === 200 && !d1.j.flags.some(f => f.code === 'amount_mismatch'), 'amount 35 matches expected');
const a2 = (await call2('POST', '/admin/review/receipt/X1/suggestions', { field: 'amount', value: '40' }, adm2)).j.id;
d1 = await call2('GET', '/admin/review/receipt/X1', null, adm2); ok(d1.j.flags.some(f => f.code === 'amount_mismatch'), 'new amount 40 flags mismatch (latest wins)');
await call2('POST', `/admin/review/suggestions/${a2}/resolve`, { status: 'corrected', final_value: '35' }, adm2);
d1 = await call2('GET', '/admin/review/receipt/X1', null, adm2); ok(!d1.j.flags.some(f => f.code === 'amount_mismatch'), 'corrected to 35 clears mismatch');
await call2('POST', `/admin/review/suggestions/${a2}/resolve`, { status: 'dismissed' }, adm2);
d1 = await call2('GET', '/admin/review/receipt/X1', null, adm2); ok(!d1.j.flags.some(f => f.code === 'amount_mismatch'), 'dismissed: falls back to earlier active 35, no stale mismatch');
// مرجع مكرر: تنبيه فقط، لا يمنع شيئاً (دفعة مقسّمة/عدة مقاعد)
await call2('POST', '/admin/review/receipt/X2/suggestions', { field: 'reference', value: 'ref 778' }, adm2);
d1 = await call2('GET', '/admin/review/receipt/X2', null, adm2);
const fr = d1.j.flags.find(f => f.code === 'reference_used'); ok(fr && fr.level === 'warn', 'duplicate reference is warn level only');
const rv = await call2('POST', '/bookings/X2/review', { decision: 'approve' }, adm2); ok(rv.s !== 409 && rv.s !== 423, 'review endpoint not blocked by duplicate reference (' + rv.s + ')');
// مرجع قديم مستبدل لا يُحسب
const o1 = (await call2('POST', '/admin/review/receipt/X3/suggestions', { field: 'reference', value: 'OLD-1' }, adm2)).j.id;
await call2('POST', '/admin/review/receipt/X3/suggestions', { field: 'reference', value: 'NEW-2' }, adm2);
await call2('POST', '/admin/review/receipt/X1/suggestions', { field: 'reference', value: 'OLD-1' }, adm2);
d1 = await call2('GET', '/admin/review/receipt/X1', null, adm2); ok(!d1.j.flags.some(f => f.code === 'reference_used'), 'superseded reference not counted');
// الطابور: لا قراءة BLOB
const sqls = []; const orig = S.db.prepare.bind(S.db); S.db.prepare = q => { sqls.push(q); return orig(q); };
const q = await call2('GET', '/admin/review-queue', null, adm2); S.db.prepare = orig;
ok(q.s === 200 && !sqls.some(s => /receipts/.test(s) && /\bdata\b/.test(s)), 'queue never selects receipt data');
// تدرّج الأداء (تركيبي): 300 حجز بإيصالات 150KB مختلفة
const big = 300; for (let i = 0; i < big; i++) { const id = 'S' + i; bk(id, 1, '01055553001'); rc(id, crypto.randomBytes(150000 + (i % 7))); }
let t = Date.now(); const q2 = await call2('GET', '/admin/review-queue', null, adm2); const tq = Date.now() - t;
t = Date.now(); await call2('GET', '/admin/review/receipt/S5', null, adm2); const td = Date.now() - t;
console.log('SCALE synthetic: ' + big + ' receipts x ~150KB: queue ' + tq + 'ms, detail ' + td + 'ms, queue rows ' + q2.j.bookings.length);
ok(q2.s === 200 && tq < 3000 && td < 1000, 'bounded timings');
await new Promise(r => S.server.close(r));
console.log(`review-extra: ${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
