import { initReviewTables } from './routes-review.mjs';
import { initBulletinTables } from './routes-bulletin.mjs';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const dir = dirname(fileURLToPath(import.meta.url));

export const applySchema = db => db.exec(readFileSync(join(dir, 'schema.sql'), 'utf8'));
export function openDb(path = ':memory:', existing = null) {
  const db = existing || new DatabaseSync(path);
  applySchema(db);
  // Existing v1 databases: extend the driver status constraint without losing references.
  const userSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get().sql;
  if (!userSql.includes("'suspended'")) {
    db.exec('PRAGMA foreign_keys=OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      const updated = userSql.replace('CREATE TABLE users', 'CREATE TABLE users_next').replace('CREATE TABLE IF NOT EXISTS users', 'CREATE TABLE users_next').replace("'blocked'", "'blocked','suspended'");
      db.exec(updated);
      db.exec('INSERT INTO users_next SELECT * FROM users; DROP TABLE users; ALTER TABLE users_next RENAME TO users;');
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    finally { db.exec('PRAGMA foreign_keys=ON'); }
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Database migration foreign-key check failed');
  }
  // قواعد قائمة: السماح بنوع «ضهر البطاقة» في مستندات السائق (الموجود «identity» يبقى وجه البطاقة)
  const docSql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='driver_documents'").get().sql;
  if (!docSql.includes("'identity_back'")) {
    db.exec('PRAGMA foreign_keys=OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(docSql.replace(/CREATE TABLE (IF NOT EXISTS )?driver_documents/, 'CREATE TABLE driver_documents_next').replace("'identity','license'", "'identity','identity_back','license'"));
      db.exec('INSERT INTO driver_documents_next SELECT * FROM driver_documents; DROP TABLE driver_documents; ALTER TABLE driver_documents_next RENAME TO driver_documents;');
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    finally { db.exec('PRAGMA foreign_keys=ON'); }
    if (db.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Database migration foreign-key check failed');
  }
  const set = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
  for (const [k, v] of Object.entries({
    fare: '35', driverShare: '30', capacity: '14',
    routes: JSON.stringify([['جهينة', 'الكوامل'], ['الكوامل', 'جهينة']]),
    cash: 'لم يُضبط رقم التحويل بعد', insta: 'mead-demo@example.invalid',
    supportPhone: 'لم يُضبط بعد', adminWhatsApp: '01000000000', email: 'support@example.invalid',
    routeStops: JSON.stringify({
      'جهينة|الكوامل': ['الموقف', 'عصارة سروجه', 'الصيانة', 'الحميات', 'بنزينة كمال المرسى', 'الجامعة'],
      'الكوامل|جهينة': ['الجامعة', 'بنزينة كمال المرسى', 'الحميات', 'الصيانة', 'عصارة سروجه', 'الموقف'],
    }),
  })) set.run(k, v);
  // ترقية قواعد موجودة: عمود الإيصال
  try { db.exec('ALTER TABLE bookings ADD COLUMN receipt TEXT'); } catch {}
  try { db.exec('ALTER TABLE ledger ADD COLUMN week_id INTEGER'); } catch {}
  db.exec(`CREATE TABLE IF NOT EXISTS complaint_replies(id TEXT PRIMARY KEY, complaint_id TEXT NOT NULL, admin_id TEXT, text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_complaint_replies ON complaint_replies(complaint_id)');
  db.exec(`CREATE TABLE IF NOT EXISTS driver_ratings(id TEXT PRIMARY KEY, trip_id TEXT NOT NULL, driver_id TEXT NOT NULL, passenger_id TEXT NOT NULL, stars INTEGER NOT NULL, comment TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), UNIQUE(trip_id, passenger_id))`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_driver_ratings_driver ON driver_ratings(driver_id)');
  db.exec(`CREATE TABLE IF NOT EXISTS chat_messages(id TEXT PRIMARY KEY, booking_id TEXT NOT NULL, sender_id TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  db.exec('CREATE INDEX IF NOT EXISTS idx_chat_messages_booking ON chat_messages(booking_id, created_at)');
  db.exec('CREATE TABLE IF NOT EXISTS chat_threads(booking_id TEXT PRIMARY KEY, closed INTEGER NOT NULL DEFAULT 0)');
  db.exec(`CREATE TABLE IF NOT EXISTS chat_mutes(user_id TEXT PRIMARY KEY, muted_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  for (const [col, def] of [['code_hash', 'TEXT'], ['salt', 'TEXT'], ['attempts', 'INTEGER NOT NULL DEFAULT 0'], ['sends', 'INTEGER NOT NULL DEFAULT 0'], ['window_start', 'TEXT'], ['last_sent_at', 'TEXT']]) { try { db.exec('ALTER TABLE recovery_codes ADD COLUMN ' + col + ' ' + def); } catch {} }
  try { db.exec('CREATE TABLE IF NOT EXISTS temp_cred(user_id TEXT PRIMARY KEY REFERENCES users(id), expires_at TEXT NOT NULL, issued_by TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (strftime(\'%Y-%m-%dT%H:%M:%fZ\',\'now\')))'); } catch {}
  initReviewTables(db);
  initBulletinTables(db);
  try { db.exec('DELETE FROM recovery_codes WHERE code_hash IS NULL'); } catch {} // أكواد قديمة بنص صريح (وضع الاختبار فقط): تُحذف عند الترقية
  for(const col of ['resolution','resolution_note']){try{db.exec('ALTER TABLE bookings ADD COLUMN '+col+" TEXT NOT NULL DEFAULT ''");}catch{}}
  try { db.exec('ALTER TABLE bookings ADD COLUMN resolved_at TEXT'); } catch {}
  for(const col of ['sender','method','landmark']){try{db.exec('ALTER TABLE bookings ADD COLUMN '+col+" TEXT NOT NULL DEFAULT ''");}catch{}}
  // خطوط السير الموحدة: تُبنى من المفاتيح القديمة أول مرة، مع خطوط جاهزة غير مفعلة تظهر في الإدارة فقط
  if (!getSetting(db, 'routesV2')) {
    const lr = JSON.parse(getSetting(db, 'routes') || '[]');
    const ls = JSON.parse(getSetting(db, 'routeStops') || '{}');
    const all = lr.map(([f, t]) => ({ from: f, to: t, stops: ls[f + '|' + t] || [f, t], active: true }));
    for (const [f, t] of [['جهينة', 'الشهيد'], ['جهينة', 'الجامعة القديمة'], ['الجامعة القديمة', 'جهينة']])
      all.push({ from: f, to: t, stops: [f, t], active: false, fareSet: false });
    for (const r of all) if (r.fareSet == null) r.fareSet = true;
    db.prepare('INSERT INTO settings(key,value) VALUES(?,?)').run('routesV2', JSON.stringify(all));
  }
  // ترقية: خطوط محفوظة قبل علم fareSet — النشط منها كان مضبوطاً فعلاً، وغير النشط يحتاج تحديد السعر قبل التفعيل
  {
    const cur = JSON.parse(getSetting(db, 'routesV2') || '[]');
    // Remove inherited fallback keys only where no route fare was configured.
    for (const r of cur) if (r.fareSet === false) db.prepare('DELETE FROM settings WHERE key=?').run('routeFare:' + r.from + '|' + r.to);
    if (cur.some(r => r.fareSet == null)) {
      for (const r of cur) r.fareSet = !!r.active;
      db.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(cur), 'routesV2');
    }
  }
  return db;
}

export const getSetting = (db, k) => db.prepare('SELECT value FROM settings WHERE key=?').get(k)?.value;

// تنفيذ ذرّي: كل العمليات المالية داخل معاملة واحدة، تُلغى كلها عند أي خطأ
export function tx(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
