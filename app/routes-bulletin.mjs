// النشرة: عميل بلا رحلة متاحة يضغط على اتجاهه (مثلاً من جهينة إلى الكوامل). الجميع يرى رقماً لكل اتجاه: كم طالب يريد عربية الآن، بلا أسماء ولا أرقام.
// منشور واحد نشط لكل عميل، ينتهي بعد ساعة ونصف، ويُحذف فور حجزه رحلة في نفس اتجاهه (فيبقى الرقم هو المنتظرون فعلاً الآن).
import { bad, requireRole, allRoutes } from './core.mjs';
import { tx, getSetting } from './db.mjs';
import { audit } from './routes-ops.mjs';

export const BULLETIN_TTL_MIN = 90; // الافتراضي؛ الإدارة تغيّره من 30 إلى 240 دقيقة
const DEFAULT_DIRS = [{ from: 'جهينة', to: 'الكوامل' }, { from: 'الكوامل', to: 'جهينة' }];
// إعداد الإدارة: تشغيل/إيقاف، الاتجاهات المعروضة (مستقلة عن فتح الخطوط للحجز)، ومدة الصلاحية. محفوظ في settings فيبقى بعد إعادة التشغيل
export function bulletinConfig(db) {
  let c = {}; try { c = JSON.parse(getSetting(db, 'bulletinConfig') || '{}'); } catch {}
  const known = allRoutes(db);
  const dirs = (Array.isArray(c.directions) ? c.directions : DEFAULT_DIRS).filter(d => known.some(r => r.from === d.from && r.to === d.to));
  const ttl = Number.isInteger(c.ttl_min) && c.ttl_min >= 30 && c.ttl_min <= 240 ? c.ttl_min : BULLETIN_TTL_MIN;
  return { enabled: c.enabled !== false, directions: dirs.map(d => ({ from: d.from, to: d.to })), ttl_min: ttl };
}
export function initBulletinTables(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS bulletin_posts(
    passenger_id TEXT PRIMARY KEY REFERENCES users(id),
    from_place TEXT NOT NULL,
    to_place TEXT NOT NULL,
    created_ms INTEGER NOT NULL,
    expires_ms INTEGER NOT NULL
  )`);
}
// حجز رحلة يحذف منشور العميل فقط إذا كان اتجاه الرحلة هو اتجاه منشوره
export const clearBulletin = (db, passengerId, trip) => { try { db.prepare('DELETE FROM bulletin_posts WHERE passenger_id=? AND from_place=? AND to_place=?').run(passengerId, trip.from_place, trip.to_place); } catch {} };

// قاعدة الإخطار: نشر رحلة يُخطر كل عميل منشوره نشط في نفس اتجاه الرحلة (من وإلى)، مرة واحدة لكل شخص في كل عملية نشر.
export function waitingFor(db, trips) {
  const rows = db.prepare('SELECT passenger_id, from_place, to_place FROM bulletin_posts WHERE expires_ms>?').all(Date.now());
  return [...new Set(rows.filter(r => trips.some(t => t.from === r.from_place && t.to === r.to_place)).map(r => r.passenger_id))];
}

export function bulletinRoutes(app) {
  const counts = db => db.prepare('SELECT from_place, to_place, COUNT(*) AS n FROM bulletin_posts GROUP BY from_place, to_place').all();
  app.get('/bulletin', (db, req) => {
    const u = requireRole(db, req, ['passenger', 'driver', 'admin']);
    const now = Date.now(), cfg = bulletinConfig(db);
    db.prepare('DELETE FROM bulletin_posts WHERE expires_ms<=?').run(now);
    const c = counts(db);
    const directions = cfg.enabled ? cfg.directions.map(r => ({ from: r.from, to: r.to, count: c.find(x => x.from_place === r.from && x.to_place === r.to)?.n || 0 })) : [];
    const mine = u.role === 'passenger' && cfg.enabled ? db.prepare('SELECT from_place AS "from", to_place AS "to", expires_ms FROM bulletin_posts WHERE passenger_id=?').get(u.id) || null : null;
    return { enabled: cfg.enabled, directions, total: directions.reduce((n, d) => n + d.count, 0), mine, ttl_min: cfg.ttl_min, now };
  });
  app.post('/bulletin', (db, req, b) => {
    const u = requireRole(db, req, ['passenger']);
    const cfg = bulletinConfig(db);
    if (!cfg.enabled) bad('النشرة متوقفة حالياً');
    if (!cfg.directions.some(r => r.from === b.from && r.to === b.to)) bad('اختار اتجاه من الاتجاهات المتاحة');
    const now = Date.now(), exp = now + cfg.ttl_min * 60000;
    tx(db, () => db.prepare('INSERT INTO bulletin_posts(passenger_id,from_place,to_place,created_ms,expires_ms) VALUES(?,?,?,?,?) ON CONFLICT(passenger_id) DO UPDATE SET from_place=excluded.from_place, to_place=excluded.to_place, created_ms=excluded.created_ms, expires_ms=excluded.expires_ms').run(u.id, b.from, b.to, now, exp));
    return { ok: true, expires_ms: exp };
  });
  app.delete('/bulletin', (db, req) => {
    const u = requireRole(db, req, ['passenger']);
    db.prepare('DELETE FROM bulletin_posts WHERE passenger_id=?').run(u.id);
    return { ok: true };
  });
  // تحكم الإدارة: أعداد فقط (بلا أسماء)، تشغيل/إيقاف، اختيار الاتجاهات، المدة، ومسح الإعلانات
  app.get('/admin/bulletin', (db, req) => {
    requireRole(db, req, ['admin']);
    db.prepare('DELETE FROM bulletin_posts WHERE expires_ms<=?').run(Date.now());
    const cfg = bulletinConfig(db), c = counts(db);
    const rows = allRoutes(db).map(r => ({ from: r.from, to: r.to, line_open: !!r.active, shown: cfg.directions.some(d => d.from === r.from && d.to === r.to), count: c.find(x => x.from_place === r.from && x.to_place === r.to)?.n || 0 }));
    return { enabled: cfg.enabled, ttl_min: cfg.ttl_min, directions: rows, total: c.reduce((n, x) => n + x.n, 0) };
  });
  app.put('/admin/bulletin', (db, req, b) => {
    requireRole(db, req, ['admin']);
    const cur = bulletinConfig(db), known = allRoutes(db);
    const next = { enabled: b.enabled == null ? cur.enabled : !!b.enabled, directions: cur.directions, ttl_min: cur.ttl_min };
    if (b.ttl_min != null) { if (!Number.isInteger(b.ttl_min) || b.ttl_min < 30 || b.ttl_min > 240) bad('المدة من ٣٠ إلى ٢٤٠ دقيقة'); next.ttl_min = b.ttl_min; }
    if (b.directions != null) {
      if (!Array.isArray(b.directions)) bad('صيغة الاتجاهات غير صحيحة');
      for (const d of b.directions) if (!known.some(r => r.from === d.from && r.to === d.to)) bad('اتجاه غير موجود في الخطوط');
      next.directions = b.directions.map(d => ({ from: d.from, to: d.to }));
    }
    tx(db, () => {
      db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('bulletinConfig', JSON.stringify(next));
      // اتجاه أُخفي أو نشرة أُوقفت: تُمسح إعلاناتهما فلا يبقى رقم قديم يظهر لاحقاً
      for (const r of db.prepare('SELECT DISTINCT from_place, to_place FROM bulletin_posts').all())
        if (!next.enabled || !next.directions.some(d => d.from === r.from_place && d.to === r.to_place)) db.prepare('DELETE FROM bulletin_posts WHERE from_place=? AND to_place=?').run(r.from_place, r.to_place);
      audit(db, req, 'bulletin_config', { enabled: next.enabled, directions: next.directions.length, ttl_min: next.ttl_min });
    });
    return { ok: true, config: next };
  });
  app.post('/admin/bulletin/clear', (db, req, b) => {
    requireRole(db, req, ['admin']);
    const n = b && b.from ? db.prepare('DELETE FROM bulletin_posts WHERE from_place=? AND to_place=?').run(b.from, b.to).changes : db.prepare('DELETE FROM bulletin_posts').run().changes;
    audit(db, req, 'bulletin_clear', { removed: n });
    return { ok: true, removed: n };
  });
}
