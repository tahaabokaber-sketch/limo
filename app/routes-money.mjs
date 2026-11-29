import { id, phoneOk, bad, deny, ApiError, availableBalance, requireRole } from './core.mjs';
import { tx } from './db.mjs';
import { audit } from './routes-ops.mjs';
import { notify, adminIds, tripPassengers } from './push.mjs';

// المحفظة والسحب والتسوية — القواعد المنقولة من إصلاح v10:
// المتاح = القيود غير المسواة ناقص طلبات السحب المعلقة فقط؛
// التحويل يستهلك أقدم القيود أولاً مع جزء من قيد عند الحاجة؛
// التسوية القديمة لا تستهلك مبالغ محجوزة أو مسواة.
export function moneyRoutes(app) {
  app.get('/wallet', (db, req) => {
    const u = requireRole(db, req, ['driver']);
    const entries = db.prepare('SELECT * FROM ledger WHERE driver_id=? ORDER BY created_at DESC').all(u.id);
    const withdrawals = db.prepare('SELECT * FROM withdrawals WHERE driver_id=? ORDER BY created_at DESC').all(u.id);
    return {
      entries, withdrawals,
      total: entries.reduce((n, l) => n + l.driver_amount, 0),
      available: availableBalance(db, u.id),
    };
  });

  app.post('/withdrawals', (db, req, b) => {
    const u = requireRole(db, req, ['driver']);
    if (u.status !== 'approved') deny('يلزم حساب سائق معتمد لطلب السحب');
    return tx(db, () => {
      const amount = +b.amount;
      if (!Number.isInteger(amount) || amount < 1) bad('اكتب مبلغ سحب صحيحاً بالجنيه');
      if (!['فودافون كاش', 'إنستا باي'].includes(b.method)) bad('اختار طريقة التحويل: فودافون كاش أو إنستا باي');
      if (!phoneOk(b.dest || '')) bad('اكتب رقماً مصرياً صحيحاً من ١١ رقماً لاستلام التحويل');
      const avail = availableBalance(db, u.id);
      if (amount > avail) bad('المبلغ أكبر من المتاح للسحب حالياً (' + avail + ' ج)');
      const w = { id: id('W'), driver_id: u.id, amount, method: b.method, dest: b.dest };
      db.prepare('INSERT INTO withdrawals(id,driver_id,amount,method,dest) VALUES(@id,@driver_id,@amount,@method,@dest)').run(w);
      notify(db, adminIds(db), 'طلب سحب جديد', w.amount + ' جنيه · ' + w.method, 'wd-' + w.id);
      return { withdrawal: w };
    });
  });

  app.get('/withdrawals', (db, req) => {
    const u = requireRole(db, req, ['driver', 'admin']);
    const rows = u.role === 'admin'
      ? db.prepare('SELECT * FROM withdrawals ORDER BY created_at DESC').all()
      : db.prepare('SELECT * FROM withdrawals WHERE driver_id=? ORDER BY created_at DESC').all(u.id);
    return { withdrawals: rows };
  });

  // مراجعة السحب: «تم التحويل» تستهلك القيود غير المسواة من الأقدم، مع تقسيم جزئي
  app.post('/withdrawals/:id/review', (db, req, b) => {
    requireRole(db, req, ['admin']);
    if (!['transferred', 'rejected'].includes(b.status)) bad('حالة مراجعة غير صحيحة');
    return tx(db, () => {
      const w = db.prepare('SELECT * FROM withdrawals WHERE id=?').get(req.params.id);
      if (!w || w.status !== 'pending') bad('تمت مراجعة طلب السحب هذا بالفعل');
      if (b.status === 'transferred') {
        let rest = w.amount;
        const unpaid = db.prepare('SELECT * FROM ledger WHERE driver_id=? AND paid=0 ORDER BY created_at, id').all(w.driver_id);
        for (const l of unpaid) {
          if (rest <= 0) break;
          const take = Math.min(rest, l.driver_amount);
          rest -= take;
          if (take === l.driver_amount) {
            db.prepare('UPDATE ledger SET paid=1 WHERE id=?').run(l.id);
          } else {
            // جزء من قيد: يقسم لجزأين، مدفوع ومتبقٍ
            db.prepare('UPDATE ledger SET driver_amount=?, seats=0, platform_amount=0, paid=1 WHERE id=?').run(take, l.id);
            db.prepare('INSERT INTO ledger(id,trip_id,driver_id,seats,driver_amount,platform_amount,paid,week_id) VALUES(?,?,?,?,?,?,0,?)')
              .run(l.id + '-' + w.id, l.trip_id, l.driver_id, l.seats, l.driver_amount - take, l.platform_amount, l.week_id ?? null);
          }
        }
        if (rest > 0) bad('رصيد السائق لا يغطي مبلغ هذا الطلب');
      }
      db.prepare('UPDATE withdrawals SET status=?, reviewed_at=? WHERE id=?').run(b.status, new Date().toISOString(), w.id);
      audit(db, req, 'reviewWithdrawal', { withdrawal: w.id, status: b.status, amount: w.amount });
      notify(db, [w.driver_id], b.status === 'transferred' ? 'تم تحويل طلب السحب' : 'رُفض طلب السحب', w.amount + ' جنيه', 'wr-' + w.id);
      return { ok: true };
    });
  });

  // تسوية قديمة لقيد واحد: لا تمس مبالغ محجوزة بطلبات معلقة ولا قيوداً مسواة
  app.post('/ledger/:id/payout', (db, req) => {
    requireRole(db, req, ['admin']);
    return tx(db, () => {
      const l = db.prepare('SELECT * FROM ledger WHERE id=?').get(req.params.id);
      if (!l || l.paid) bad('هذه المستحقات مسوّاة بالفعل');
      const pend = db.prepare("SELECT COALESCE(SUM(amount),0) n FROM withdrawals WHERE driver_id=? AND status='pending'").get(l.driver_id).n;
      const avail = availableBalance(db, l.driver_id);
      if (avail < l.driver_amount)
        bad('لا يمكن تسويتها الآن: ' + (pend > 0 ? 'عليه طلب سحب معلق بمبلغ ' + pend + ' ج محجوز من الرصيد، راجعه أولاً' : 'المتاح في محفظة السائق لا يغطي كامل هذه المستحقات') + '. المتاح الحالي ' + avail + ' ج');
      db.prepare('UPDATE ledger SET paid=1 WHERE id=?').run(l.id);
      audit(db, req, 'payout', { ledger: l.id, driver: l.driver_id, amount: l.driver_amount });
      return { ok: true };
    });
  });
}
