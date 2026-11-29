// اختبار التجميع (group commit) والحماية: معزول تماماً (ذاكرة + مخزن وهمي)، لا Turso ولا الموقع الحي.
process.env.MEAD_DEMO = '1'; process.env.MEAD_TRUST_PROXY = '1';
import { DRV } from './test-docs.mjs';
import { createServer, seedAdmin } from './app/server.mjs';
import { openDurable, TursoStore } from './app/durable.mjs';
import { openDb } from './app/db.mjs';
import { runDailyBackup } from './app/daily-backup.mjs';

let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const boot = { schema: d => openDb(null, d), open: d => openDb(null, d) };
const exits = []; const realExit = process.exit; process.exit = c => { exits.push(c); };
const origErr = console.error; console.error = () => {};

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
async function mk(store, path) {
  const d = await openDurable(store, path, boot);
  d.store = store;
  const { server, db } = createServer(null, d);
  seedAdmin(db, '01000000000', 'admin-demo-123'); await d.commit();
  await new Promise(r => server.listen(0, r));
  const base = 'http://127.0.0.1:' + server.address().port + '/api';
  let ipn = Math.floor(Math.random() * 60000);
  const call = async (m, p, { token, body, ip, idem } = {}) => {
    const t0 = performance.now();
    const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', 'x-forwarded-for': ip || '10.0.' + (ipn++ >> 8 & 255) + '.' + (ipn & 255), ...(token ? { authorization: 'Bearer ' + token } : {}), ...(idem ? { 'idempotency-key': idem } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})), ms: performance.now() - t0, at: performance.now() };
  };
  return { d, server, db, call, store };
}
const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
async function seedWorld(S, nTrips = 4, nUsers = 40) {
  const { call } = S;
  const AT = (await call('POST', '/auth/login', { body: { identifier: '01000000000', password: 'admin-demo-123' } })).json.token;
  const dr = (await call('POST', '/auth/driver/apply', { body: { ...DRV, name: 'سائق اختبار أول', phone: '01033333333', password: 'driver1x-longpass-2026' } })).json.user;
  await call('POST', '/admin/drivers/' + dr.id + '/status', { token: AT, body: { status: 'approved' } });
  const TD = (await call('POST', '/auth/login', { body: { identifier: '01033333333', password: 'driver1x-longpass-2026' } })).json.token;
  const trips = [];
  for (let h = 0; h < nTrips; h++) trips.push((await call('POST', '/trips', { token: TD, body: { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: String(5 + h).padStart(2, '0') + ':00', end: String(5 + h).padStart(2, '0') + ':50' } })).json.trips[0]);
  const users = [];
  for (let i = 0; i < nUsers; i++) { const ph = '010' + String(30000000 + i); const r = await call('POST', '/auth/register', { body: { role: 'passenger', name: 'راكب رقم ' + i + ' اختبار', phone: ph, password: 'pass1234-longpass-2026', method: 'فودافون كاش' } }); users.push({ ph, tk: r.json.token, id: r.json.user?.id }); }
  return { AT, TD, trips, users };
}
const count = (db, sql) => db.prepare(sql).get().n;
const bookBody = (W, u, i, t = i % W.trips.length) => ({ trip_id: W.trips[t].id, stop: W.trips[t].stops[0].name, seats: 1, name: 'راكب ' + i + ' اختبار', phone: u.ph });

