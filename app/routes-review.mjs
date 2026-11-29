// تجهيز مراجعة الإيصالات ومستندات السائقين: اقتراحات بمصدرها، تنبيهات حتمية، وقرار بشري دائماً.
// لا نموذج ولا خدمة خارجية هنا: الاقتراح الوحيد المتاح اليوم يكتبه الأدمن بيده (source=admin_typed).
// الاقتراح لا يغيّر حجزاً ولا رصيداً ولا اعتماد سائق، وهو ليس دليلاً على وصول المال.
import crypto from 'node:crypto';
import { bad, ApiError, requireRole } from './core.mjs';
import { audit } from './routes-ops.mjs';

export const AI_ENABLED = false; // مفتاح إيقاف ثابت: لا قراءة آلية في هذه النسخة
const FIELDS = {
  receipt: ['amount', 'reference', 'sender', 'datetime'],
  driver: ['name', 'id_number', 'license_expiry', 'plate'],
};
const DOC_KINDS = ['identity', 'identity_back', 'license', 'vehicle'];
const norm = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s\-_.]/g, '');
const digits = s => String(s ?? '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
const phoneKey = s => digits(s).slice(-10);
const cur = s => (s.status === 'confirmed' || s.status === 'corrected') ? (s.final_value || s.value) : s.value;

export function initReviewTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS review_suggestions(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('receipt','driver')),
    subject_id TEXT NOT NULL,
    field TEXT NOT NULL,
    value TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('admin_typed','ocr','model')),
    model TEXT NOT NULL DEFAULT '',
    uncertain INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'suggested' CHECK(status IN ('suggested','confirmed','corrected','dismissed')),
    final_value TEXT NOT NULL DEFAULT '',
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    resolved_by TEXT,
    resolved_at TEXT
  )`);
  db.exec('CREATE INDEX IF NOT EXISTS review_sub ON review_suggestions(kind, subject_id)');
  // فهرس مغطٍّ: يقرأ الحجم دون المرور على صفحات صورة الإيصال (byte_size يأتي بعد عمود BLOB في الصف)
  db.exec('CREATE INDEX IF NOT EXISTS receipts_size ON receipts(byte_size, booking_id)');
}

function receiptHash(db, bookingId) {
  const r = db.prepare('SELECT data, byte_size FROM receipts WHERE booking_id=?').get(bookingId);
  if (!r) return null;
  return { sha: crypto.createHash('sha256').update(r.data).digest('hex'), size: r.byte_size };
}

function live(db, kind, id) {
  return db.prepare("SELECT * FROM review_suggestions WHERE kind=? AND subject_id=? AND status!='dismissed' ORDER BY id").all(kind, id);
}

// القيمة الفعّالة لكل حجز/سائق آخر: آخر اقتراح غير ملغى فقط (الاقتراحات القديمة المستبدلة أو الملغاة لا تُحسب).
function effectiveOthers(db, kind, field, selfId) {
  const m = new Map();
  for (const s of db.prepare("SELECT * FROM review_suggestions WHERE kind=? AND field=? AND status!='dismissed' AND subject_id!=? ORDER BY id").all(kind, field, selfId)) m.set(s.subject_id, s);
  return [...m.values()];
}

function receiptFlags(db, b, sugg, light = false, sizes = null) {
  const flags = [];
  const f = (code, level, text) => flags.push({ code, level, text });
  // light=true (الطابور): لا تُقرأ أي صورة؛ تطابق الحجم فقط يعطي "احتمال تكرار" ويؤكده تفصيل الحجز بالبصمة.
  const h = light ? (sizes.byBooking.has(b.id) ? { size: sizes.byBooking.get(b.id) } : null) : receiptHash(db, b.id);
  if (!h) f('no_receipt', 'warn', 'لا توجد صورة إيصال مرفوعة لهذا الحجز');
  else if (light) {
    const same = (sizes.bySize.get(h.size) || []).filter(x => x !== b.id);
    if (same.length) f('dup_image_possible', 'warn', 'احتمال تكرار الصورة (نفس الحجم) مع: ' + same.join('، ') + ' — افتح المراجعة للتأكد');
  } else {
    const same = db.prepare('SELECT r.booking_id, r.data FROM receipts r WHERE r.byte_size=? AND r.booking_id!=?').all(h.size, b.id)
      .filter(r => crypto.createHash('sha256').update(r.data).digest('hex') === h.sha).map(r => r.booking_id);
    if (same.length) f('dup_image', 'bad', 'نفس صورة الإيصال مرفوعة في حجز آخر (' + same.join('، ') + ')');
  }
  if (!String(b.sender || '').trim()) f('sender_missing', 'warn', 'لم يكتب العميل رقم أو اسم المُرسِل');
  const by = {}; for (const s of sugg) by[s.field] = s; // آخر اقتراح غير ملغى لكل حقل
  const expected = b.fare * b.seats;
  if (by.amount) {
    const v = +digits(cur(by.amount));
    if (v !== expected) f('amount_mismatch', 'bad', 'المبلغ المسجّل من الإيصال (' + cur(by.amount) + ') يختلف عن المتوقع (' + expected + ')');
  } else f('amount_unread', 'info', 'لم يُسجَّل مبلغ الإيصال بعد؛ المتوقع ' + expected);
  if (by.reference) {
    const k = norm(cur(by.reference));
    const dup = k && effectiveOthers(db, 'receipt', 'reference', b.id).filter(s => norm(cur(s)) === k).map(s => s.subject_id);
    if (dup.length) f('reference_used', 'warn', 'نفس رقم العملية مسجّل في حجز آخر (' + dup.join('، ') + ') — تنبيه فقط، قد تكون دفعة مقسّمة أو لعدة مقاعد');
  } else f('reference_missing', 'info', 'لم يُسجَّل رقم عملية من الإيصال بعد');
  if (by.sender && String(b.sender || '').trim()) {
    const a = phoneKey(cur(by.sender)), c = phoneKey(b.sender);
    if (a.length >= 8 && c.length >= 8 && a !== c) f('sender_mismatch', 'bad', 'المُرسِل في الإيصال يختلف عن الرقم الذي كتبه العميل');
  }
  if (sugg.some(s => s.uncertain && s.status === 'suggested')) f('uncertain', 'warn', 'فيه حقل مسجّل كغير واضح ولم يُراجَع');
  return flags;
}

function driverFlags(db, u, sugg) {
  const flags = []; const f = (code, level, text) => flags.push({ code, level, text });
  const have = new Set(db.prepare('SELECT kind FROM driver_documents WHERE user_id=?').all(u.id).map(r => r.kind));
  const miss = DOC_KINDS.filter(k => !have.has(k));
  if (miss.length) f('docs_missing', 'warn', 'مستندات ناقصة: ' + miss.map(k => ({ identity: 'البطاقة وش', identity_back: 'البطاقة ضهر', license: 'الرخصة', vehicle: 'السيارة' })[k]).join('، '));
  if (!db.prepare('SELECT 1 FROM user_photos WHERE user_id=?').get(u.id)) f('photo_missing', 'warn', 'لا توجد صورة شخصية');
  const by = {}; for (const s of sugg) by[s.field] = s;
  if (by.id_number) {
    const k = norm(cur(by.id_number));
    const dup = k && effectiveOthers(db, 'driver', 'id_number', u.id).filter(s => norm(cur(s)) === k).map(s => s.subject_id);
    if (dup.length) f('id_duplicate', 'bad', 'رقم البطاقة مسجّل لسائق آخر (' + dup.join('، ') + ')');
  } else f('id_unread', 'info', 'لم يُسجَّل رقم البطاقة بعد');
  if (by.license_expiry) {
    const d = cur(by.license_expiry);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) f('license_date_format', 'warn', 'تاريخ انتهاء الرخصة غير مكتوب بصيغة YYYY-MM-DD');
    else if (d < new Date().toISOString().slice(0, 10)) f('license_expired', 'bad', 'رخصة السائق منتهية بتاريخ ' + d);
  } else f('license_unread', 'info', 'لم يُسجَّل تاريخ انتهاء الرخصة بعد');
  if (by.name && norm(cur(by.name)) !== norm(u.name)) f('name_mismatch', 'bad', 'الاسم المسجّل من المستند يختلف عن اسم الحساب');
  if (by.plate && u.plate && norm(cur(by.plate)) !== norm(u.plate)) f('plate_mismatch', 'bad', 'رقم اللوحة المسجّل من المستند يختلف عن لوحة الحساب');
  if (sugg.some(s => s.uncertain && s.status === 'suggested')) f('uncertain', 'warn', 'فيه حقل مسجّل كغير واضح ولم يُراجَع');
  return flags;
}

function latest(sugg) { const m = {}; for (const s of sugg) m[s.field] = s; return Object.values(m); }

function build(db, kind, id, light = false, sizes = null) {
  if (kind === 'receipt') {
    const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(id);
    if (!b) throw new ApiError(404, 'الحجز غير موجود');
    const all = db.prepare('SELECT * FROM review_suggestions WHERE kind=? AND subject_id=? ORDER BY id').all(kind, id);
    return { raw: { sender: b.sender, method: b.method, landmark: b.landmark, fare: b.fare, seats: b.seats, expected_amount: b.fare * b.seats, status: b.status },
      flags: receiptFlags(db, b, latest(live(db, kind, id)), light, sizes), suggestions: all };
  }
  const u = db.prepare("SELECT * FROM users WHERE id=? AND role='driver'").get(id);
  if (!u) throw new ApiError(404, 'السائق غير موجود');
  const all = db.prepare('SELECT * FROM review_suggestions WHERE kind=? AND subject_id=? ORDER BY id').all(kind, id);
  return { raw: { name: u.name, phone: u.phone, car: u.car, plate: u.plate, status: u.status },
    flags: driverFlags(db, u, latest(live(db, kind, id))), suggestions: all };
}

export function reviewRoutes(app) {
  app.get('/admin/review/:kind/:id', (db, req) => {
    requireRole(db, req, ['admin']);
    const { kind, id } = req.params;
    if (!FIELDS[kind]) throw new ApiError(404, 'نوع غير معروف');
    return { kind, id, ai: { enabled: AI_ENABLED }, fields: FIELDS[kind], ...build(db, kind, id) };
  });

  app.post('/admin/review/:kind/:id/suggestions', (db, req, b) => {
    requireRole(db, req, ['admin']);
    const { kind, id } = req.params;
    if (!FIELDS[kind]) throw new ApiError(404, 'نوع غير معروف');
    build(db, kind, id); // يتأكد من وجود الحجز/السائق
    if (!FIELDS[kind].includes(b.field)) bad('حقل غير مدعوم');
    const value = String(b.value ?? '').trim();
    if (!value || value.length > 80) bad('اكتب قيمة (حتى 80 حرفًا)');
    if (b.field === 'amount' && !/^\d{1,6}([.,]\d{1,2})?$/.test(value.replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)))) bad('المبلغ أرقام فقط')
    // المصدر الوحيد المسموح اليوم: كتابة الأدمن. لا قراءات آلية ولا درجات ثقة مختلقة.
    const r = db.prepare("INSERT INTO review_suggestions(kind,subject_id,field,value,source,uncertain,created_by) VALUES(?,?,?,?, 'admin_typed', ?, ?)")
      .run(kind, id, b.field, value, b.uncertain ? 1 : 0, req.userId || null);
    audit(db, req, 'reviewSuggest', { kind, subject: id, field: b.field, source: 'admin_typed' });
    return { ok: true, id: Number(r.lastInsertRowid) };
  });

  app.post('/admin/review/suggestions/:sid/resolve', (db, req, b) => {
    requireRole(db, req, ['admin']);
    const s = db.prepare('SELECT * FROM review_suggestions WHERE id=?').get(+req.params.sid);
    if (!s) throw new ApiError(404, 'الاقتراح غير موجود');
    if (!['confirmed', 'corrected', 'dismissed'].includes(b.status)) bad('قرار غير صحيح');
    let fv = '';
    if (b.status === 'corrected') { fv = String(b.final_value ?? '').trim(); if (!fv || fv.length > 80) bad('اكتب القيمة الصحيحة'); }
    db.prepare('UPDATE review_suggestions SET status=?, final_value=?, resolved_by=?, resolved_at=strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\'), uncertain=0 WHERE id=?')
      .run(b.status, fv, req.userId || null, s.id);
    audit(db, req, 'reviewResolve', { suggestion: s.id, kind: s.kind, subject: s.subject_id, field: s.field, status: b.status });
    return { ok: true };
  });

  // طابور المراجعة: بحجوزات معلّقة فقط؛ لا يغيّر شيئاً
  app.get('/admin/review-queue', (db, req, b, q) => {
    requireRole(db, req, ['admin']);
    const rows = db.prepare("SELECT b.id, b.name, b.fare, b.seats, b.created_at, EXISTS(SELECT 1 FROM receipts r WHERE r.booking_id=b.id) AS has_receipt FROM bookings b WHERE b.status='pending' ORDER BY b.created_at").all();
    const sizes = { byBooking: new Map(), bySize: new Map() }; // قراءة الفهرس المغطّي مرة واحدة، بلا صور
    for (const x of db.prepare('SELECT byte_size, booking_id FROM receipts').all()) { sizes.byBooking.set(x.booking_id, x.byte_size); (sizes.bySize.get(x.byte_size) || sizes.bySize.set(x.byte_size, []).get(x.byte_size)).push(x.booking_id); }
    const out = rows.map(r => ({ ...r, flags: build(db, 'receipt', r.id, true, sizes).flags.filter(f => f.level !== 'info').map(f => f.code) }));
    const filter = q.filter || 'all';
    const pick = { all: () => true, with_receipt: r => r.has_receipt, no_receipt: r => !r.has_receipt, flagged: r => r.flags.some(c => c !== 'no_receipt') }[filter];
    if (!pick) bad('فلتر غير معروف');
    return { filter, counts: { all: out.length, with_receipt: out.filter(r => r.has_receipt).length, no_receipt: out.filter(r => !r.has_receipt).length, flagged: out.filter(r => r.flags.some(c => c !== 'no_receipt')).length }, bookings: out.filter(pick) };
  });
}
