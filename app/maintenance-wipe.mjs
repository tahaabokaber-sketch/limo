// خطوة صيانة لمرة واحدة (غير مربوطة بأي مسار في الخادم): حذف كل حسابات العملاء والسواقين مع حجوزاتهم ورحلاتهم وما يتبعها،
// مع الإبقاء على حساب الإدارة وإعداداته وسجلات التدقيق. تُنفَّذ بمعاملة واحدة، وتتراجع كاملةً عند أي خطأ أو مخالفة مفاتيح أجنبية.
export function wipeNonAdmin(db, { dryRun = false } = {}) {
  const ids = db.prepare("SELECT id FROM users WHERE role<>'admin'").all().map(r => r.id);
  const admins = db.prepare("SELECT count(*) c FROM users WHERE role='admin'").get().c;
  if (admins < 1) throw new Error('no admin account; refusing');
  const counts = {};
  db.exec('PRAGMA foreign_keys=ON');
  db.exec('BEGIN');
  try {
    const del = (name, sql) => { counts[name] = db.prepare(sql).run().changes; };
    const U = "(SELECT id FROM users WHERE role<>'admin')";
    const T = `(SELECT id FROM trips WHERE driver_id IN ${U})`;
    const B = `(SELECT id FROM bookings WHERE passenger_id IN ${U} OR trip_id IN ${T})`;
    del('receipts', `DELETE FROM receipts WHERE booking_id IN ${B}`);
    del('bookings', `DELETE FROM bookings WHERE passenger_id IN ${U} OR trip_id IN ${T}`);
    del('ledger', `DELETE FROM ledger WHERE driver_id IN ${U} OR trip_id IN ${T}`);
    del('withdrawals', `DELETE FROM withdrawals WHERE driver_id IN ${U}`);
    del('trips', `DELETE FROM trips WHERE driver_id IN ${U}`);
    del('complaints', `DELETE FROM complaints WHERE user_id IN ${U}`);
    del('seen', `DELETE FROM seen WHERE account_id IN ${U}`);
    del('idempotency', `DELETE FROM idempotency WHERE user_id IN ${U}`);
    del('push_subs', `DELETE FROM push_subs WHERE user_id IN ${U}`);
    del('sessions', `DELETE FROM sessions WHERE user_id IN ${U}`);
    del('temp_cred', `DELETE FROM temp_cred WHERE user_id IN ${U}`);
    del('recovery_codes', `DELETE FROM recovery_codes WHERE user_id IN ${U}`);
    del('google_identities', `DELETE FROM google_identities WHERE user_id IN ${U}`);
    del('user_photos', `DELETE FROM user_photos WHERE user_id IN ${U}`);
    del('driver_documents', `DELETE FROM driver_documents WHERE user_id IN ${U}`);
    del('users', "DELETE FROM users WHERE role<>'admin'");
    const bad = db.prepare('PRAGMA foreign_key_check').all();
    if (bad.length) throw new Error('foreign-key violations after wipe: ' + bad.length);
    if (db.prepare("SELECT count(*) c FROM users WHERE role='admin'").get().c !== admins) throw new Error('admin count changed');
    if (dryRun) db.exec('ROLLBACK'); else db.exec('COMMIT');
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
  return { removedUsers: ids.length, counts, dryRun };
}