// 1) رد الكتابة بعد الحفظ الدائم + دفعات فعلية + تتابع seq + استرجاع
{
  const store = new Fake(60);
  const S = await mk(store, '/tmp/gc1.db'); const W = await seedWorld(S, 4, 40);
  const callsBefore = store.calls, writesBefore = store.writes;
  const results = await Promise.all(W.users.map((u, i) => S.call('POST', '/bookings', { token: u.tk, body: bookBody(W, u, i) }).then(r => ({ ...r, durableAtAck: store.writes }))));
  ok(results.filter(r => r.status === 200).length === 40, '40 concurrent bookings succeed');
  ok(results.every(r => r.durableAtAck >= writesBefore + 1), 'ack only after its batch is durable');
  const wr = store.writes - writesBefore, cl = store.calls - callsBefore;
  ok(wr >= 40, 'each booking journaled (' + wr + ')'); ok(cl < wr / 4, 'batched: ' + wr + ' entries in ' + cl + ' store calls');
  const seqs = store.journal.map(j => j.seq); ok(seqs.every((s, i) => i === 0 || s === seqs[i - 1] + 1), 'journal seq contiguous'); ok(new Set(seqs).size === seqs.length, 'no duplicate seq');
  const S2 = await mk(store, '/tmp/gc1b.db');
  ok(count(S2.db, 'SELECT COUNT(*) n FROM bookings') === 40, 'crash recovery restores all 40 acknowledged bookings');
  ok(count(S2.db, 'SELECT COUNT(*) n FROM users') === count(S.db, 'SELECT COUNT(*) n FROM users'), 'replayed users equal');
  S.server.close(); S2.server.close();
}
// 2) قراءة متسقة
{
  const store = new Fake(300);
  const S = await mk(store, '/tmp/gc2.db'); const W = await seedWorld(S, 2, 4);
  const idle = await S.call('GET', '/trips', { token: W.users[0].tk });
  ok(idle.ms < 100, 'read with nothing pending is immediate: ' + Math.round(idle.ms) + 'ms');
  const w = S.call('POST', '/bookings', { token: W.users[1].tk, body: bookBody(W, W.users[1], 1, 0) });
  await sleep(30);
  const r = await S.call('GET', '/bookings', { token: W.users[1].tk }); const wr = await w;
  ok(wr.status === 200 && r.json.bookings?.length === 1, 'read sees the pending booking');
  ok(r.ms > 150, 'that read was held until the booking was durable: ' + Math.round(r.ms) + 'ms');
  ok(Math.abs(r.at - wr.at) < 60, 'reader and writer released together');
  S.server.close();
}
// 3) فشل المخزن
{
  const store = new Fake(20);
  const S = await mk(store, '/tmp/gc3.db'); const W = await seedWorld(S, 2, 12);
  store.failAfter = store.writes; exits.length = 0;
  const rs = await Promise.all(W.users.slice(0, 6).map((u, i) => S.call('POST', '/bookings', { token: u.tk, body: bookBody(W, u, i, 0) })));
  ok(rs.every(r => r.status === 503), 'unflushed writes answer 503, none falsely acknowledged: ' + rs.map(r => r.status).join(','));
  await sleep(120); ok(exits.includes(1), 'server stops itself after durable failure');
  const after = await S.call('POST', '/bookings', { token: W.users[7].tk, body: bookBody(W, W.users[7], 7, 1) });
  ok(after.status === 503, 'later writes refused after failure: ' + after.status);
  const S2 = await mk(store, '/tmp/gc3b.db');
  ok(count(S2.db, 'SELECT COUNT(*) n FROM bookings') === 0, 'restart contains no unacknowledged bookings');
  S.server.close(); S2.server.close();
}
// 4) لقطة يومية وضغط أثناء حمل
{
  const store = new Fake(25);
  const S = await mk(store, '/tmp/gc4.db'); const W = await seedWorld(S, 4, 40);
  const load = Promise.all(W.users.map((u, i) => S.call('POST', '/bookings', { token: u.tk, body: bookBody(W, u, i) })));
  await sleep(40);
  const snapRes = await runDailyBackup(S.d, store, { now: new Date('2026-11-25T08:00:00Z'), tmp: '/tmp/gc4-daily.db' }).catch(e => ({ err: e.message }));
  await load;
  ok(!snapRes.err, 'daily backup during load ok: ' + (snapRes.err || ''));
  await S.d.compact('/tmp/gc4-snap.db');
  const more = await Promise.all(W.users.slice(0, 10).map(u => S.call('GET', '/bookings', { token: u.tk })));
  ok(more.every(r => r.status === 200), 'reads fine after compaction');
  const S2 = await mk(store, '/tmp/gc4b.db');
  ok(count(S2.db, 'SELECT COUNT(*) n FROM bookings') === count(S.db, 'SELECT COUNT(*) n FROM bookings'), 'snapshot+journal replay == live bookings');
  ok(count(S2.db, 'SELECT COUNT(*) n FROM audit_log') === count(S.db, 'SELECT COUNT(*) n FROM audit_log'), 'audit rows equal after replay');
  ok(S2.db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'integrity ok');
  S.server.close(); S2.server.close();
}
// 5) idempotency بالتزامن
{
  const S = await mk(new Fake(40), '/tmp/gc5.db'); const W = await seedWorld(S, 1, 2);
  const st = await Promise.all([1, 2, 3, 4, 5].map(() => S.call('POST', '/bookings', { token: W.users[0].tk, idem: 'dup-1', body: { ...bookBody(W, W.users[0], 0), seats: 2 } }).then(r => r.status)));
  ok(st.every(s => s === 200), 'duplicates return same success: ' + st.join(','));
  ok(count(S.db, 'SELECT COUNT(*) n FROM bookings') === 1, 'exactly one booking from 5 identical concurrent submissions');
  S.server.close();
}
// 6) حماية الدخول
{
  const S = await mk(new Fake(0), '/tmp/gc6.db'); const W = await seedWorld(S, 1, 120);
  const rs = [];
  for (let i = 0; i < 120; i += 20) rs.push(...await Promise.all(W.users.slice(i, i + 20).map(u => S.call('POST', '/auth/login', { ip: '41.1.1.1', body: { identifier: u.ph, password: 'pass1234-longpass-2026' } }))));
  ok(rs.filter(r => r.status === 200).length === 120, '120 successful logins from one shared IP allowed: ' + rs.filter(r => r.status === 200).length);
  const bad = [];
  for (let i = 0; i < 110; i++) bad.push((await S.call('POST', '/auth/login', { ip: '41.2.2.2', body: { identifier: '0109999' + String(1000 + i), password: 'wrongpass1' } })).status);
  ok(bad.slice(0, 100).every(s => s === 401 || s === 400) && bad.slice(100).every(s => s === 429), 'failed-login flood blocked after 100: ' + [...new Set(bad)].join(','));
  ok((await S.call('POST', '/auth/login', { ip: '41.2.2.2', body: { identifier: W.users[1].ph, password: 'pass1234-longpass-2026' } })).status === 429, 'valid login from a flooding IP is also held for the window (documented residual)');
  ok((await S.call('POST', '/auth/login', { ip: '41.3.3.3', body: { identifier: W.users[0].ph, password: 'pass1234-longpass-2026' } })).status === 200, 'other IPs unaffected');
  const one = []; for (let i = 0; i < 14; i++) one.push((await S.call('POST', '/auth/login', { body: { identifier: W.users[5].ph, password: 'badpass' + i } })).status);
  ok(one.slice(10).every(s => s === 429), 'single-account guessing limited to 10/min across IPs: ' + one.join(','));
  S.server.close();
}
// 7) TursoStore
{
  const sent = []; const f = globalThis.fetch;
  globalThis.fetch = async (u, o) => { const b = JSON.parse(o.body); sent.push(b); return { ok: true, json: async () => ({ results: [...b.requests.filter(x => x.type === 'execute').map(() => ({ type: 'ok', response: { result: { rows: [] } } })), { type: 'ok' }] }) }; };
  const t = new TursoStore('libsql://x.example', 'tok');
  await t.appendJournalBatch([{ seq: 5, data: new Uint8Array([1, 2]) }, { seq: 6, data: new Uint8Array([3]) }, { seq: 7, data: new Uint8Array(1024 * 600) }]);
  globalThis.fetch = f;
  const ex = sent[0].requests.filter(x => x.type === 'execute').map(x => x.stmt.sql);
  ok(sent.length === 1 && ex.length === 1 && /^INSERT INTO journal\(seq,part,data\) VALUES (\(\?,\?,\?\),){3}\(\?,\?,\?\)$/.test(ex[0]), 'whole batch is ONE atomic multi-row INSERT statement (no partial batch): ' + ex.length);
  ok(sent[0].requests.filter(x => x.type === 'execute')[0].stmt.args.length === 12, '4 rows x 3 args (3 entries, one split in 2 parts)');
}

