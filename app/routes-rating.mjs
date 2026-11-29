// تقييم السائق بعد انتهاء الرحلة: نجمة من ١ إلى ٥ وتعليق اختياري، تقييم واحد لكل راكب لكل رحلة.
// الراكب يقيّم رحلة منتهية كان حجزه فيها معتمداً. السائق يرى المتوسط والعدد فقط. الإدارة ترى كل التقييمات.
import { bad, ApiError, requireRole, id } from './core.mjs';
import { notify, adminIds } from './push.mjs';
import { audit } from './routes-ops.mjs';

export function ratingRoutes(app) {
  app.post('/trips/:id/rate', (db, req, b) => {
    const u = requireRole(db, req, ['passenger']);
    const t = db.prepare('SELECT * FROM trips WHERE id=?').get(req.params.id);
    const bk = t && db.prepare("SELECT 1 FROM bookings WHERE trip_id=? AND passenger_id=? AND status='approved'").get(t.id, u.id);
    if (!t || !bk) throw new ApiError(404, 'لا توجد رحلة لك بهذا الرقم');
    if (t.status !== 'completed') bad('التقييم متاح بعد انتهاء الرحلة');
    const stars = b.stars;
    if (!Number.isInteger(stars) || stars < 1 || stars > 5) bad('اختر من ١ إلى ٥ نجوم');
    const comment = typeof b.comment === 'string' ? b.comment.trim().slice(0, 300) : '';
    if (db.prepare('SELECT 1 FROM driver_ratings WHERE trip_id=? AND passenger_id=?').get(t.id, u.id)) bad('قيّمت هذه الرحلة من قبل');
    db.prepare('INSERT INTO driver_ratings(id,trip_id,driver_id,passenger_id,stars,comment) VALUES(?,?,?,?,?,?)').run(id('Q'), t.id, t.driver_id, u.id, stars, comment || null);
    notify(db, adminIds(db), 'تقييم جديد', stars + ' نجوم لسائق', 'rt-' + t.id);
    return { ok: true };
  });

  // الراكب: تقييماته (لإخفاء زر التقييم). السائق: المتوسط والعدد. الإدارة: الكل مع اسم السائق والراكب.
  app.get('/ratings', (db, req) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    if (u.role === 'passenger') return { mine: db.prepare('SELECT trip_id, stars, comment FROM driver_ratings WHERE passenger_id=?').all(u.id) };
    if (u.role === 'driver') {
      const r = db.prepare('SELECT COUNT(*) n, AVG(stars) avg FROM driver_ratings WHERE driver_id=?').get(u.id);
      return { count: r.n, average: r.n ? Math.round(r.avg * 10) / 10 : null };
    }
    const rows = db.prepare(`SELECT r.id, r.trip_id, r.stars, r.comment, r.created_at, d.name AS driver_name, d.id AS driver_id, p.name AS passenger_name
      FROM driver_ratings r JOIN users d ON d.id=r.driver_id JOIN users p ON p.id=r.passenger_id ORDER BY r.created_at DESC LIMIT 500`).all();
    const per = db.prepare('SELECT r.driver_id, d.name, COUNT(*) n, AVG(r.stars) avg FROM driver_ratings r JOIN users d ON d.id=r.driver_id GROUP BY r.driver_id').all()
      .map(x => ({ driver_id: x.driver_id, name: x.name, count: x.n, average: Math.round(x.avg * 10) / 10 }));
    return { ratings: rows, drivers: per };
  });

  // الإدارة تحذف تقييماً (مسجّل في سجل الإدارة).
  app.post('/ratings/:id/delete', (db, req) => {
    requireRole(db, req, ['admin']);
    const r = db.prepare('SELECT id, trip_id, driver_id, stars FROM driver_ratings WHERE id=?').get(req.params.id);
    if (!r) throw new ApiError(404, 'التقييم غير موجود');
    db.prepare('DELETE FROM driver_ratings WHERE id=?').run(r.id);
    audit(db, req, 'deleteRating', { rating: r.id, trip: r.trip_id, driver: r.driver_id, stars: r.stars });
    return { ok: true };
  });
}
