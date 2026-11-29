import { readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// نسخة احتياطية يومية تلقائية: لقطة SQLite كاملة متسقة (VACUUM INTO) تُحفظ في جداول مستقلة داخل نفس قاعدة Turso
// (خارج قاعدة التطبيق فلا تتضخم النسخ بعضها داخل بعض) وتبقى آخر KEEP أيام. هذا يحمي من الأخطاء المنطقية
// (حذف بالخطأ، تلف بيانات، إعداد خاطئ) لكنه ليس نسخة خارج Turso: ضياع حساب Turso نفسه يحتاج نسخة منفصلة يدوية.
// فشل النسخة لا يوقف الخادم أبداً: يُسجَّل ويُعاد المحاولة في الدورة التالية.
const CHUNK = 512 * 1024;
export const KEEP = 7;
const FIRST_HOUR = 3; // بعد الثالثة فجراً بتوقيت القاهرة: وقت هادئ
const CHECK_MS = 30 * 60 * 1000;

export const cairoParts = (d = new Date()) => {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
  return { day: p.year + '-' + p.month + '-' + p.day, hour: +p.hour };
};

export async function initDaily(store) {
  await store.run([
    'CREATE TABLE IF NOT EXISTS daily_backup(day TEXT NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(day,part))',
    'CREATE TABLE IF NOT EXISTS daily_backup_meta(day TEXT PRIMARY KEY, bytes INTEGER NOT NULL, parts INTEGER NOT NULL, created_at TEXT NOT NULL, seq INTEGER NOT NULL)',
  ]);
}

export async function listDaily(store) {
  await initDaily(store);
  const [r] = await store.run(['SELECT day,bytes,created_at,seq FROM daily_backup_meta ORDER BY day DESC']);
  return r.rows.map(x => ({ day: String(store.cell(x[0])), bytes: Number(store.cell(x[1])), created_at: String(store.cell(x[2])), seq: Number(store.cell(x[3])) }));
}

export async function readDaily(store, day) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) return null;
  const [m] = await store.run([{ sql: 'SELECT parts FROM daily_backup_meta WHERE day=?', args: [day] }]);
  if (!m.rows.length) return null;
  const parts = Number(store.cell(m.rows[0][0])), out = [];
  for (let p = 0; p < parts; p++) {
    const [r] = await store.run([{ sql: 'SELECT data FROM daily_backup WHERE day=? AND part=?', args: [day, p] }]);
    if (!r.rows.length) return null;
    out.push(Buffer.from(store.cell(r.rows[0][0])));
  }
  return Buffer.concat(out);
}

// يأخذ اللقطة داخل طابور الخادم (لا كتابة وسطها) ثم يرفعها خارج الطابور حتى لا تتعطل الطلبات أثناء الرفع
export async function runDailyBackup(durable, store, { now = new Date(), keep = KEEP, tmp = join(tmpdir(), 'mead-daily.db') } = {}) {
  await initDaily(store);
  const { day } = cairoParts(now);
  const { bytes, seq } = await durable.serial(async () => {
    if (existsSync(tmp)) rmSync(tmp);
    durable.db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    const b = readFileSync(tmp); rmSync(tmp);
    return { bytes: b, seq: durable.seq };
  });
  const parts = Math.max(1, Math.ceil(bytes.length / CHUNK));
  await store.run([{ sql: 'DELETE FROM daily_backup WHERE day=?', args: [day] }, { sql: 'DELETE FROM daily_backup_meta WHERE day=?', args: [day] }]);
  for (let p = 0; p < parts; p++) await store.run([{ sql: 'INSERT INTO daily_backup(day,part,data) VALUES(?,?,?)', args: [day, p, bytes.subarray(p * CHUNK, (p + 1) * CHUNK)] }]);
  await store.run([{ sql: 'INSERT INTO daily_backup_meta(day,bytes,parts,created_at,seq) VALUES(?,?,?,?,?)', args: [day, bytes.length, parts, now.toISOString(), seq] }]); // الميتا آخراً: نسخة ناقصة لا تظهر أبداً
  const all = await listDaily(store);
  for (const o of all.slice(keep)) await store.run([{ sql: 'DELETE FROM daily_backup WHERE day=?', args: [o.day] }, { sql: 'DELETE FROM daily_backup_meta WHERE day=?', args: [o.day] }]);
  return { day, bytes: bytes.length, seq };
}

export const status = { lastOk: null, lastError: null, running: false };

// هل يلزم نسخة الآن؟ لا نسخة لهذا اليوم (بتوقيت القاهرة) وحان الوقت، أو لا توجد أي نسخة أصلاً
export function dueNow(list, now = new Date()) {
  const { day, hour } = cairoParts(now);
  if (list.some(x => x.day === day)) return false;
  return list.length === 0 || hour >= FIRST_HOUR;
}

export function startDailyBackups(durable, store, { log = console.log, checkMs = CHECK_MS, firstDelayMs = 60 * 1000 } = {}) {
  const tick = async () => {
    if (status.running) return;
    status.running = true;
    try {
      const list = await listDaily(store);
      if (dueNow(list)) { const r = await runDailyBackup(durable, store); status.lastOk = { ...r, at: new Date().toISOString() }; status.lastError = null; log('daily backup saved: ' + r.day + ' ' + r.bytes + ' bytes'); }
    } catch (e) { status.lastError = { at: new Date().toISOString(), message: String(e.message || e).slice(0, 200) }; log('daily backup failed (will retry): ' + status.lastError.message); }
    finally { status.running = false; }
  };
  const t1 = setTimeout(tick, firstDelayMs); const t2 = setInterval(tick, checkMs);
  t1.unref?.(); t2.unref?.();
  return { stop() { clearTimeout(t1); clearInterval(t2); }, tick };
}
