import { DatabaseSync } from 'node:sqlite';
import { openDb } from './db.mjs';

// نسخ احتياطي متسق لقاعدة SQLite عبر VACUUM INTO — نسخة كاملة متصالحة نقطة-زمنية،
// آمنة أثناء الكتابة لأن VACUUM INTO يأخذ قفل قراءة ويكتب نسخة جديدة.
export function backupTo(db, destPath) {
  db.exec(`VACUUM INTO '${destPath.replace(/'/g, "''")}'`);
  return destPath;
}

// فحص سلامة النسخة واسترجاعها: يفتح النسخة ويتحقق من integrity_check والجداول
export function verifyBackup(destPath) {
  const copy = new DatabaseSync(destPath);
  const integrity = copy.prepare('PRAGMA integrity_check').get().integrity_check;
  const tables = copy.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r => r.name);
  copy.close();
  return { ok: integrity === 'ok', integrity, tables };
}
