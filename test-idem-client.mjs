// عدم تكرار الحجز عند ضياع الرد: عميل الواجهة الحقيقي (api-client) ضد الخادم الحقيقي + مخزن وهمي بحقن أعطال. لا Turso ولا الموقع الحي.
process.env.MEAD_DEMO = '1'; process.env.MEAD_TRUST_PROXY = '1';
import { DRV } from './test-docs.mjs';
import { createServer, seedAdmin } from './app/server.mjs';
import { openDurable } from './app/durable.mjs';
import { openDb } from './app/db.mjs';
import { createClient } from './ui/src/api-client.js';
let passed = 0, failed = 0;
const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const boot = { schema: d => openDb(null, d), open: d => openDb(null, d) };
const exits = []; const realExit = process.exit; process.exit = c => { exits.push(c); };
const origErr = console.error; console.error = () => {};
const mem = new Map(); globalThis.localStorage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
class Store {
  constructor() { this.journal = []; this.snap = null; this.mode = null; }
  async init() {} async getSnapMeta() { return null; } async readSnap() {} async readJournal(a) { return this.journal.filter(j => j.seq > a); }
  async appendJournal(s, d) { return this.appendJournalBatch([{ seq: s, data: d }]); }
  async appendJournalBatch(es) { await sleep(15); if (this.mode === 'fail') throw new Error('rejected'); for (const e of es) this.journal.push({ seq: e.seq, data: Buffer.from(e.data) }); if (this.mode === 'lost') throw new Error('timeout after commit'); }
  async writeSnapshot() {} async run() { return [{ rows: [[{ type: 'integer', value: '0' }]] }]; } cell(c) { return Number(c.value); }
}
let ipn = Math.floor(Math.random() * 60000);
async function start(store, path) {
  const d = await openDurable(store, path, boot); d.store = store;
  const { server, db } = createServer(null, d); seedAdmin(db, '01000000000', 'admin-demo-123'); await d.commit();
  await new Promise(r => server.listen(0, r));
  return { server, db, base: 'http://127.0.0.1:' + server.address().port };
}
// fetch مُعترَض: يمرّر للخادم الحقيقي ثم يُسقط الرد (lostack) أو يُسقط الطلب قبل الإرسال (dropreq)
const realFetch = globalThis.fetch; let netMode = null, sent = [];
globalThis.fetch = async (u, o = {}) => {
  const h = { ...(o.headers || {}), 'x-forwarded-for': '10.7.' + (ipn++ >> 8 & 255) + '.' + (ipn & 255) };
  sent.push({ url: String(u), key: h['idempotency-key'] });
  if (netMode === 'dropreq' && h['idempotency-key']) throw new TypeError('fetch failed');
  const r = await realFetch(u, { ...o, headers: h });
  if (netMode === 'lostack' && h['idempotency-key']) { await r.text(); throw new TypeError('fetch failed'); }
  return r;
};
const raw = (base, m, p, tk, body, key) => realFetch(base + '/api' + p, { method: m, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.8.0.' + (ipn++ & 255), ...(tk ? { authorization: 'Bearer ' + tk } : {}), ...(key ? { 'idempotency-key': key } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async r => ({ status: r.status, json: await r.json().catch(() => ({})) }));
const tomorrow = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const _rn = Date.now; let _off = 0; Date.now = () => _rn() + _off;
async function world(base, nUsers = 2, seats = 14) {
  mem.clear(); _off += 3 * 60e3; // كتلة جديدة: تخزين محلي نظيف ونافذة معدّل جديدة (حدّ الحساب 10/دقيقة عالمي)
  const AT = (await raw(base, 'POST', '/auth/login', null, { identifier: '01000000000', password: 'admin-demo-123' })).json.token;
  const dr = (await raw(base, 'POST', '/auth/driver/apply', null, { ...DRV, name: 'سائق اختبار أول', phone: '01033333333', password: 'driver1x-longpass-2026' })).json.user;
  await raw(base, 'POST', '/admin/drivers/' + dr.id + '/status', AT, { status: 'approved' });
  const TD = (await raw(base, 'POST', '/auth/login', null, { identifier: '01033333333', password: 'driver1x-longpass-2026' })).json.token;
  const trip = (await raw(base, 'POST', '/trips', TD, { from: 'جهينة', to: 'الكوامل', date: tomorrow, time: '07:00', end: '07:50' })).json.trips[0];
  const users = [];
  for (let i = 0; i < nUsers; i++) { const c = createClient(base); const r = await c.register({ name: 'راكب رقم ' + i + ' اختبار', phone: '010' + String(40000000 + i), password: 'pass1234-longpass-2026', method: 'فودافون كاش' }); users.push({ c, id: r.user.id, tk: r.token }); }
  return { trip, users };
}
const bk = (W, over = {}) => ({ trip_id: W.trip.id, stop: W.trip.stops[0].name, seats: 1, name: 'راكب اختبار ثنائي', phone: '01040000000', sender: '01111111111', method: 'فودافون كاش', landmark: '', receipt: 'data:image/png;base64,AAAA', ...over });
const cnt = (db, uid) => db.prepare('SELECT COUNT(*) n FROM bookings WHERE passenger_id=?').get(uid).n;
const pend = () => Object.keys(JSON.parse(mem.get('mead.pendingIdem') || '{}')).length;

// 1) ضغطتان متتاليتان = حجز واحد
{
  const store = new Store(); const S = await start(store, '/tmp/ic1.db'); const W = await world(S.base); const u = W.users[0];
  const [a, b] = await Promise.all([u.c.book(bk(W)), u.c.book(bk(W))]);
  ok(cnt(S.db, u.id) === 1 && a.booking?.id === b.booking?.id, 'double click -> one booking, same result');
  ok(pend() === 0, 'pending key cleared after success');
  // 2) حجز متعمَّد ثانٍ بنفس البيانات بعد النجاح = حجز مستقل (السلوك الحالي للمنتج)
  await u.c.book(bk(W));
  ok(cnt(S.db, u.id) === 2, 'deliberate second identical booking after success is independent (product behaviour preserved)');
  // 3) مقاعد متعددة مستقلة
  await u.c.book(bk(W, { seats: 3 }));
  ok(cnt(S.db, u.id) === 3, 'multi-seat booking independent');
  S.server.close();
}
// 4) ضياع الرد (الخادم نفّذ) ثم إعادة المحاولة؛ ثم «إعادة تحميل» بعميل جديد
{
  const store = new Store(); const S = await start(store, '/tmp/ic4.db'); const W = await world(S.base); const u = W.users[0];
  netMode = 'lostack'; sent = [];
  let err; try { await u.c.book(bk(W)); } catch (e) { err = e; }
  ok(err?.ambiguous === true && /تأكد/.test(err.message), 'lost ack -> ambiguous error asking to check the list first');
  ok(cnt(S.db, u.id) === 1 && pend() === 1, 'server executed once, key kept pending');
  netMode = null;
  const c2 = createClient(S.base); c2.setToken(u.tk); await c2.me(); // إعادة تحميل الصفحة: عميل جديد بنفس localStorage
  const r = await c2.book(bk(W));
  ok(cnt(S.db, u.id) === 1 && r.booking?.id, 'retry after reload with same data -> still ONE booking (replayed)');
  ok(pend() === 0, 'pending key cleared after the recovered success');
  // 5) الطلب لم يصل أصلاً: إعادة المحاولة تنفّذ مرة واحدة
  netMode = 'dropreq'; try { await u.c.book(bk(W, { seats: 2 })); } catch {}
  ok(cnt(S.db, u.id) === 1, 'request lost before reaching server: nothing booked'); netMode = null;
  await u.c.book(bk(W, { seats: 2 })); ok(cnt(S.db, u.id) === 2, 'retry then books exactly once');
  // 6) بعد فشل غامض، تعديل البيانات = طلب جديد مستقل
  netMode = 'lostack'; try { await u.c.book(bk(W, { seats: 4 })); } catch {} netMode = null;
  await u.c.book(bk(W, { seats: 5 })); ok(cnt(S.db, u.id) === 4, 'changed data after ambiguous failure is a new independent booking (' + cnt(S.db, u.id) + ')');
  S.server.close();
}
// 7) لا مهلة انتهاء: بعد ساعات/أيام يبقى المفتاح المعلّق ويمنع التكرار؛ ولا يحوي التخزين المحلي بياناتك
{
  const store = new Store(); const S = await start(store, '/tmp/ic7.db'); const W = await world(S.base); const u = W.users[0];
  const body = bk(W, { name: 'اسم سري ثنائي', sender: '01999888777', phone: '01055566677' });
  netMode = 'lostack'; try { await u.c.book(body); } catch {} netMode = null;
  const stored = mem.get('mead.pendingIdem');
  ok(!/سري|01999888777|01055566677|AAAA|data:image/.test(stored), 'local storage holds no name/phone/receipt plaintext: ' + stored.slice(0, 120));
  const { createHash } = await import('node:crypto');
  const want = createHash('sha256').update('u:' + u.id + '\nPOST /bookings\n' + JSON.stringify(body)).digest('hex');
  ok(Object.keys(JSON.parse(stored)).includes(want), 'fingerprint is the real SHA-256 of (account, endpoint, payload)');
  const realNow = Date.now; Date.now = () => realNow() + 3 * 864e5;
  await u.c.book(body); Date.now = realNow;
  ok(cnt(S.db, u.id) === 1, 'unresolved key survives 3 days: retry still replays, ONE booking');
  S.server.close();
}
// 7b) الحساب: مستخدم آخر على نفس الجهاز لا يرث مفتاح غيره، وإعادة دخول نفس المستخدم تحتفظ به
{
  const store = new Store(); const S = await start(store, '/tmp/ic7b.db'); const W = await world(S.base, 2); const [a, b] = W.users;
  netMode = 'lostack'; sent = []; try { await a.c.book(bk(W)); } catch {} netMode = null;
  const keyA = sent.find(x => x.key)?.key;
  const lg = createClient(S.base); await lg.login('010' + '40000000', 'pass1234-longpass-2026'); // نفس المستخدم a بعد خروج/دخول جديد (رمز جديد)
  sent = []; await lg.book(bk(W));
  ok(sent.find(x => x.key)?.key === keyA && cnt(S.db, a.id) === 1, 'same user after logout/login reuses the unresolved key -> one booking');
  netMode = 'lostack'; try { await a.c.book(bk(W, { seats: 2 })); } catch {} netMode = null;
  sent = []; await b.c.book(bk(W, { seats: 2 }));
  ok(sent.find(x => x.key)?.key !== undefined && cnt(S.db, b.id) === 1 && cnt(S.db, a.id) === 2, 'a different user on the same device with the same payload books independently (own key)');
  S.server.close();
}
// 7c) لا مفاتيح ثابتة للسحب والشكاوى والإلغاء وسجلات الاسترداد وإجراءات الرحلة
{
  const store = new Store(); const S = await start(store, '/tmp/ic7c.db'); const W = await world(S.base, 1); const u = W.users[0];
  netMode = 'lostack'; sent = [];
  for (let k = 0; k < 2; k++) { try { await u.c.complain('شكوى اختبار'); } catch {} }
  const kk = sent.filter(x => x.key).map(x => x.key); ok(kk.length === 2 && kk[0] !== kk[1], 'complaint: no stable key reuse'); 
  const D = createClient(S.base); await D.login('01033333333', 'driver1x-longpass-2026'); sent = [];
  for (let k = 0; k < 2; k++) { try { await D.withdraw({ amount: 10, method: 'فودافون كاش', account: '01012345678' }); } catch {} }
  const wk = sent.filter(x => x.key).map(x => x.key); ok(wk.length === 2 && wk[0] !== wk[1], 'withdraw: no stable key reuse (unchanged behaviour)');
  sent = []; for (let k = 0; k < 2; k++) { try { await D.tripAction(W.trip.id, 'start', {}); } catch {} try { await u.c.cancelBooking('B-x'); } catch {} }
  const tk = sent.filter(x => x.key).map(x => x.key); ok(tk.length === 4 && new Set(tk).size === 4, 'trip actions/cancel: no stable key reuse');
  netMode = null; ok(pend() === 0, 'nothing persisted for those actions');
  S.server.close();
}
// 7d) 500 من الخادم = رد نهائي (الخادم يتراجع عن المعاملة ويسجّل الفشل تحت المفتاح): يُمسح المفتاح
{
  const store = new Store(); const S = await start(store, '/tmp/ic7d.db'); const W = await world(S.base, 1); const u = W.users[0];
  const f = globalThis.fetch; globalThis.fetch = async (url, o = {}) => (o.method === 'POST' && /\/bookings$/.test(String(url))) ? new Response(JSON.stringify({ error: 'خطأ داخلي' }), { status: 500 }) : f(url, o);
  let err; try { await u.c.book(bk(W)); } catch (e) { err = e; }
  globalThis.fetch = f;
  ok(err?.status === 500 && !err.ambiguous && pend() === 0, '500 is final for these endpoints (handler is one rolled-back transaction); key cleared');
  S.server.close();
}
// 8) المفتاح نفسه بمحتوى مختلف = 409 من الخادم
{
  const store = new Store(); const S = await start(store, '/tmp/ic8.db'); const W = await world(S.base); const u = W.users[0];
  const a = await raw(S.base, 'POST', '/bookings', u.tk, bk(W), 'same-key'); const b = await raw(S.base, 'POST', '/bookings', u.tk, bk(W, { seats: 2 }), 'same-key');
  ok(a.status === 200 && b.status === 409 && cnt(S.db, u.id) === 1, 'same key + different payload -> 409, nothing created: ' + b.status);
  S.server.close();
}
// 9) رفض السعة: رد نهائي يمسح المفتاح، وإعادة المحاولة لاحقاً تنفّذ
{
  const store = new Store(); const S = await start(store, '/tmp/ic9.db'); const W = await world(S.base, 2); const [u, v] = W.users;
  await v.c.book(bk(W, { seats: 13, phone: '01040000001' }));
  let err; try { await u.c.book(bk(W, { seats: 2 })); } catch (e) { err = e; }
  ok(err && !err.ambiguous && err.status === 400 && pend() === 0, 'rejected for capacity: definitive error, key cleared: ' + err?.status);
  ok(cnt(S.db, u.id) === 0, 'nothing booked');
  const one = await u.c.book(bk(W, { seats: 1 })); ok(one.booking && cnt(S.db, u.id) === 1, 'a valid booking after rejection works');
  S.server.close();
}
// 10) فشل التخزين الدائم (503): غامض؛ بعد إعادة التشغيل نفس البيانات = حجز واحد
for (const mode of ['lost', 'fail']) {
  const store = new Store(); let S = await start(store, '/tmp/ic10' + mode + '.db'); const W = await world(S.base); const u = W.users[0];
  store.mode = mode; exits.length = 0;
  let err; try { await u.c.book(bk(W)); } catch (e) { err = e; }
  await sleep(120); S.server.close(); store.mode = null;
  ok(err?.status === 503 && err.ambiguous === true && /تأكد/.test(err.message), mode + ': 503 is ambiguous and tells the user to check first');
  S = await start(store, '/tmp/ic10' + mode + 'b.db');
  const c2 = createClient(S.base); c2.setToken(u.tk); await c2.me();
  const before = cnt(S.db, u.id);
  const r = await c2.book(bk(W));
  ok(before === (mode === 'lost' ? 1 : 0) && cnt(S.db, u.id) === 1 && r.booking, mode + ': after restart (had ' + before + ') retry gives exactly one booking');
  S.server.close();
}
console.error = origErr; process.exit = realExit; globalThis.fetch = realFetch;
console.log(passed + ' passed, ' + failed + ' failed'); realExit(failed ? 1 : 0);
