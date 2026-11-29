// Limo — عميل API للواجهة (مسودة مرحلة ٣، لا يُنشر قبل وجود خادم مستضاف)
// يستبدل useLocalState تدريجياً: كل إجراء من transact يقابله طلب للسيرفر.
// الواجهة الحالية (gen13) تبقى كما هي حتى يوجد خادم حي.

export function createClient(baseUrl, { onAuthLost } = {}) {
  let token = null, uid = null;
  const AMBIG = 'لم نتأكد إن كان الطلب اتسجل (انقطاع أو بطء في الاتصال). افتح القائمة وتأكد أولاً؛ لو لم تجده أعد الإرسال.';
  const call = async (method, path, body, idemKey) => {
    let res;
    try {
      res = await fetch(baseUrl.replace(/\/$/, '') + '/api' + path, {
        method,
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: 'Bearer ' + token } : {}),
          ...(idemKey ? { 'idempotency-key': idemKey } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        ...(typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(idemKey ? 90000 : 12000) } : {}), // القراءات لها مهلة قصيرة: طلب معلّق على شبكة موبايل ضعيفة لا يجمّد التحديث
      });
    } catch (e) {
      // انقطاع/مهلة بعد إرسال طلب كتابة: قد يكون الخادم نفّذه وضاع الرد
      const err = new Error(idemKey ? AMBIG : 'خطأ في الاتصال'); err.ambiguous = !!idemKey; throw err;
    }
    const json = await res.json().catch(() => ({}));
    if (res.status === 401 && onAuthLost) onAuthLost();
    if (!res.ok) {
      const err = new Error(json.error || 'خطأ في الاتصال'); err.status = res.status;
      err.ambiguous = !!idemKey && [502, 503, 504].includes(res.status); // الخادم/الوسيط لم يؤكد الحفظ: قد يكون حُفظ
      throw err;
    }
    return json;
  };
  const idem = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random());
  // مفتاح ثابت لكل «عملية منطقية» (حجز، إنشاء رحلة، جدولة رحلات فقط): نفس الطلب لنفس الحساب يُعاد بنفس المفتاح طالما لم يصل رد نهائي.
  // لا مهلة انتهاء: الخادم يحفظ مفاتيح عدم التكرار بلا حذف تلقائي، فيبقى المفتاح المعلّق حتى يصل رد نهائي (نجاح أو رفض واضح أو خطأ داخلي مُسجَّل).
  // يُحفظ في الجهاز بصمة SHA-256 للمحتوى فقط (بلا نص الإيصال أو الاسم أو الرقم) مع معرّف الحساب؛ الطلب المتطابق الجاري يُدمج (ضغطتان = طلب واحد).
  // بعد رد نهائي يُمسح المفتاح، فالحجز المتعمَّد الثاني بنفس البيانات يبقى حجزاً مستقلاً كما كان.
  const PEND = 'mead.pendingIdem', inflight = new Map();
  const ls = () => { try { return globalThis.localStorage; } catch { return null; } };
  const loadP = () => { try { return JSON.parse(ls()?.getItem(PEND) || '{}') || {}; } catch { return {}; } };
  const saveP = m => { try { ls()?.setItem(PEND, JSON.stringify(m)); } catch {} };
  const sha256 = str => {
    const K = new Uint32Array(64), H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    for (let i = 0, n = 2, c = 0; c < 64; n++) { let pr = true; for (let d = 2; d * d <= n; d++) if (n % d === 0) { pr = false; break; } if (pr) { K[c++] = Math.floor((Math.cbrt(n) % 1) * 2 ** 32); } }
    const m = new TextEncoder().encode(str), L = m.length, tot = ((L + 9 + 63) >> 6) << 6, b = new Uint8Array(tot); b.set(m); b[L] = 0x80;
    const dv = new DataView(b.buffer); dv.setUint32(tot - 8, Math.floor((L * 8) / 2 ** 32)); dv.setUint32(tot - 4, (L * 8) >>> 0);
    const w = new Uint32Array(64), rr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let o = 0; o < tot; o += 64) {
      for (let t = 0; t < 16; t++) w[t] = dv.getUint32(o + t * 4);
      for (let t = 16; t < 64; t++) { const s0 = rr(w[t - 15], 7) ^ rr(w[t - 15], 18) ^ (w[t - 15] >>> 3), s1 = rr(w[t - 2], 17) ^ rr(w[t - 2], 19) ^ (w[t - 2] >>> 10); w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0; }
      let [a, bb, c, d, e, f, g, h] = H;
      for (let t = 0; t < 64; t++) { const S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25), ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[t] + w[t]) >>> 0, S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22), mj = (a & bb) ^ (a & c) ^ (bb & c), t2 = (S0 + mj) >>> 0; h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0; }
      H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return [...H].map(x => x.toString(16).padStart(8, '0')).join('');
  };
  const keyed = (method, path, body) => {
    const scope = uid ? 'u:' + uid : 't:' + sha256(String(token)).slice(0, 16);
    const sig = sha256(scope + '\n' + method + ' ' + path + '\n' + JSON.stringify(body || {}));
    if (inflight.has(sig)) return inflight.get(sig);
    const m = loadP(), ks = Object.keys(m);
    if (ks.length > 50) delete m[ks.sort((a, b) => m[a].ts - m[b].ts)[0]];
    const key = m[sig]?.key || idem(); m[sig] = { key, ts: m[sig]?.ts || Date.now() }; saveP(m);
    const done = () => { const x = loadP(); delete x[sig]; saveP(x); };
    const p = call(method, path, body, key).then(r => { done(); return r; }, e => { if (!e.ambiguous) done(); throw e; }).finally(() => inflight.delete(sig));
    inflight.set(sig, p); return p;
  };

  return {
    setToken: t => { if (t !== token) uid = null; token = t; },
    // مصادقة
    register: v => call('POST', '/auth/register', { role: 'passenger', ...v }).then(r => { token = r.token; uid = r.user?.id || null; return r; }),
    login: (identifier, password) => call('POST', '/auth/login', { identifier, password }).then(r => { token = r.token; uid = r.user?.id || null; return r; }),
    googleConfig: () => call('GET', '/auth/google/config'),
    googleLogin: (credential, extra = {}) => call('POST', '/auth/google', { credential, ...extra }).then(r => { if (r.token) { token = r.token; uid = r.user?.id || null; } return r; }),
    googleLink: credential => call('POST', '/me/google', { credential }),
    googleStatus: () => call('GET', '/me/google'),
    googleUnlink: password => call('POST', '/me/google/unlink', { password }),
    logout: () => call('POST', '/auth/logout').finally(() => { token = null; uid = null; }),
    applyDriver: v => call('POST', '/auth/driver/apply', v),
    recover: identifier => call('POST', '/auth/recover', { identifier }),
    resetPassword: v => call('POST', '/auth/reset', v),
    me: () => call('GET', '/me').then(r => { if (r?.id) uid = r.id; return r; }),
    updateMe: v => call('PATCH', '/me', v),
    saveDocuments:v=>call('PUT','/me/documents',v),
    weeks: () => call('GET', '/admin/weeks'),
    closeWeek: () => call('POST', '/admin/weeks/close', {}),
    changePassword: v => call('POST', '/me/password', v),
    // رحلات وحجوزات — كل إجراء يحمل مفتاح عدم تكرار تلقائياً
    trips: () => call('GET', '/trips'),
    createTrip: v => keyed('POST', '/trips', v),
    scheduleTrips: v => keyed('POST', '/trips/schedule', v),
    tripAction: (id, action, body) => call('POST', `/trips/${id}/${action}`, body, idem()),
    bookings: () => call('GET', '/bookings'),
    book: v => keyed('POST', '/bookings', v),
    cancelBooking: id => call('POST', `/bookings/${id}/cancel`, {}, idem()),
    recordRefund: (id, note) => call('POST', `/bookings/${id}/record-refund`, { decision: 'refunded_outside', note }, idem()),
    reviewBooking: (id, status) => call('POST', `/bookings/${id}/review`, { status }),
    // محفظة وسحب
    wallet: () => call('GET', '/wallet'),
    withdraw: v => call('POST', '/withdrawals', v, idem()),
    reviewWithdrawal: (id, status) => call('POST', `/withdrawals/${id}/review`, { status }),
    payout: ledgerId => call('POST', `/ledger/${ledgerId}/payout`, {}),
    // إدارة وشكاوى وإعدادات
    users: role => call('GET', '/admin/users' + (role ? '?role=' + role : '')),
    setDriverStatus: (id, status) => call('POST', `/admin/drivers/${id}/status`, { status }),
    settings: () => call('GET', '/settings'),
    saveSettings: values => call('PUT', '/settings', { values }),
    complain: text => call('POST', '/complaints', { text }, idem()),
    complaints: () => call('GET', '/complaints'),
    replyComplaint: (id, text) => call('POST', `/complaints/${id}/reply`, { text }, idem()),
    solveComplaint: id => call('POST', `/complaints/${id}/solve`, {}),
    // حالة «اتشاف» لكل حساب على السيرفر
    seen: () => call('GET', '/seen'),
    markSeen: (key, ids) => call('POST', '/seen/mark', { key, ids }),
  };
}
