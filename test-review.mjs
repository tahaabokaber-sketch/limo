// مراجعة الإيصالات والمستندات: بيانات تركيبية فقط. لا قراءة آلية؛ الاقتراح يكتبه الأدمن ولا يغيّر قراراً.
import crypto from 'node:crypto';
import { createServer, seedAdmin } from './app/server.mjs';
let passed = 0, failed = 0; const ok = (c, n) => { c ? passed++ : (failed++, console.log('FAIL: ' + n)); };
process.env.MEAD_TRUST_PROXY = '1';
const { server, db } = createServer(':memory:');
seedAdmin(db, '01000000000', 'admin-demo-123');
await new Promise(r => server.listen(0, r));
const base = 'http://127.0.0.1:' + server.address().port + '/api'; let ip = 10;
const call = async (m, p, body, tok) => { const r = await fetch(base + p, { method: m, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.7.0.' + (ip++), ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };
const adm = (await call('POST', '/auth/login', { identifier: '01000000000', password: 'admin-demo-123' })).j.token;
const pas = await call('POST', '/auth/register', { role: 'passenger', name: 'راكب تركيبي', phone: '01055551001', password: 'synthetic-long-pass-2026' });
const pas2 = await call('POST', '/auth/register', { role: 'passenger', name: 'راكب تركيبي ٢', phone: '01055551002', password: 'synthetic-long-pass-2026' });
db.prepare("INSERT INTO users(id,role,name,phone,password_hash,status,car,plate) VALUES('Dsyn','driver','سائق تركيبي','01055552001','x','approved','ميكروباص','أ ب ج 123')").run();
db.prepare("INSERT INTO users(id,role,name,phone,password_hash,status,car,plate) VALUES('Dsyn2','driver','سائق آخر','01055552002','x','pending','ميكروباص','س ص ع 456')").run();
db.prepare("INSERT INTO trips(id,from_place,to_place,date,time,end,driver_id,fare,status,stops_json) VALUES('Tsyn','جهينة','الكوامل','2099-01-01','08:00','09:00','Dsyn',35,'open','[]')").run();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const bk = (id, pid, sender, seats = 1) => db.prepare("INSERT INTO bookings(id,trip_id,passenger_id,name,phone,stop,seats,fare,sender) VALUES(?,?,?,?,?,?,?,35,?)").run(id, 'Tsyn', pid, 'راكب', '01055551001', 'الموقف', seats, sender);
const rc = (id, buf) => db.prepare('INSERT INTO receipts(booking_id,mime,data,byte_size) VALUES(?,?,?,?)').run(id, 'image/png', buf, buf.length);
const p1 = pas.j.user.id, p2 = pas2.j.user.id;
bk('B1', p1, '01055551001'); rc('B1', png);
bk('B2', p2, '', 2); rc('B2', png);                 // نفس الصورة بالضبط، بلا مُرسِل
bk('B3', p2, '01055551002');                         // بلا إيصال
const g = async (k, id) => (await call('GET', `/admin/review/${k}/${id}`, null, adm));
const codes = r => r.j.flags.map(f => f.code);
// صلاحيات
ok((await call('GET', '/admin/review/receipt/B1', null, pas.j.token)).s === 403, 'passenger refused');
ok((await call('GET', '/admin/review/receipt/B1')).s === 401, 'anonymous refused');
ok((await call('POST', '/admin/review/receipt/B1/suggestions', { field: 'amount', value: '35' }, pas.j.token)).s === 403, 'passenger cannot add suggestion');
// الحالة الأولية: لا قراءات مختلقة
let r = await g('receipt', 'B1');
ok(r.s === 200 && r.j.ai.enabled === false, 'ai flag off');
ok(r.j.suggestions.length === 0, 'no fabricated suggestions');
ok(r.j.raw.sender === '01055551001' && r.j.raw.expected_amount === 35, 'raw fields separate');
ok(codes(r).includes('dup_image'), 'duplicate image flagged on B1');
ok(codes(await g('receipt', 'B2')).includes('dup_image') && codes(await g('receipt', 'B2')).includes('sender_missing'), 'dup + sender_missing on B2');
ok(codes(await g('receipt', 'B3')).includes('no_receipt'), 'no_receipt on B3');
// اقتراح: المصدر دائماً admin_typed، ولا مصدر آلي
r = await call('POST', '/admin/review/receipt/B1/suggestions', { field: 'amount', value: '40', source: 'model', model: 'fake' }, adm);
ok(r.s === 200, 'suggestion accepted');
let rr = await g('receipt', 'B1'); const s1 = rr.j.suggestions[0];
ok(s1.source === 'admin_typed' && s1.model === '' && !('confidence' in s1), 'source forced to admin_typed, no model/confidence');
ok(codes(rr).includes('amount_mismatch') && !codes(rr).includes('amount_unread'), 'amount mismatch flagged');
ok((await call('POST', '/admin/review/receipt/B1/suggestions', { field: 'amount', value: 'abc' }, adm)).s === 400, 'bad amount refused');
ok((await call('POST', '/admin/review/receipt/B1/suggestions', { field: 'bogus', value: '1' }, adm)).s === 400, 'bad field refused');
ok((await call('POST', '/admin/review/receipt/NOPE/suggestions', { field: 'amount', value: '35' }, adm)).s === 404, 'unknown booking 404');
// تصحيح بشري
ok((await call('POST', `/admin/review/suggestions/${s1.id}/resolve`, { status: 'corrected' }, adm)).s === 400, 'correction needs value');
ok((await call('POST', `/admin/review/suggestions/${s1.id}/resolve`, { status: 'corrected', final_value: '35' }, adm)).s === 200, 'corrected');
rr = await g('receipt', 'B1'); ok(rr.j.suggestions[0].status === 'corrected' && rr.j.suggestions[0].final_value === '35' && rr.j.suggestions[0].value === '40' && rr.j.suggestions[0].resolved_by, 'original kept, final + who recorded');
ok(!codes(rr).includes('amount_mismatch'), 'mismatch gone after human correction');
// رقم العملية مكرر
await call('POST', '/admin/review/receipt/B1/suggestions', { field: 'reference', value: 'TX-123 456' }, adm);
await call('POST', '/admin/review/receipt/B3/suggestions', { field: 'reference', value: 'tx123456' }, adm);
ok(codes(await g('receipt', 'B3')).includes('reference_used') && codes(await g('receipt', 'B1')).includes('reference_used'), 'reused reference flagged both ways');
const sd = (await g('receipt', 'B3')).j.suggestions[0];
await call('POST', `/admin/review/suggestions/${sd.id}/resolve`, { status: 'dismissed' }, adm);
ok(!codes(await g('receipt', 'B1')).includes('reference_used'), 'dismissed suggestion stops flagging');
// مُرسِل مختلف + غير واضح
await call('POST', '/admin/review/receipt/B1/suggestions', { field: 'sender', value: '01199998888', uncertain: true }, adm);
rr = await g('receipt', 'B1'); ok(codes(rr).includes('sender_mismatch') && codes(rr).includes('uncertain'), 'sender mismatch + uncertain');
// لا تأثير على الحجز أو الأرصدة
const before = JSON.stringify(db.prepare("SELECT status,fare,seats FROM bookings ORDER BY id").all());
ok(db.prepare("SELECT status FROM bookings WHERE id='B1'").get().status === 'pending', 'booking still pending');
ok(db.prepare('SELECT COUNT(*) n FROM ledger').get().n === 0, 'no ledger entry created');
// سائق
r = await g('driver', 'Dsyn'); ok(codes(r).includes('docs_missing') && codes(r).includes('photo_missing') && r.j.raw.plate === 'أ ب ج 123', 'driver missing docs, raw separate');
await call('POST', '/admin/review/driver/Dsyn/suggestions', { field: 'id_number', value: '29001011234567' }, adm);
await call('POST', '/admin/review/driver/Dsyn2/suggestions', { field: 'id_number', value: '29001011234567' }, adm);
await call('POST', '/admin/review/driver/Dsyn/suggestions', { field: 'license_expiry', value: '2020-01-01' }, adm);
await call('POST', '/admin/review/driver/Dsyn/suggestions', { field: 'name', value: 'اسم مختلف تماما' }, adm);
r = await g('driver', 'Dsyn'); ok(['id_duplicate', 'license_expired', 'name_mismatch'].every(c => codes(r).includes(c)), 'driver id dup, license expired, name mismatch');
ok(db.prepare("SELECT status FROM users WHERE id='Dsyn'").get().status === 'approved', 'driver status untouched');
ok((await call('GET', '/admin/review/driver/B1', null, adm)).s === 404, 'driver kind rejects booking id');
// الطابور
let q = await call('GET', '/admin/review-queue?filter=all', null, adm);
ok(q.j.counts.all === 3 && q.j.counts.with_receipt === 2 && q.j.counts.no_receipt === 1 && q.j.counts.flagged >= 2, 'queue counts ' + JSON.stringify(q.j.counts));
q = await call('GET', '/admin/review-queue?filter=no_receipt', null, adm); ok(q.j.bookings.length === 1 && q.j.bookings[0].id === 'B3', 'no_receipt filter');
ok((await call('GET', '/admin/review-queue?filter=zzz', null, adm)).s === 400, 'bad filter refused');
ok((await call('GET', '/admin/review-queue', null, pas.j.token)).s === 403, 'queue admin only');
// تدقيق
ok(db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action IN ('reviewSuggest','reviewResolve')").get().n >= 8, 'audited');
// القرار اليدوي القائم ما زال يعمل
ok((await call('POST', '/bookings/B1/review', { status: 'approved' }, adm)).s === 200, 'existing manual review still works');
console.log(`review: ${passed} passed, ${failed} failed`); server.close(); process.exit(failed ? 1 : 0);