class LostAck extends Fake {
  async appendJournalBatch(entries) {
    if (this.mode === 'lost') { for (const e of entries) this.journal.push({ seq: e.seq, data: Buffer.from(e.data) }); throw new Error('timeout after remote commit'); }
    if (this.mode === 'fail') throw new Error('remote rejected');
    return super.appendJournalBatch(entries);
  }
}
const bookingsOf = db => db.prepare('SELECT passenger_id, trip_id FROM bookings').all().length;
// 8) نتيجة غامضة: الحفظ البعيد نجح لكن الرد ضاع
for (const mode of ['lost', 'fail']) {
  const store = new LostAck(20); const S = await mk(store, '/tmp/gc8' + mode + '.db'); const W = await seedWorld(S, 1, 2);
  exits.length = 0; store.mode = mode;
  const r1 = await S.call('POST', '/bookings', { token: W.users[0].tk, idem: 'amb-1', body: bookBody(W, W.users[0], 0) });
  await sleep(120);
  ok(r1.status === 503, mode + ': ambiguous store outcome -> client gets 503, never a success: ' + r1.status);
  ok(exits.length >= 1, mode + ': server stops itself');
  S.server.close(); store.mode = null;
  const S2 = await mk(store, '/tmp/gc8' + mode + 'b.db');
  const expected = mode === 'lost' ? 1 : 0;
  ok(bookingsOf(S2.db) === expected, mode + ': after restart store is the truth: ' + bookingsOf(S2.db) + ' booking(s), expected ' + expected);
  const r2 = await S2.call('POST', '/bookings', { token: W.users[0].tk, idem: 'amb-1', body: bookBody(W, W.users[0], 0) });
  ok(r2.status === 200 && bookingsOf(S2.db) === 1, mode + ': retry with SAME idempotency key -> ok and exactly one booking: ' + r2.status + '/' + bookingsOf(S2.db));
  const r3 = await S2.call('POST', '/bookings', { token: W.users[0].tk, idem: 'amb-new', body: bookBody(W, W.users[0], 0) });
  console.log('  info ' + mode + ': retry with a NEW key after restart -> status ' + r3.status + ', bookings ' + bookingsOf(S2.db) + (r3.json.error ? ' (' + r3.json.error + ')' : ''));
  S2.server.close();
}
// 9) حدود الدفعة + أحجام كبيرة + تتابع seq + استرجاع مطابق
{
  const sizes = []; const store = new Fake(25); const orig = store.appendJournalBatch.bind(store);
  store.appendJournalBatch = async es => { sizes.push({ n: es.length, bytes: es.reduce((a, e) => a + e.data.length, 0) }); return orig(es); };
  const boot9 = { schema: d => d.exec('CREATE TABLE IF NOT EXISTS zz(id INTEGER PRIMARY KEY, x BLOB)'), open: d => d.exec('CREATE TABLE IF NOT EXISTS zz(id INTEGER PRIMARY KEY, x BLOB)') };
  const d = await openDurable(store, '/tmp/gc9.db', boot9);
  d.db.exec('CREATE TABLE IF NOT EXISTS zz(id INTEGER PRIMARY KEY, x BLOB)'); await d.commit();
  sizes.length = 0; const ps = [];
  for (let i = 1; i <= 150; i++) { d.db.prepare('INSERT INTO zz VALUES(?,?)').run(i, new Uint8Array(10)); ps.push(d.commit()); }
  for (let i = 1001; i <= 1004; i++) { d.db.prepare('INSERT INTO zz VALUES(?,?)').run(i, Buffer.alloc(600 * 1024, i % 250)); ps.push(d.commit()); }
  d.db.prepare('INSERT INTO zz VALUES(?,?)').run(2001, Buffer.alloc(1300 * 1024, 7)); ps.push(d.commit());
  d.db.prepare('INSERT INTO zz VALUES(?,?)').run(2002, Buffer.alloc(1, 9)); ps.push(d.commit());
  await Promise.all(ps);
  ok(sizes.every(b => b.n <= 64), 'no batch exceeds 64 entries: max ' + Math.max(...sizes.map(b => b.n)));
  ok(sizes.every(b => b.n === 1 || b.bytes <= 1024 * 1024), 'no multi-entry batch exceeds 1 MB: max multi ' + Math.max(0, ...sizes.filter(b => b.n > 1).map(b => b.bytes)));
  const seqs = store.journal.map(j => j.seq);
  ok(seqs.every((q, i) => i === 0 || q === seqs[i - 1] + 1), 'journal seq contiguous, ' + seqs.length + ' entries incl. 1.3 MB entry');
  const want = d.db.prepare('SELECT id, length(x) l FROM zz ORDER BY id').all(); const wantSum = d.db.prepare('SELECT sum(length(x)) s FROM zz').get().s;
  const d2 = await openDurable(store, '/tmp/gc9b.db', boot9);
  const got = d2.db.prepare('SELECT id, length(x) l FROM zz ORDER BY id').all();
  ok(JSON.stringify(got) === JSON.stringify(want) && d2.db.prepare('SELECT sum(length(x)) s FROM zz').get().s === wantSum, 'restart replay reproduces all ' + got.length + ' rows exactly');
}
// 10) إعادة الرد المخزَّن لا تُسلَّم قبل أن يصبح الأصل دائماً
{
  const store = new Fake(300); const S = await mk(store, '/tmp/gc10.db'); const W = await seedWorld(S, 1, 2);
  const w0 = store.writes;
  const p1 = S.call('POST', '/bookings', { token: W.users[0].tk, idem: 'h-1', body: bookBody(W, W.users[0], 0) });
  await sleep(60);
  const before = store.writes; const p2 = S.call('POST', '/bookings', { token: W.users[0].tk, idem: 'h-1', body: bookBody(W, W.users[0], 0) }).then(r => ({ ...r, w: store.writes }));
  const [r1, r2] = await Promise.all([p1, p2]);
  ok(before === w0 && r2.w > w0 && r2.status === 200 && r1.status === 200, 'idempotent replay of a not-yet-durable request waits for durability (writes ' + w0 + '->' + r2.w + ')');
  ok(bookingsOf(S.db) === 1, 'still one booking');
  S.server.close();
}
// 11) فشل في منتصف التدفق: كل ما رُدَّ بنجاح موجود بعد الإقلاع، وكل ما رُدَّ بفشل غير موجود
{
  const store = new LostAck(30); const S = await mk(store, '/tmp/gc11.db'); const W = await seedWorld(S, 2, 40);
  exits.length = 0; store.failAfter = store.writes + 15;
  const rs = await Promise.all(W.users.map((u, i) => S.call('POST', '/bookings', { token: u.tk, body: bookBody(W, u, i, i % 2) })));
  await sleep(150);
  const okIdx = rs.map((r, i) => r.status === 200 ? i : -1).filter(i => i >= 0), badIdx = rs.map((r, i) => r.status !== 200 ? i : -1).filter(i => i >= 0);
  ok(okIdx.length > 0 && badIdx.length > 0, 'mixed outcome: ' + okIdx.length + ' acknowledged, ' + badIdx.length + ' refused (' + [...new Set(rs.map(r => r.status))] + ')');
  S.server.close(); store.failAfter = Infinity;
  const S2 = await mk(store, '/tmp/gc11b.db');
  const have = new Set(S2.db.prepare('SELECT passenger_id AS user_id FROM bookings').all().map(x => x.user_id));
  ok(okIdx.every(i => have.has(W.users[i].id)), 'every acknowledged booking survived the restart');
  ok(badIdx.every(i => !have.has(W.users[i].id)), 'no refused booking appeared after restart');
  const seqs = store.journal.map(j => j.seq); ok(seqs.every((q, i) => i === 0 || q === seqs[i - 1] + 1), 'journal seq contiguous after failure');
  ok(S2.db.prepare('PRAGMA integrity_check').get().integrity_check === 'ok', 'integrity ok after restart');
  S2.server.close();
}
// 12) حماية الدخول: قبل الحد لا يُحجب مستخدم صحيح، وجوجل
{
  const realNow = Date.now; Date.now = () => realNow() + 3 * 3600e3; // نافذة معدّل جديدة (حدّ الحساب 10/دقيقة عالمي ومشترك بين كتل الاختبار)
  const S = await mk(new Fake(0), '/tmp/gc12.db'); const W = await seedWorld(S, 1, 3);
  for (let i = 0; i < 99; i++) await S.call('POST', '/auth/login', { ip: '41.9.9.9', body: { identifier: '0108888' + String(1000 + i), password: 'wrongpass1' } });
  ok((await S.call('POST', '/auth/login', { ip: '41.9.9.9', body: { identifier: W.users[0].ph, password: 'pass1234-longpass-2026' } })).status === 200, 'valid login still works from an IP with 99 failures in the window');
  const g = []; for (let i = 0; i < 105; i++) g.push((await S.call('POST', '/auth/google', { ip: '41.8.8.8', body: { credential: 'bad' + i } })).status);
  ok(g.at(-1) === 429 || g.includes(429), 'Google sign-in failures are throttled too: ' + [...new Set(g)]);
  Date.now = realNow; S.server.close();
}
console.error = origErr; process.exit = realExit;
console.log(passed + ' passed, ' + failed + ' failed');
realExit(failed ? 1 : 0);
