// محادثة نصية بين الراكب وسائق رحلته المحجوزة، تحت إشراف الإدارة. تفتح عند اعتماد الحجز، وتصير للقراءة فقط
// بعد انتهاء الرحلة أو إلغائها. الإدارة تقرأ كل المحادثات وتقفل أو تحذف محادثة وتكتم مستخدماً. لا أرقام تُدرج من النظام.
import { bad, ApiError, requireRole, id } from './core.mjs';
import { notify } from './push.mjs';
import { audit } from './routes-ops.mjs';

const LIVE = new Set(['open', 'enroute', 'ending']);
const MAX = 500;

function ctx(db, bookingId) {
  return db.prepare(`SELECT b.id, b.status AS bstatus, b.passenger_id, b.trip_id, t.status AS tstatus, t.driver_id, t.from_place, t.to_place,
    p.name AS passenger_name, d.name AS driver_name, COALESCE((SELECT closed FROM chat_threads c WHERE c.booking_id=b.id),0) AS closed
    FROM bookings b JOIN trips t ON t.id=b.trip_id JOIN users p ON p.id=b.passenger_id JOIN users d ON d.id=t.driver_id WHERE b.id=?`).get(bookingId);
}
const muted = (db, uid) => !!db.prepare('SELECT 1 FROM chat_mutes WHERE user_id=?').get(uid);

export function chatRoutes(app) {
  app.get('/chats/:id', (db, req) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    const c = ctx(db, req.params.id);
    if (!c || (u.role === 'passenger' && c.passenger_id !== u.id) || (u.role === 'driver' && c.driver_id !== u.id)) throw new ApiError(404, 'المحادثة غير موجودة');
    if (u.role !== 'admin' && c.bstatus !== 'approved') throw new ApiError(404, 'المحادثة تفتح بعد اعتماد الحجز');
    const rows = db.prepare('SELECT id, sender_id, text, created_at FROM chat_messages WHERE booking_id=? ORDER BY created_at, rowid').all(c.id);
    const writable = c.bstatus === 'approved' && LIVE.has(c.tstatus) && !c.closed && u.role !== 'admin' && !muted(db, u.id);
    return {
      thread: { booking_id: c.id, trip_id: c.trip_id, closed: !!c.closed, writable, muted: u.role !== 'admin' && muted(db, u.id), other_name: u.role === 'driver' ? c.passenger_name : c.driver_name, passenger_name: c.passenger_name, driver_name: c.driver_name, route: c.from_place + ' ← ' + c.to_place, trip_status: c.tstatus },
      messages: rows.map(m => ({ id: m.id, mine: m.sender_id === u.id, from: m.sender_id === c.driver_id ? 'driver' : 'passenger', text: m.text, created_at: m.created_at })),
    };
  });

  app.post('/chats/:id', (db, req, b) => {
    const u = requireRole(db, req, ['passenger', 'driver']);
    const c = ctx(db, req.params.id);
    if (!c || (u.role === 'passenger' && c.passenger_id !== u.id) || (u.role === 'driver' && c.driver_id !== u.id) || c.bstatus !== 'approved') throw new ApiError(404, 'المحادثة غير موجودة');
    if (!LIVE.has(c.tstatus)) bad('المحادثة للقراءة فقط بعد انتهاء الرحلة');
    if (c.closed) bad('الإدارة أغلقت هذه المحادثة');
    if (muted(db, u.id)) bad('الإدارة أوقفت المحادثة لحسابك');
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text) bad('اكتب رسالة أولاً');
    if (text.length > MAX) bad('الرسالة أطول من ' + MAX + ' حرف');
    const recent = db.prepare("SELECT COUNT(*) n FROM chat_messages WHERE sender_id=? AND created_at > datetime('now','-1 minute')").get(u.id).n;
    if (recent >= 15) throw new ApiError(429, 'رسائل كتير في وقت قصير، استنى شوية');
    const m = { id: id('K'), booking_id: c.id, sender_id: u.id, text };
    db.prepare('INSERT INTO chat_messages(id,booking_id,sender_id,text) VALUES(@id,@booking_id,@sender_id,@text)').run(m);
    notify(db, [u.role === 'driver' ? c.passenger_id : c.driver_id], 'رسالة جديدة', 'رسالة من ' + (u.role === 'driver' ? 'السائق' : 'الراكب'), (u.role === 'driver' ? 'chp-' : 'chd-') + c.id);
    return { ok: true, message: { id: m.id } };
  });

  // الإدارة: كل المحادثات، قفل/فتح، حذف الرسائل، كتم/فك كتم مستخدم. كلها في سجل الإدارة.
  app.get('/admin/chats', (db, req) => {
    requireRole(db, req, ['admin']);
    const rows = db.prepare(`SELECT b.id AS booking_id, b.trip_id, p.id AS passenger_id, p.name AS passenger_name, d.id AS driver_id, d.name AS driver_name,
      (SELECT COUNT(*) FROM chat_messages m WHERE m.booking_id=b.id) AS n,
      (SELECT created_at FROM chat_messages m WHERE m.booking_id=b.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_at,
      (SELECT text FROM chat_messages m WHERE m.booking_id=b.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS last_text,
      COALESCE((SELECT closed FROM chat_threads c WHERE c.booking_id=b.id),0) AS closed
      FROM bookings b JOIN trips t ON t.id=b.trip_id JOIN users p ON p.id=b.passenger_id JOIN users d ON d.id=t.driver_id
      WHERE EXISTS (SELECT 1 FROM chat_messages m WHERE m.booking_id=b.id) ORDER BY last_at DESC LIMIT 300`).all();
    const mutes = db.prepare('SELECT user_id FROM chat_mutes').all().map(r => r.user_id);
    return { chats: rows.map(r => ({ ...r, closed: !!r.closed, passenger_muted: mutes.includes(r.passenger_id), driver_muted: mutes.includes(r.driver_id) })), muted: mutes };
  });
  app.post('/admin/chats/:id/close', (db, req, b) => {
    requireRole(db, req, ['admin']);
    if (!db.prepare('SELECT 1 FROM bookings WHERE id=?').get(req.params.id)) throw new ApiError(404, 'المحادثة غير موجودة');
    const closed = b.closed === false ? 0 : 1;
    db.prepare('INSERT INTO chat_threads(booking_id,closed) VALUES(?,?) ON CONFLICT(booking_id) DO UPDATE SET closed=excluded.closed').run(req.params.id, closed);
    audit(db, req, closed ? 'chatClose' : 'chatReopen', { booking: req.params.id });
    return { ok: true };
  });
  app.post('/admin/chats/:id/delete', (db, req) => {
    requireRole(db, req, ['admin']);
    const n = db.prepare('DELETE FROM chat_messages WHERE booking_id=?').run(req.params.id).changes;
    audit(db, req, 'chatDelete', { booking: req.params.id, removed: n });
    return { ok: true, removed: n };
  });
  app.post('/admin/chat-mutes', (db, req, b) => {
    requireRole(db, req, ['admin']);
    const u = typeof b.user_id === 'string' && db.prepare("SELECT id, role FROM users WHERE id=? AND role IN ('passenger','driver')").get(b.user_id);
    if (!u) throw new ApiError(404, 'الحساب غير موجود');
    if (b.muted === false) db.prepare('DELETE FROM chat_mutes WHERE user_id=?').run(u.id);
    else db.prepare('INSERT OR IGNORE INTO chat_mutes(user_id) VALUES(?)').run(u.id);
    audit(db, req, b.muted === false ? 'chatUnmute' : 'chatMute', { user: u.id });
    return { ok: true };
  });
}
