import { areaValues } from './invalidate.mjs';
import { dataVersion, id, phoneOk, nameOk, bad, deny, ApiError, Raw, tripPast, occupied, availableBalance, routeStops, requireRole, cairoNow, activeRoutes } from './core.mjs';
import { tx, getSetting } from './db.mjs';
import { clearBulletin, waitingFor } from './routes-bulletin.mjs';
import { notify, adminIds, tripPassengers } from './push.mjs';
const h12 = t => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t || '')); return m ? (((+m[1]) % 12) || 12) + ':' + m[2] + ' ' + (+m[1] < 12 ? 'ص' : 'م') : String(t || ''); };
const tl = t => t ? t.from_place + ' ← ' + t.to_place + ' · ' + h12(t.time) : '';

const tripRow = t => ({ ...t, stops: JSON.parse(t.stops_json), stops_json: undefined });

// مستحقات إنهاء الرحلة: مصدر واحد للتأكيد والمعاينة، فلا يختلف الرقم المعروض عن المسجَّل
function endTripAmounts(db, tripId) {
  const bs = db.prepare("SELECT * FROM bookings WHERE trip_id=? AND status='approved' AND resolution=''").all(tripId);
  const share = +getSetting(db, 'driverShare');
  const seats = bs.reduce((n, x) => n + x.seats, 0);
  return { bs, share, seats, bookings: bs.length, total: bs.reduce((n, x) => n + x.fare * x.seats, 0), driver: seats * share, platform: bs.reduce((n, x) => n + (x.fare - share) * x.seats, 0) };
}
import { readFileSync as _rf } from 'node:fs';
// اسم ملف الواجهة المنشور حالياً: التبويب المفتوح قبل نشر جديد يقارنه بملفه فيعيد التحميل بدل أن يظل على كود قديم
let _bid = null;
function bundleId() {
  if (_bid !== null) return _bid;
  try { const dir = process.env.MEAD_STATIC || new URL('./public', import.meta.url).pathname; _bid = (/assets\/(index-[A-Za-z0-9_-]+\.js)/.exec(_rf(dir + '/index.html', 'utf8')) || [])[1] || ''; } catch { _bid = ''; }
  return _bid;
}
export function opsRoutes(app) {
  // خفيف جداً: رقم فقط. الواجهة تسأل عنه كل ٥ ثوانٍ ولا تعيد تحميل بياناتها إلا إذا تغيّر
  app.get('/version', (db, req) => { const u = requireRole(db, req, ['passenger', 'driver', 'admin']); return { v: dataVersion.n, a: areaValues(u), b: bundleId() }; });
  // الرحلات
  app.get('/trips', (db, req, b, q) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    const now = (process.env.MEAD_DEMO === '1' && q.now) || cairoNow(); // الوقت من الخادم دائماً؛ المعامل للاختبار فقط
    let rows = db.prepare(`SELECT t.*, u.name AS driver_name, u.car AS driver_car, u.plate AS driver_plate, u.status AS driver_status, (SELECT 1 FROM user_photos ph WHERE ph.user_id=u.id) AS driver_has_photo,
      (SELECT COALESCE(SUM(b.seats),0) FROM bookings b WHERE b.trip_id=t.id AND b.status NOT IN ('rejected','cancelled')) AS taken
      FROM trips t JOIN users u ON u.id=t.driver_id ORDER BY t.date, t.time`).all();
    if (u.role === 'driver') rows = rows.filter(t => t.driver_id === u.id);
    if (u.role === 'passenger') { const booked = new Set(db.prepare('SELECT trip_id FROM bookings WHERE passenger_id=?').all(u.id).map(b=>b.trip_id)); rows = rows.filter(t => booked.has(t.id) || (t.status === 'open' && !tripPast(t, now))); }
    return { trips: rows.map(tripRow) };
  });

  app.post('/trips', (db, req, b) => createTrip(db, req, b, [[b.time, b.end]]));
  app.post('/trips/schedule', (db, req, b) =>
    createTrip(db, req, b, (b.times || []).map(t => [t, addMin(t, 60)])));

  app.post('/trips/:id/start', (db, req) => driverTrip(db, req, (t) => {
    if (t.status !== 'open') bad('لا يمكن بدء هذه الرحلة');
    db.prepare("UPDATE trips SET status='enroute', arrived=NULL WHERE id=?").run(t.id);
    notify(db, tripPassengers(db, t.id), 'انطلقت رحلتك', 'السائق بدأ الرحلة: ' + tl(t), 'go-' + t.id);
    notify(db, adminIds(db), 'رحلة بدأت', 'سائق بدأ رحلة: ' + tl(t), 'ts-' + t.id);
    return { ok: true };
  }));

  app.post('/trips/:id/arrive', (db, req, b) => driverTrip(db, req, (t) => {
    if (t.status !== 'enroute') bad('تسجيل الوصول متاح أثناء الرحلة فقط');
    const stops = JSON.parse(t.stops_json);
    if (!stops.some((p, i) => i > 0 && p.name === b.stop)) bad('هذه المحطة ليست من محطات الرحلة');
    db.prepare('UPDATE trips SET arrived=? WHERE id=?').run(b.stop, t.id);
    notify(db, tripPassengers(db, t.id), 'الميكروباص وصل ' + b.stop, tl(t), 'arr-' + t.id + '-' + b.stop);
    return { ok: true };
  }));

  app.post('/trips/:id/end', (db, req) => driverTrip(db, req, (t) => {
    if (t.status !== 'open' && t.status !== 'enroute') bad('لا يمكن طلب انتهاء هذه الرحلة');
    db.prepare("UPDATE trips SET status='ending' WHERE id=?").run(t.id);
    notify(db, adminIds(db), 'طلب انتهاء رحلة', 'السائق طلب إنهاء الرحلة: ' + tl(t), 'end-' + t.id);
    return { ok: true };
  }));

  app.post('/trips/:id/cancel', (db, req) => {
    requireRole(db, req, ['admin']);
    return tx(db, () => {
      const u = { role: 'admin' };
      const t = db.prepare('SELECT * FROM trips WHERE id=?').get(req.params.id);
      if (!t) bad('لا يمكن إلغاء هذه الرحلة');
      if (t.status === 'enroute' || t.status === 'ending') bad('لا يمكن إلغاء الرحلة بعد أن بدأت');
      if (t.status !== 'open') bad('لا يمكن إلغاء هذه الرحلة');
      if (u.role === 'driver' && t.driver_id !== u.id) deny('هذه الرحلة مسجلة باسم سائق آخر');
      // حماية المدفوعات: لا تُلغى رحلة لها حجز معلّق أو معتمد، حتى لا يختفي حجز مدفوع من مراجعة المدفوعات
      const held = db.prepare("SELECT count(*) c FROM bookings WHERE trip_id=? AND status IN ('pending','approved')").get(t.id).c;
      if (held) bad('في هذه الرحلة ' + held + ' حجز مدفوع أو بانتظار مراجعة الدفع. لا تُلغى الرحلة حتى لا يختفي حجز مدفوع، وتبقى الحجوزات ظاهرة في مراجعة المدفوعات.');
      db.prepare("UPDATE trips SET status='cancelled' WHERE id=?").run(t.id);
      return { ok: true };
    });
  });

  // تأكيد انتهاء الرحلة: قيد مالي واحد لكل رحلة داخل معاملة — لا ازدواج مهما تكرر الضغط
  app.get('/trips/:id/confirm-preview', (db, req) => {
    requireRole(db, req, ['admin']);
    const t = db.prepare('SELECT * FROM trips WHERE id=?').get(req.params.id);
    if (!t) bad('الرحلة غير موجودة');
    const { seats, bookings, total, driver, platform, share } = endTripAmounts(db, t.id);
    return { seats, bookings, total, driver, platform, share };
  });
  app.post('/trips/:id/confirm-end', (db, req) => {
    requireRole(db, req, ['admin']);
    return tx(db, () => {
      const t = db.prepare('SELECT * FROM trips WHERE id=?').get(req.params.id);
      if (!t || t.status !== 'ending') bad('لا يوجد طلب انتهاء بانتظار التأكيد لهذه الرحلة');
      if (db.prepare("SELECT 1 FROM bookings WHERE trip_id=? AND status='pending'").get(t.id)) bad('راجع طلبات الدفع المعلقة أولاً');
      const { bs, share, seats, driver, platform } = endTripAmounts(db, t.id);
      if (!seats) { // لا ركاب مؤكدون الصعود: تُغلق الرحلة دون أي قيد مالي أو أرباح
        db.prepare("UPDATE trips SET status='completed' WHERE id=?").run(t.id);
        audit(db, req, 'confirmEnd', { trip: t.id, ledger: null, seats: 0 });
        notify(db, tripPassengers(db, t.id), 'كيف كانت رحلتك؟', 'قيّم السائق', 'rate-' + t.id);
        return { ok: true, ledger: null, seats: 0 };
      }
      // قيد واحد لكل رحلة: الفحص والإدراج داخل معاملة BEGIN IMMEDIATE (كاتب واحد في SQLite)
      if (db.prepare('SELECT 1 FROM ledger WHERE trip_id=?').get(t.id)) bad('هذه الرحلة لها قيد مالي بالفعل');
      const lid = id('L');
      db.prepare('INSERT INTO ledger(id,trip_id,driver_id,seats,driver_amount,platform_amount) VALUES(?,?,?,?,?,?)')
        .run(lid, t.id, t.driver_id, seats, driver, platform);
      db.prepare("UPDATE trips SET status='completed' WHERE id=?").run(t.id);
      audit(db, req, 'confirmEnd', { trip: t.id, ledger: lid, seats });
      notify(db, tripPassengers(db, t.id), 'كيف كانت رحلتك؟', 'قيّم السائق', 'rate-' + t.id);
      return { ok: true, ledger: lid, seats };
    });
  });

  // الحجوزات
  app.post('/bookings', (db, req, b) => {
    const u = requireRole(db, req, ['passenger']);
    const now = (process.env.MEAD_DEMO === '1' && b.now) || cairoNow(); // لا يُقبل وقت من العميل في الإنتاج: كان يسمح بحجز رحلة فائتة
    return tx(db, () => {
      const t = db.prepare('SELECT * FROM trips WHERE id=?').get(b.trip_id);
      if (!t || t.status !== 'open') bad('الحجز غير متاح لهذه الرحلة حالياً');
      if (db.prepare("SELECT status FROM users WHERE id=?").get(t.driver_id).status !== 'approved') bad('الحجز غير متاح لهذه الرحلة حالياً');
      if (tripPast(t, now)) bad('فات ميعاد هذه الرحلة؛ اختار رحلة قادمة');
      const name = b.name || u.name, phone = b.phone || u.phone;
      if (!nameOk(name)) bad('اكتب الاسم ثنائياً على الأقل');
      if (!phoneOk(phone)) bad('اكتب رقم موبايل مصري صحيح');
      const stops = JSON.parse(t.stops_json);
      if (!stops.some(p => p.name === b.stop)) bad('نقطة الركوب ليست من محطات هذه الرحلة');
      const cap = +getSetting(db, 'capacity');
      if (!Number.isInteger(b.seats) || b.seats < 1 || occupied(db, t.id) + b.seats > cap) bad('عدد المقاعد المطلوب غير متاح');
      // الإيصال: data-URL لصورة jpeg/png/webp، ≤ ٢MB ثنائية؛ يُخزَّن BLOB خاصاً (ضمن النسخة الاحتياطية)، بلا رابط عام
      let receiptRow = null;
      if (b.receipt != null) {
        if (typeof b.receipt !== 'string') bad('صيغة الإيصال غير مدعومة؛ ارفع صورة');
        const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=\r\n]+)$/.exec(b.receipt);
        if (!m) bad('صيغة الإيصال غير مدعومة؛ ارفع صورة');
        const buf = Buffer.from(m[2], 'base64');
        if (!buf.length || buf.length > 2 * 1024 * 1024) bad('حجم صورة الإيصال أكبر من ٢ ميجابايت');
        receiptRow = { mime: 'image/' + m[1], buf };
      }
      const bk = { id: id('B'), trip_id: t.id, passenger_id: u.id, name: name.trim(), phone, stop: b.stop, seats: b.seats, fare: t.fare };
      db.prepare('INSERT INTO bookings(id,trip_id,passenger_id,name,phone,stop,seats,fare) VALUES(@id,@trip_id,@passenger_id,@name,@phone,@stop,@seats,@fare)').run(bk);
      db.prepare('UPDATE bookings SET sender=?,method=?,landmark=? WHERE id=?').run(String(b.sender||'').slice(0,40),String(b.method||u.method||'').slice(0,40),String(b.landmark||'').slice(0,200),bk.id);
      if (receiptRow) db.prepare('INSERT INTO receipts(booking_id,mime,data,byte_size) VALUES(?,?,?,?)').run(bk.id, receiptRow.mime, receiptRow.buf, receiptRow.buf.length);
      clearBulletin(db, u.id, t); // حجز رحلة = لم يعد منتظراً في النشرة
      notify(db, adminIds(db), 'طلب دفع جديد', 'حجز جديد بانتظار مراجعة الدفع: ' + tl(t), 'bk-' + bk.id);
      return { booking: bk };
    });
  });

  app.get('/bookings', (db, req) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    const HAS = "(SELECT 1 FROM receipts r WHERE r.booking_id=b.id) AS has_receipt";
    let rows;
    if (u.role === 'passenger') rows = db.prepare(`SELECT b.*, CASE WHEN b.status='approved' THEN du.phone END AS driver_phone, ${HAS}
      FROM bookings b JOIN trips t ON t.id=b.trip_id JOIN users du ON du.id=t.driver_id
      WHERE b.passenger_id=? ORDER BY b.created_at DESC`).all(u.id);
    else if (u.role === 'driver') rows = db.prepare(`SELECT b.*, ${HAS}, (SELECT 1 FROM user_photos ph WHERE ph.user_id=b.passenger_id) AS has_photo FROM bookings b JOIN trips t ON t.id=b.trip_id WHERE t.driver_id=? ORDER BY b.created_at DESC`).all(u.id)
    else rows = db.prepare(`SELECT b.*, ${HAS} FROM bookings b ORDER BY b.created_at DESC`).all();
    if (u.role === 'driver') rows = rows.map(({ resolution_note, ...r }) => r);
    return { bookings: rows };
  });

  // صورة الراكب: لسائق الرحلة المحجوزة فقط (حجز غير مرفوض وغير ملغي) أو الإدارة. لا رابط عام.
  app.get('/bookings/:id/passenger-photo', (db, req) => {
    const u = requireRole(db, req, ['driver', 'admin']);
    const b = db.prepare("SELECT b.passenger_id, b.status, t.driver_id FROM bookings b JOIN trips t ON t.id=b.trip_id WHERE b.id=?").get(req.params.id);
    if (!b || b.status === 'rejected' || b.status === 'cancelled' || (u.role === 'driver' && b.driver_id !== u.id)) throw new ApiError(404, 'لا توجد صورة');
    const r = db.prepare('SELECT mime,data FROM user_photos WHERE user_id=?').get(b.passenger_id);
    if (!r) throw new ApiError(404, 'لا توجد صورة');
    return new Raw(r.data, r.mime, { 'cache-control': 'private, no-store' });
  });

  // صورة السائق: أي حساب مسجل يقرأها (تظهر على بطاقة الرحلة)؛ بلا رابط عام
  app.get('/drivers/:id/photo', (db, req) => {
    requireRole(db, req, ['passenger', 'driver', 'admin']);
    const r = db.prepare("SELECT p.* FROM user_photos p JOIN users u ON u.id=p.user_id WHERE p.user_id=? AND u.role='driver'").get(req.params.id);
    if (!r) throw new ApiError(404, 'لا توجد صورة');
    return new Raw(r.data, r.mime, { 'cache-control': 'private, no-store' });
  });

  // قراءة الإيصال: مالك الحجز أو الإدارة فقط؛ السائق والعملاء الآخرون 404. لا رابط عام إطلاقاً.
  app.get('/bookings/:id/receipt', (db, req) => {
    const u = requireRole(db, req, ['passenger', 'admin']);
    const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
    if (!b || (u.role === 'passenger' && b.passenger_id !== u.id)) throw new ApiError(404, 'الإيصال غير موجود');
    const r = db.prepare('SELECT * FROM receipts WHERE booking_id=?').get(b.id);
    if (!r) throw new ApiError(404, 'لا يوجد إيصال مرفوع بعد');
    return new Raw(r.data, r.mime, { 'cache-control': 'private, no-store' });
  });

  // قرار الإدارة لحجز معتمد في رحلة بانتظار التأكيد: تسجيل أن المبلغ رُدّ خارج التطبيق فقط. لا تحويل ولا قيد مالي. الحجز المسجّل رده لا تُحتسب له أرباح عند تأكيد الإنهاء.
  app.post('/bookings/:id/record-refund', (db, req, b) => {
    requireRole(db, req, ['admin']);
    return tx(db, () => {
      const bk = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
      if (!bk) bad('الحجز غير موجود');
      const t = db.prepare('SELECT * FROM trips WHERE id=?').get(bk.trip_id);
      if (bk.status !== 'approved' || !t || t.status !== 'ending') bad('تسجيل رد المبلغ متاح لحجز معتمد في رحلة بانتظار تأكيد الإنهاء فقط');
      if (bk.resolution) bad('سُجّل قرار لهذا الحجز من قبل');
      if (b.decision !== 'refunded_outside') bad('قرار غير مدعوم');
      const note = String(b.note || '').trim();
      if (note.length < 3 || note.length > 300) bad('اكتب ملاحظة قصيرة عن كيفية رد المبلغ (3 إلى 300 حرفًا)');
      db.prepare("UPDATE bookings SET resolution='refunded_outside', resolution_note=?, resolved_at=datetime('now') WHERE id=?").run(note, bk.id);
      audit(db, req, 'recordRefund', { booking: bk.id, trip: bk.trip_id, decision: 'refunded_outside', amount: bk.fare * bk.seats, note });
      return { ok: true, booking: bk.id, amount: bk.fare * bk.seats };
    });
  });

  app.post('/bookings/:id/cancel', (db, req) => {
    requireRole(db, req, ['passenger', 'driver', 'admin']);
    throw new ApiError(403, 'إلغاء الحجز غير متاح');
    const u = requireRole(db, req, ['passenger']);
    return tx(db, () => {
      const b = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
      if (!b || b.passenger_id !== u.id) throw new ApiError(404, 'الحجز غير موجود');
      if (b.status !== 'pending' && b.status !== 'approved') bad('لا يمكن إلغاء هذا الحجز');
      const t = db.prepare('SELECT * FROM trips WHERE id=?').get(b.trip_id);
      if (t && (t.status === 'completed' || t.status === 'cancelled')) bad('لا يمكن إلغاء حجز رحلة منتهية أو ملغية');
      if (b.boarded) bad('تم تأكيد الركوب بالفعل؛ الإلغاء عبر الإدارة');
      db.prepare("UPDATE bookings SET status='cancelled' WHERE id=?").run(b.id);
      return { ok: true };
    });
  });

  app.post('/bookings/:id/review', (db, req, b) => {
    requireRole(db, req, ['admin']);
    if (!['approved', 'rejected'].includes(b.status)) bad('حالة مراجعة غير صحيحة');
    return tx(db, () => {
      const bk = db.prepare('SELECT * FROM bookings WHERE id=?').get(req.params.id);
      if (!bk || bk.status !== 'pending') bad('تمت مراجعة هذا الطلب بالفعل');
      db.prepare('UPDATE bookings SET status=? WHERE id=?').run(b.status, bk.id);
      const tr = db.prepare('SELECT * FROM trips WHERE id=?').get(bk.trip_id);
      notify(db, [bk.passenger_id], b.status === 'approved' ? 'تم تأكيد حجزك' : 'تم رفض طلب حجزك', tl(tr), 'rv-' + bk.id);
      if (b.status === 'approved' && tr) notify(db, [tr.driver_id], 'حجز مؤكد جديد', bk.seats + ' مقعد · ' + tl(tr), 'dbk-' + bk.id);
      return { ok: true };
    });
  });
}

