import { DatabaseSync } from 'node:sqlite';
import { readFileSync, writeFileSync, rmSync, existsSync } from 'node:fs';

// تخزين دائم خارج الخادم: القاعدة تعمل محلياً بسرعة SQLite، وكل تغيير يُسجَّل
// في قاعدة Turso (libSQL عبر HTTP) قبل أن يُرسل الرد للمستخدم. عند إعادة تشغيل
// الخادم تُستعاد القاعدة من آخر لقطة + سجل التغييرات. عند فشل الحفظ يتوقف الخادم
// ولا يدّعي نجاحاً.

const CHUNK = 512 * 1024;
const b64 = u8 => Buffer.from(u8).toString('base64');

export class TursoStore {
  constructor(url, token) {
    this.endpoint = url.replace(/^libsql:\/\//, 'https://').replace(/\/$/, '') + '/v2/pipeline';
    this.token = token;
  }
  async run(stmts) {
    const requests = stmts.map(s => typeof s === 'string' ? { type: 'execute', stmt: { sql: s } } : {
      type: 'execute', stmt: { sql: s.sql, args: (s.args || []).map(a => a instanceof Uint8Array ? { type: 'blob', base64: b64(a) } : typeof a === 'number' ? { type: 'integer', value: String(a) } : { type: 'text', value: String(a) }) },
    });
    requests.push({ type: 'close' });
    const r = await fetch(this.endpoint, { method: 'POST', headers: { authorization: 'Bearer ' + this.token, 'content-type': 'application/json' }, body: JSON.stringify({ requests }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('durable store HTTP ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const j = await r.json();
    return j.results.slice(0, -1).map(x => {
      if (x.type === 'error') throw new Error('durable store: ' + (x.error?.message || 'error'));
      return x.response.result;
    });
  }
  cell(c) { if (!c || c.type === 'null') return null; if (c.type === 'blob') return new Uint8Array(Buffer.from(c.base64, 'base64')); if (c.type === 'integer') return Number(c.value); return c.value; }
  async init() {
    await this.run([
      'CREATE TABLE IF NOT EXISTS journal(seq INTEGER NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(seq,part))',
      'CREATE TABLE IF NOT EXISTS snap(id INTEGER NOT NULL, part INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(id,part))',
      'CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL)',
    ]);
  }
  async getSnapMeta() {
    const [r] = await this.run([{ sql: "SELECT v FROM meta WHERE k='snap'" }]);
    return r.rows.length ? JSON.parse(this.cell(r.rows[0][0])) : null; // {id, seq, parts}
  }
  async readSnap(meta) {
    const out = [];
    for (let p = 0; p < meta.parts; p++) {
      const [r] = await this.run([{ sql: 'SELECT data FROM snap WHERE id=? AND part=?', args: [meta.id, p] }]);
      out.push(Buffer.from(this.cell(r.rows[0][0])));
    }
    return Buffer.concat(out);
  }
  async readJournal(afterSeq) {
    const [r] = await this.run([{ sql: 'SELECT seq FROM journal WHERE seq>? AND part=0 ORDER BY seq', args: [afterSeq] }]);
    const seqs = r.rows.map(x => this.cell(x[0]));
    const entries = [];
    for (const seq of seqs) {
      const [d] = await this.run([{ sql: 'SELECT data FROM journal WHERE seq=? ORDER BY part', args: [seq] }]);
      entries.push({ seq, data: Buffer.concat(d.rows.map(x => Buffer.from(this.cell(x[0])))) });
    }
    return entries;
  }
  // دفعة سجلات بعبارة INSERT واحدة متعددة الصفوف: عبارة واحدة ذرّية في SQLite، فلا تُحفظ دفعة جزئية أبداً
  // (خط الأنابيب لا يوقف العبارات التالية عند فشل عبارة، لذلك لا نعتمد على BEGIN/COMMIT متعددة الخطوات).
  async appendJournalBatch(entries) {
    const rows = [], args = [];
    for (const { seq, data } of entries) {
      const parts = Math.max(1, Math.ceil(data.length / CHUNK));
      for (let p = 0; p < parts; p++) { rows.push('(?,?,?)'); args.push(seq, p, data.subarray(p * CHUNK, (p + 1) * CHUNK)); }
    }
    await this.run([{ sql: 'INSERT INTO journal(seq,part,data) VALUES ' + rows.join(','), args }]);
  }
  // كتابة ذرّية لسجل واحد؛ مفتاح (seq,part) يمنع نسختين من الخادم من الكتابة معاً بصمت
  async appendJournal(seq, data) {
    const stmts = ['BEGIN'];
    const parts = Math.max(1, Math.ceil(data.length / CHUNK));
    for (let p = 0; p < parts; p++) stmts.push({ sql: 'INSERT INTO journal(seq,part,data) VALUES(?,?,?)', args: [seq, p, data.subarray(p * CHUNK, (p + 1) * CHUNK)] });
    stmts.push('COMMIT');
    try { await this.run(stmts); }
    catch (e) { try { await this.run(['ROLLBACK']); } catch {} throw e; }
  }
  async writeSnapshot(seq, bytes) {
    const id = Date.now(), parts = Math.max(1, Math.ceil(bytes.length / CHUNK));
    for (let p = 0; p < parts; p++) await this.run([{ sql: 'INSERT INTO snap(id,part,data) VALUES(?,?,?)', args: [id, p, bytes.subarray(p * CHUNK, (p + 1) * CHUNK)] }]);
    await this.run(['BEGIN',
      { sql: "INSERT INTO meta(k,v) VALUES('snap',?) ON CONFLICT(k) DO UPDATE SET v=excluded.v", args: [JSON.stringify({ id, seq, parts })] },
      { sql: 'DELETE FROM journal WHERE seq<=?', args: [seq] },
      { sql: 'DELETE FROM snap WHERE id<>?', args: [id] },
      'COMMIT']);
  }
}

export async function openDurable(store, livePath, bootstrap) {
  await store.init();
  for (const s of ['', '-wal', '-shm', '-journal']) if (existsSync(livePath + s)) rmSync(livePath + s);
  const meta = await store.getSnapMeta();
  let seq = 0;
  if (meta) { writeFileSync(livePath, await store.readSnap(meta)); seq = meta.seq; }
  const db = new DatabaseSync(livePath);
  const entries = await store.readJournal(seq);
  if (entries.length) {
    bootstrap.schema(db); // الجداول يجب أن توجد قبل تطبيق التغييرات
    // المفاتيح الأجنبية مُعطَّلة أثناء الاسترجاع: السجل يحوي أصلاً كل الحذف المتسلسل الذي حدث وقت التنفيذ، فتطبيقه حرفياً
    // يمنع تنفيذ الحذف المتسلسل مرتين. أي تعارض غير متوقع (صف مفقود، قيد مخالف) يوقف الإقلاع بدل أن يُتجاهل بصمت.
    // نوع التعارض في SQLite: 1=DATA 2=NOTFOUND 3=CONFLICT 4=CONSTRAINT 5=FOREIGN_KEY؛ الإرجاع: 0=OMIT 1=REPLACE 2=ABORT
    db.exec('PRAGMA foreign_keys=OFF');
    for (const e of entries) {
      try { if (!db.applyChangeset(new Uint8Array(e.data), { onConflict: t => (t === 1 || t === 3) ? 1 : 2 })) throw new Error('aborted on an unexpected conflict'); }
      catch (err) { throw new Error('journal replay failed closed at seq ' + e.seq + ': ' + err.message); }
      seq = e.seq;
    }
    const bad = db.prepare('PRAGMA foreign_key_check').all();
    if (bad.length) throw new Error('journal replay left ' + bad.length + ' foreign-key violations; refusing to start');
    db.exec('PRAGMA foreign_keys=ON');
  }
  const replayed = entries.length;
  bootstrap.open(db);
  let session = db.createSession();
  // تجميع الحفظ (group commit): تُنفَّذ الطلبات فوراً وبالتتابع في الذاكرة، وتُجمَّع تغييراتها في دفعة واحدة تُكتب
  // في Turso. لا يُرسَل أي رد (كتابة أو قراءة) إلا بعد أن يصبح كل ما رآه أو غيّره دائماً. الدفعة تُكتب ذرّياً بالترتيب.
  let assigned = seq, durableSeq = seq, buffer = [], flushing = false, failure = null;
  let waiters = [], idle = [];
  const MAX_BATCH_BYTES = 1024 * 1024, MAX_BATCH_ENTRIES = 64;
  const settle = () => {
    const ok = waiters.filter(w => w.point <= durableSeq); waiters = waiters.filter(w => w.point > durableSeq);
    ok.forEach(w => w.res());
    if (durableSeq === assigned && !flushing) { idle.forEach(f => f()); idle = []; }
  };
  const fail = e => {
    failure = e; console.error('DURABLE WRITE FAILED, stopping to avoid divergence:', e.message); setTimeout(() => process.exit(1), 50);
    waiters.forEach(w => w.rej(e)); waiters = []; idle.forEach(f => f()); idle = [];
  };
  const kick = () => {
    if (flushing || failure) return;
    flushing = true;
    (async () => {
      try {
        while (buffer.length) {
          let n = 0, bytes = 0;
          while (n < buffer.length && n < MAX_BATCH_ENTRIES && (n === 0 || bytes + buffer[n].cs.length <= MAX_BATCH_BYTES)) bytes += buffer[n++].cs.length;
          const batch = buffer.slice(0, n);
          if (store.appendJournalBatch) await store.appendJournalBatch(batch.map(x => ({ seq: x.seq, data: x.cs })));
          else for (const x of batch) await store.appendJournal(x.seq, x.cs);
          buffer.splice(0, n); durableSeq = batch[batch.length - 1].seq; settle();
        }
      } catch (e) { fail(e); }
      flushing = false; settle();
    })();
  };
  const waitDurable = point => new Promise((res, rej) => { if (failure) return rej(failure); waiters.push({ point, res, rej }); kick(); });
  const drained = () => new Promise(res => { if (failure || (durableSeq === assigned && !flushing)) res(); else idle.push(res); });
  const d = {
    db, replayed, get seq() { return durableSeq; },
    // يُستدعى بعد كل طلب مباشرة (بلا await قبله): يأخذ تغييرات هذا الطلب، ثم ينتظر حتى يصبح كل ما سبق وما رآه دائماً. عند الفشل: توقف آمن.
    async commit() {
      if (failure) throw failure;
      const cs = session.changeset();
      session.close(); session = db.createSession();
      if (cs.length) { assigned++; buffer.push({ seq: assigned, cs }); }
      if (assigned === durableSeq) return false;
      await waitDurable(assigned);
      return cs.length > 0;
    },
    // لقطة آمنة: تنتظر حتى يصبح كل شيء دائماً، ثم تنفّذ fn بلا أي await قبل أول عملها، فلا يتخلل الطلبات تغيير غير محفوظ
    async serial(fn) {
      for (;;) { await drained(); if (failure) throw failure; if (durableSeq === assigned && !flushing && !session.changeset().length) break; }
      return fn();
    },
    async compact(tmpPath) {
      const { seq: sq } = await d.serial(async () => {
        if (existsSync(tmpPath)) rmSync(tmpPath);
        db.exec(`VACUUM INTO '${tmpPath.replace(/'/g, "''")}'`);
        const bytes = readFileSync(tmpPath); rmSync(tmpPath);
        return { seq: durableSeq, bytes };
      }).then(r => (d._snap = r.bytes, r));
      await store.writeSnapshot(sq, d._snap); d._snap = null;
    },
  };
  return d;
}

// استرجاع قاعدة حية من ملف نسخة احتياطية (SQLite كامل): يكتب النسخة كلقطة جديدة ويمسح سجل التغييرات القديم.
// يُنفَّذ والخادم متوقف فقط، وبعد أخذ نسخة جديدة من الوضع الحالي. لا يُستدعى من أي مسار في الخادم.
export async function restoreFromBackup(store, backupPath) {
  await store.init();
  const bytes = readFileSync(backupPath);
  const chk = new DatabaseSync(backupPath, { readOnly: true });
  const ok = chk.prepare('PRAGMA integrity_check').get().integrity_check === 'ok';
  const hasUsers = !!chk.prepare("SELECT 1 FROM sqlite_master WHERE name='users'").get();
  chk.close();
  if (!ok || !hasUsers) throw new Error('backup file failed validation; nothing written');
  const meta = await store.getSnapMeta();
  const [r] = await store.run(['SELECT COALESCE(MAX(seq),0) FROM journal']);
  const maxSeq = Math.max(store.cell(r.rows[0][0]) || 0, meta?.seq || 0);
  await store.writeSnapshot(maxSeq, bytes); // يبدّل اللقطة ويحذف كل السجل حتى maxSeq
  return { seq: maxSeq, bytes: bytes.length };
}
