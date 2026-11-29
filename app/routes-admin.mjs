import crypto from 'node:crypto';
import { id, bad, ApiError, Raw, publicUser, requireRole, hash, saveRoutes } from './core.mjs';
import { tx } from './db.mjs';
import { notify, adminIds } from './push.mjs';
import { audit } from './routes-ops.mjs';
import { backupTo } from './backup.mjs';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function adminRoutes(app) {
  app.get('/admin/users', (db, req, b, q) => {
    requireRole(db, req, ['admin']);
    let rows = db.prepare('SELECT * FROM users ORDER BY created_at DESC').all();
    if (q.role) rows = rows.filter(u => u.role === q.role);
    return { users: rows.map(publicUser) };
  });

  app.post('/admin/drivers/:id/status', (db, req, b) => {
    requireRole(db, req, ['admin']);
    if (!['approved', 'blocked', 'pending', 'suspended'].includes(b.status)) bad('حالة غير صحيحة');
    const r = db.prepare("UPDATE users SET status=? WHERE id=? AND role='driver'").run(b.status, req.params.id);
    if (!r.changes) throw new ApiError(404, 'لا يوجد حساب سائق بهذا المعرف');
    audit(db, req, 'driverStatus', { driver: req.params.id, status: b.status });
    notify(db, [req.params.id], 'حالة حسابك', ({ approved: 'تم اعتماد حسابك، تقدر تنشر رحلات الآن', blocked: 'تم حظر حسابك', pending: 'حسابك قيد المراجعة', suspended: 'تم إيقاف حسابك مؤقتاً' })[b.status], 'ds-' + req.params.id + b.status);
    return { ok: true };
  });

  // استرجاع الحساب بلا قناة إرسال: الإدارة تصدر كلمة سر مؤقتة وتسلّمها للمستخدم يدوياً.
  // كل الجلسات القائمة تُبطل فوراً، وكلمة السر تُعاد مرة واحدة في هذه الاستجابة فقط.
  app.post('/admin/users/:id/reset-password', (db, req, b) => {
    const adm = requireRole(db, req, ['admin']);
    const reason = String(b.reason || '').trim();
    if (reason.length < 5 || reason.length > 200) throw new ApiError(400, 'اكتب سبب الإصدار وكيف تحققت من هوية صاحب الحساب (٥ أحرف على الأقل)');
    return tx(db, () => {
      const t = db.prepare("SELECT * FROM users WHERE id=? AND role!='admin'").get(req.params.id);
      if (!t) throw new ApiError(404, 'لا يوجد حساب بهذا المعرف');
      if (t.status === 'blocked') throw new ApiError(400, 'الحساب محظور؛ ارفع الحظر أولاً');
      if (db.prepare('SELECT 1 FROM google_identities WHERE user_id=?').get(t.id)) throw new ApiError(409, 'هذا الحساب مربوط بـ Google ويدخل به؛ لا حاجة لكلمة سر مؤقتة ولن نوقف دخوله. اطلب من صاحبه الدخول بـ Google.');
      const temp = crypto.randomBytes(6).toString('hex');
      const expires = new Date(Date.now() + 24 * 3600e3).toISOString();
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hash(temp), t.id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(t.id);
      db.prepare('DELETE FROM push_subs WHERE user_id=?').run(t.id);
      db.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(t.id);
      db.prepare('INSERT INTO temp_cred(user_id,expires_at,issued_by,reason) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET expires_at=excluded.expires_at,issued_by=excluded.issued_by,reason=excluded.reason,created_at=strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')').run(t.id, expires, adm.id, reason);
      audit(db, req, 'resetPassword', { user: t.id, reason, expires });
      return { user: publicUser(t), password: temp, expires_at: expires };
    });
  });

  app.post('/admin/users/:id/block', (db, req, b) => {
    requireRole(db, req, ['admin']);
    const st = b.blocked ? 'blocked' : 'active';
    const r = db.prepare('UPDATE users SET status=? WHERE id=? AND role!=\'admin\'').run(st, req.params.id);
    if (!r.changes) throw new ApiError(404, 'الحساب غير موجود');
    return { ok: true };
  });

  app.get('/settings', (db, req) => {
    requireRole(db, req, ['passenger', 'driver', 'admin']);
    const rows = db.prepare('SELECT key, value FROM settings').all();
    return { settings: Object.fromEntries(rows.map(r => [r.key, r.value])) };
  });

  app.put('/settings', (db, req, b) => {
    requireRole(db, req, ['admin']);
    tx(db, () => {
      for (const [k, v] of Object.entries(b.values || {})) {
        // الأرقام المالية والسعة: عدد صحيح موجب فقط (قيمة غير رقمية كانت تُحفظ وتكسر الحجز والحسابات). السعة لا تزيد عن ١٤ لأن الواجهة مبنية عليها.
        { const num = k === 'capacity' ? [1, 14] : (k === 'fare' || k === 'driverShare' || (k.startsWith('routeFare:') && String(v).trim() !== '')) ? [k === 'driverShare' ? 0 : 1, 10000] : null;
          if (num && !(/^\d{1,5}$/.test(String(v).trim()) && +v >= num[0] && +v <= num[1])) bad('القيمة غير صحيحة للإعداد: ' + k); }
        // سعر خط فارغ يعني «غير محدد»: يُحذف المفتاح بدل حفظ قيمة فارغة
        if (k.startsWith('routeFare:') && String(v).trim() === '') { db.prepare('DELETE FROM settings WHERE key=?').run(k); continue; }
        db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
      }
      // خطوط السير: تُتحقق وتُزامن المفاتيح القديمة، وأي خطأ يلغي كل الحفظ
      if (b.values && b.values.routesV2 != null) {
        let parsed;
        try { parsed = JSON.parse(String(b.values.routesV2)); } catch { bad('صيغة قائمة الخطوط غير صحيحة'); }
        saveRoutes(db, parsed);
      }
    });
    return { ok: true };
  });

  app.post('/complaints', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver']);
    if (!b.text || b.text.trim().length < 10) bad('اكتب تفاصيل المشكلة في ١٠ أحرف على الأقل');
    const c = { id: id('C'), user_id: u.id, name: u.name, phone: u.phone, text: b.text.trim() };
    db.prepare('INSERT INTO complaints(id,user_id,name,phone,text) VALUES(@id,@user_id,@name,@phone,@text)').run(c);
    notify(db, adminIds(db), 'رسالة دعم جديدة', c.name + ': ' + c.text.slice(0, 80), 'cmp-' + c.id);
    return { complaint: c };
  });

  app.get('/complaints', (db, req) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    const rows = u.role === 'admin'
      ? db.prepare('SELECT * FROM complaints ORDER BY created_at DESC').all()
      : db.prepare('SELECT * FROM complaints WHERE user_id=? ORDER BY created_at DESC').all(u.id);
    const rep = db.prepare('SELECT id, complaint_id, text, created_at FROM complaint_replies ORDER BY created_at, rowid').all();
    const by = {};
    for (const r of rep) (by[r.complaint_id] ||= []).push({ id: r.id, text: r.text, created_at: r.created_at });
    return { complaints: rows.map(c => ({ ...c, replies: by[c.id] || [] })) };
  });

  // رد الإدارة على رسالة دعم: يصل صاحبها في الجرس والإشعار. لا يغيّر حالة الحل.
  app.post('/complaints/:id/reply', (db, req, b) => {
    const a = requireRole(db, req, ['admin']);
    const c = db.prepare('SELECT * FROM complaints WHERE id=?').get(req.params.id);
    if (!c) throw new ApiError(404, 'الشكوى غير موجودة');
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (text.length < 2 || text.length > 1000) bad('اكتب رداً من حرفين إلى ١٠٠٠ حرف');
    const r = { id: id('R'), complaint_id: c.id, admin_id: a.id, text };
    db.prepare('INSERT INTO complaint_replies(id,complaint_id,admin_id,text) VALUES(@id,@complaint_id,@admin_id,@text)').run(r);
    notify(db, [c.user_id], 'رد من إدارة Limo', text.slice(0, 100), 'cr-' + r.id);
    return { ok: true, reply: { id: r.id } };
  });

  app.post('/complaints/:id/solve', (db, req) => {
    requireRole(db, req, ['admin']);
    db.prepare('UPDATE complaints SET solved=1 WHERE id=?').run(req.params.id);
    return { ok: true };
  });

  // حالة «اتشاف» لكل حساب: المفاتيح من نسخة gen13 (role:section@role:accountId)
  app.get('/seen', (db, req, b, q) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    const rows = db.prepare('SELECT section_key, item_id FROM seen WHERE account_id=?').all(u.id);
    const out = {};
    for (const r of rows) (out[r.section_key] ||= []).push(r.item_id);
    return { seen: out };
  });

  app.post('/seen/mark', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    if (typeof b.key !== 'string' || b.key.length > 100) bad('مفتاح غير صحيح');
    const ids = (Array.isArray(b.ids) ? b.ids : []).filter(x => typeof x === 'string');
    tx(db, () => {
      const ins = db.prepare('INSERT OR IGNORE INTO seen(account_id,section_key,item_id) VALUES(?,?,?)');
      for (const x of ids.slice(0, 200)) ins.run(u.id, b.key, x);
    });
    return { ok: true };
  });

  app.get('/admin/ledger', (db, req) => {
    requireRole(db, req, ['admin']);
    return { ledger: db.prepare('SELECT * FROM ledger ORDER BY created_at DESC').all() };
  });

  app.get('/admin/audit', (db, req) => {
    requireRole(db, req, ['admin']);
    return { log: db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 100').all() };
  });

  // نسخة احتياطية كاملة متسقة من قاعدة البيانات الحية (SQLite) — للإدارة فقط، قراءة فقط، تُسجَّل في سجل التدقيق
  app.get('/admin/backup', (db, req) => {
    requireRole(db, req, ['admin']);
    const p = join(tmpdir(), 'mead-export-' + crypto.randomBytes(6).toString('hex') + '.db');
    try { backupTo(db, p); const data = readFileSync(p); audit(db, req, 'backupDownload', { bytes: data.length }); return new Raw(data, 'application/octet-stream', { 'content-disposition': 'attachment; filename="mead-backup.db"', 'cache-control': 'no-store' }); }
    finally { try { rmSync(p, { force: true }); } catch {} }
  });

  // تنزيل نسخة احتياطية أنشأها حذف مواد الاختبار (ملف SQLite كامل) — للإدارة فقط
  app.get('/admin/purge-backups/:id', (db, req) => {
    requireRole(db, req, ['admin']);
    let row; try { row = db.prepare('SELECT data FROM purge_backups WHERE id=?').get(+req.params.id); } catch { row = null; }
    if (!row) throw new ApiError(404, 'لا توجد نسخة بهذا الرقم');
    return new Raw(Buffer.from(row.data), 'application/octet-stream', { 'content-disposition': 'attachment; filename="mead-backup-' + req.params.id + '.db"' });
  });

  // ===== سجل الأسابيع وتقفيل الحساب الأسبوعي =====
  // الأسبوع المفتوح = القيود المالية التي لا تحمل رقم أسبوع. التقفيل يحفظ لقطة ثابتة ويوسم هذه القيود برقم الأسبوع فقط:
  // لا حذف، لا تغيير مبلغ، لا تغيير في حالة التسوية. مستحقات السائقين غير المسواة تبقى في الأسبوع المقفل وتظهر في المحفظة كما هي.
  const weekSummary = db => {
    const rows = db.prepare('SELECT l.*, t.from_place, t.to_place, t.date, t.time, u.name AS driver_name FROM ledger l LEFT JOIN trips t ON t.id=l.trip_id LEFT JOIN users u ON u.id=l.driver_id WHERE l.week_id IS NULL ORDER BY l.created_at').all();
    const sum = (a, f) => a.reduce((n, x) => n + (+f(x) || 0), 0);
    const byTrip = new Map();
    for (const r of rows) {
      const k = r.trip_id; const t = byTrip.get(k) || { trip: k, route: (r.from_place || '') + ' ← ' + (r.to_place || ''), date: r.date, time: r.time, driver: r.driver_name || '', seats: 0, driver_amount: 0, platform_amount: 0 };
      t.seats += r.seats; t.driver_amount += r.driver_amount; t.platform_amount += r.platform_amount; byTrip.set(k, t);
    }
    const byDriver = new Map();
    for (const r of rows) {
      const d = byDriver.get(r.driver_id) || { driver: r.driver_name || '', earned: 0, paid: 0, unpaid: 0 };
      d.earned += r.driver_amount; if (r.paid) d.paid += r.driver_amount; else d.unpaid += r.driver_amount; byDriver.set(r.driver_id, d);
    }
    const trips = [...byTrip.values()];
    const ids = trips.map(t => t.trip);
    const bookings = ids.length ? db.prepare("SELECT COUNT(*) c FROM bookings WHERE status='approved' AND resolution='' AND trip_id IN (" + ids.map(() => '?').join(',') + ')').get(...ids).c : 0;
    const earned = sum(rows, r => r.driver_amount), platform = sum(rows, r => r.platform_amount);
    return {
      rows: rows.length, period_from: rows[0]?.created_at || null, trips: trips.length, seats: sum(trips, t => t.seats), bookings,
      gross: earned + platform, platform, driver_earned: earned,
      driver_paid: sum(rows.filter(r => r.paid), r => r.driver_amount), driver_unpaid: sum(rows.filter(r => !r.paid), r => r.driver_amount),
      carried_unpaid: db.prepare('SELECT COALESCE(SUM(driver_amount),0) n FROM ledger WHERE paid=0').get().n,
      pending_withdrawals: db.prepare("SELECT COALESCE(SUM(amount),0) n FROM withdrawals WHERE status='pending'").get().n,
      detail: { trips, drivers: [...byDriver.values()] },
    };
  };
  app.get('/admin/weeks', (db, req) => {
    requireRole(db, req, ['admin']);
    const { detail, ...open } = weekSummary(db);
    const weeks = db.prepare('SELECT * FROM week_closes ORDER BY id DESC').all().map(w => ({ ...w, detail: JSON.parse(w.snapshot_json), snapshot_json: undefined }));
    return { open: { ...open, detail }, weeks };
  });
  app.post('/admin/weeks/close', (db, req) => {
    const u = requireRole(db, req, ['admin']);
    return tx(db, () => {
      const live = db.prepare("SELECT COUNT(*) c FROM trips WHERE status IN ('enroute','ending')").get().c;
      if (live) bad('لا يمكن تقفيل الأسبوع وفيه رحلة جارية أو بانتظار تأكيد إنهائك. أكّد إنهاءها أولاً من «الرحلات المباشرة»');
      const w = weekSummary(db);
      if (!w.rows) bad('لا توجد حسابات مسجلة في الأسبوع الحالي لتقفيلها');
      const r = db.prepare('INSERT INTO week_closes(closed_by,period_from,trips,seats,bookings,gross,platform,driver_earned,driver_paid,driver_unpaid,carried_unpaid,pending_withdrawals,snapshot_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(u.id, w.period_from, w.trips, w.seats, w.bookings, w.gross, w.platform, w.driver_earned, w.driver_paid, w.driver_unpaid, w.carried_unpaid, w.pending_withdrawals, JSON.stringify(w.detail));
      const n = db.prepare('UPDATE ledger SET week_id=? WHERE week_id IS NULL').run(Number(r.lastInsertRowid)).changes;
      if (n !== w.rows) throw new ApiError(500, 'تعذر التقفيل: عدد القيود لم يتطابق، لم يُحفظ شيء');
      audit(db, req, 'closeWeek', { week: Number(r.lastInsertRowid), rows: n, platform: w.platform, carried_unpaid: w.carried_unpaid });
      return { ok: true, week: Number(r.lastInsertRowid), rows: n };
    });
  });
}