function createTrip(db, req, b, slots) {
  const u = requireRole(db, req, ['driver']);
  if (u.status !== 'approved') deny('يلزم اعتماد حساب السائق أولاً');
  if (!activeRoutes(db).some(r => r.from === b.from && r.to === b.to)) bad('خط السير غير متاح حالياً');
  const today = cairoNow().slice(0, 10);
  if (!b.date || b.date < today) bad('اختر تاريخاً قادماً');
  if (!slots.length || slots.some(([t, e]) => !t || !e || e <= t)) bad('راجع مواعيد التحرك والوصول');
  const made = tx(db, () => {
    const fare = db.prepare('SELECT value FROM settings WHERE key=?').get('routeFare:' + b.from + '|' + b.to)?.value ?? getSetting(db, 'fare');
    const out = [];
    for (const [time, end] of slots) {
      // التعارض يُحسب على رحلات نفس السائق فقط وعلى الرحلات التي ما زالت تشغله (مفتوحة أو جارية)؛ المنتهية وطلب الانتهاء والملغية لا تشغله: لا يمنع سائقاً آخر، ويمنع السائق من رحلتين متزامنتين
      const ex = db.prepare("SELECT time, end FROM trips WHERE status IN ('open','enroute') AND driver_id=? AND date=? AND time<? AND end>?").get(u.id, b.date, end, time);
      const mine = out.find(x => x.time < end && x.end > time);
      const clash = ex || mine;
      if (clash) bad('ميعاد ' + h12(time) + ' إلى ' + h12(end) + ' يتعارض مع رحلة أخرى لك من ' + h12(clash.time) + ' إلى ' + h12(clash.end) + ' في نفس اليوم؛ غيّر وقت التحرك أو الوصول. رحلات السائقين الآخرين لا تمنعك');
      const t = { id: id('M').toUpperCase(), from: b.from, to: b.to, date: b.date, time, end, driver_id: u.id, fare: +fare, stops: routeStops(db, b.from, b.to, time, end) };
      db.prepare('INSERT INTO trips(id,from_place,to_place,date,time,end,driver_id,fare,stops_json) VALUES(?,?,?,?,?,?,?,?,?)')
        .run(t.id, t.from, t.to, t.date, t.time, t.end, t.driver_id, t.fare, JSON.stringify(t.stops));
      out.push(t);
    }
    return { trips: out };
  });
  // الإدارة تعرف فور نشر السائق رحلة جديدة (إشعار جهاز عام بلا تفاصيل على شاشة القفل)
  notify(db, adminIds(db), 'رحلة جديدة', 'سائق نشر رحلة جديدة: ' + tl({ from_place: made.trips[0].from, to_place: made.trips[0].to, time: made.trips[0].time }), 'tc-' + made.trips[0].id);
  // العملاء المنتظرون في النشرة عند محطة ركوب هذه الرحلة: إشعار واحد لكل شخص
  try { notify(db, waitingFor(db, made.trips), 'رحلة جديدة', 'نزلت رحلة جديدة: ' + tl({ from_place: made.trips[0].from, to_place: made.trips[0].to, time: made.trips[0].time }), 'nb-' + made.trips[0].id); } catch {}
  return made;
}

function driverTrip(db, req, fn) {
  const u = requireRole(db, req, ['driver']);
  return tx(db, () => {
    const t = db.prepare('SELECT * FROM trips WHERE id=?').get(req.params.id);
    if (!t) throw new ApiError(404, 'الرحلة غير موجودة');
    if (t.driver_id !== u.id) deny('هذه الرحلة مسجلة باسم سائق آخر');
    return fn(t);
  });
}

export function audit(db, req, action, detail) {
  db.prepare('INSERT INTO audit_log(actor_id,action,detail_json) VALUES(?,?,?)')
    .run(req.userId || null, action, JSON.stringify(detail || {}));
}
function addMin(hm, m) { const [a, b] = hm.split(':').map(Number); const t = a * 60 + b + m; return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); }
