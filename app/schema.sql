-- مِيعاد — مخطط قاعدة البيانات (نسخة أولى للاختبار، SQLite)
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('passenger','driver','admin')),
  name TEXT NOT NULL,
  phone TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL DEFAULT '',
  password_hash TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'فودافون كاش',
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending','approved','blocked','suspended')),
  car TEXT NOT NULL DEFAULT '',
  plate TEXT NOT NULL DEFAULT '',
  verification_json TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS recovery_codes(
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  code TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS temp_cred(
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  expires_at TEXT NOT NULL,
  issued_by TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS settings(
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS trips(
  id TEXT PRIMARY KEY,
  from_place TEXT NOT NULL,
  to_place TEXT NOT NULL,
  date TEXT NOT NULL,
  time TEXT NOT NULL,
  end TEXT NOT NULL,
  driver_id TEXT NOT NULL REFERENCES users(id),
  fare INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','enroute','ending','completed','cancelled')),
  arrived TEXT,
  stops_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS trips_driver ON trips(driver_id, date);

CREATE TABLE IF NOT EXISTS bookings(
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  passenger_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  stop TEXT NOT NULL,
  seats INTEGER NOT NULL CHECK(seats >= 1),
  fare INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','cancelled')),
  boarded INTEGER NOT NULL DEFAULT 0,
  receipt TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS bookings_trip ON bookings(trip_id, status);
CREATE INDEX IF NOT EXISTS bookings_passenger ON bookings(passenger_id);

-- سند مالي واحد لكل رحلة: يمنع ازدواج الصرف مهما تكرر الطلب
CREATE TABLE IF NOT EXISTS ledger(
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  driver_id TEXT NOT NULL REFERENCES users(id),
  seats INTEGER NOT NULL,
  driver_amount INTEGER NOT NULL,
  platform_amount INTEGER NOT NULL,
  paid INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS ledger_driver ON ledger(driver_id, paid);

CREATE TABLE IF NOT EXISTS withdrawals(
  id TEXT PRIMARY KEY,
  driver_id TEXT NOT NULL REFERENCES users(id),
  amount INTEGER NOT NULL CHECK(amount >= 1),
  method TEXT NOT NULL CHECK(method IN ('فودافون كاش','إنستا باي')),
  dest TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','transferred','rejected')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  reviewed_at TEXT
);
CREATE INDEX IF NOT EXISTS withdrawals_driver ON withdrawals(driver_id, status);

CREATE TABLE IF NOT EXISTS complaints(
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  solved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- حالة «اتشاف» لكل حساب على حدة، وليست لكل دور
CREATE TABLE IF NOT EXISTS seen(
  account_id TEXT NOT NULL REFERENCES users(id),
  section_key TEXT NOT NULL,
  item_id TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(account_id, section_key, item_id)
);

-- مفاتيح عدم التكرار: نفس المفتاح من نفس الحساب يعيد نفس الرد دون تنفيذ جديد
CREATE TABLE IF NOT EXISTS idempotency(
  key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  body_hash TEXT NOT NULL DEFAULT '',
  status_code INTEGER NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY(key, user_id)
);

CREATE TABLE IF NOT EXISTS audit_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  actor_id TEXT,
  action TEXT NOT NULL,
  detail_json TEXT
);

-- الإيصالات: ثنائية داخل قاعدة البيانات (تشملها نسخة VACUUM INTO الاحتياطية)؛ لا روابط عامة، القراءة بنقطة موثقة فقط
CREATE TABLE IF NOT EXISTS receipts(
  booking_id TEXT PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- صور الحسابات (صورة السائق): BLOB داخل القاعدة يشمله النسخ الاحتياطي؛ القراءة موثقة فقط
CREATE TABLE IF NOT EXISTS user_photos(
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  byte_size INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS driver_documents(
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('identity','identity_back','license','vehicle')),
 mime TEXT NOT NULL, data BLOB NOT NULL, byte_size INTEGER NOT NULL,
 PRIMARY KEY(user_id,kind)
);

CREATE TABLE IF NOT EXISTS admin_audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  user_id TEXT NOT NULL,
  action TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subs(
  endpoint TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS google_identities(
  sub TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- نسخ احتياطية كاملة تُنشأ قبل حذف مواد الاختبار (تُنزَّل بمسار الإدارة)
CREATE TABLE IF NOT EXISTS purge_backups(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ids_json TEXT NOT NULL,
  data BLOB NOT NULL
);

-- تقفيل الأسبوع: لقطة ثابتة لحساب الأسبوع. القيود المالية لا تُحذف ولا يتغير مبلغها ولا حالة تسويتها؛ يُوسَم فقط رقم الأسبوع.
CREATE TABLE IF NOT EXISTS week_closes(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  closed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  closed_by TEXT,
  period_from TEXT,
  trips INTEGER NOT NULL,
  seats INTEGER NOT NULL,
  bookings INTEGER NOT NULL,
  gross INTEGER NOT NULL,
  platform INTEGER NOT NULL,
  driver_earned INTEGER NOT NULL,
  driver_paid INTEGER NOT NULL,
  driver_unpaid INTEGER NOT NULL,
  carried_unpaid INTEGER NOT NULL,
  pending_withdrawals INTEGER NOT NULL,
  snapshot_json TEXT NOT NULL
);
