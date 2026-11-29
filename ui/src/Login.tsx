import React, { useState, useEffect } from 'react';
import { useApp } from './store';
import { Button, Field, Icon, Upload, Mark } from './ui';
import { GoogleButton } from './GoogleButton';
import { AppDownload } from './AppDownload';

// شاشة الدخول في وضع الخادم: لا تظهر أي بيانات قبل جلسة موثقة من /auth/me.
// الدور يأتي من استجابة الخادم، وليس اختياراً من الواجهة.
const emptyDv = { car: '', plate: '', photo: '', idFront: '', idBack: '', license: '', vehicle: '' };
// كل بيانات توثيق السائق تُطلب عند التسجيل (حساب جديد أو Google): المستندات تراها الإدارة فقط ولا تظهر لأي راكب
function DriverFields({ dv, setDv }: any) {
  const p = (k: string) => (x: string) => setDv((o: any) => ({ ...o, [k]: x }));
  return <div className="mead-driver-verify">
    <p className="mead-muted mead-login-note"><Icon name="shield" size={14} /> بيانات التوثيق كلها مطلوبة الآن. تراها الإدارة فقط وتراجعها قبل تفعيل حسابك.</p>
    <Field label="نوع السيارة ولونها"><input value={dv.car} onChange={e => setDv({ ...dv, car: e.target.value })} placeholder="مثال: هاي إيس بيضاء" /></Field>
    <Field label="رقم لوحة السيارة"><input value={dv.plate} onChange={e => setDv({ ...dv, plate: e.target.value })} /></Field>
    <Upload label="صورتك الشخصية" value={dv.photo} onChange={p('photo')} />
    <Upload label="البطاقة الشخصية: صورة الوش" value={dv.idFront} onChange={p('idFront')} />
    <Upload label="البطاقة الشخصية: صورة الضهر" value={dv.idBack} onChange={p('idBack')} />
    <Upload label="رخصة القيادة" value={dv.license} onChange={p('license')} />
    <Upload label="صورة السيارة" value={dv.vehicle} onChange={p('vehicle')} />
  </div>;
}
const dvMissing = (dv: any) => !dv.car.trim() ? 'اكتب نوع السيارة' : !dv.plate.trim() ? 'اكتب رقم لوحة السيارة' : !dv.photo ? 'أضف صورتك الشخصية' : !dv.idFront ? 'أضف صورة وش البطاقة' : !dv.idBack ? 'أضف صورة ضهر البطاقة' : !dv.license ? 'أضف صورة رخصة القيادة' : !dv.vehicle ? 'أضف صورة السيارة' : '';
const dvPayload = (dv: any) => ({ car: dv.car.trim(), plate: dv.plate.trim(), photo: dv.photo, documents: { identity: dv.idFront, identity_back: dv.idBack, license: dv.license, vehicle: dv.vehicle } });

// استرجاع كلمة السر بكود يصل إلى رقم الموبايل المسجّل. لا يظهر النموذج إلا إذا أعلن الخادم أن قناة الإرسال مفعّلة؛ غير ذلك تبقى الرسالة الصريحة.
function Forgot() {
  const [en, setEn] = useState<boolean | null>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(1);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [pw, setPw] = useState('');
  const [msg, setMsg] = useState('');
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { fetch('/api/auth/recover/status').then(r => r.json()).then(j => setEn(!!j.enabled)).catch(() => setEn(false)); }, []);
  async function post(path: string, body: any) {
    const r = await fetch('/api/auth/' + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'تعذر الاتصال بالخادم');
    return j;
  }
  async function send(e: any) { e.preventDefault(); setMsg(''); setBusy(true); try { await post('recover', { identifier: phone.trim() }); setStep(2); setMsg('لو الرقم مسجل عندنا سيصله كود من ٦ أرقام صالح ١٠ دقائق.'); } catch (x: any) { setMsg(x.message); } setBusy(false); }
  async function reset(e: any) { e.preventDefault(); setMsg(''); setBusy(true); try { await post('reset', { identifier: phone.trim(), code: code.trim(), password: pw }); setOk(true); setMsg('تم تعيين كلمة السر الجديدة. سجّل الدخول بها الآن.'); } catch (x: any) { setMsg(x.message); } setBusy(false); }
  if (en === null) return null;
  if (!en) return (<p className="mead-muted mead-login-note"><Icon name="key" size={14} /> نسيت كلمة السر؟ لا يوجد إرسال كود تلقائي حالياً — الإدارة تصدر لك كلمة سر مؤقتة بعد التحقق منك شخصياً (مكالمة أو واتساب).</p>);
  if (!open) return <p className="mead-muted mead-login-note"><Icon name="key" size={14} /> <button type="button" className="mead-link" onClick={() => setOpen(true)}>نسيت كلمة السر؟</button></p>;
  return <form className="mead-login-form" onSubmit={step === 1 ? send : reset}>
    <Field label="رقم الموبايل المسجل"><input dir="ltr" type="tel" value={phone} onChange={e => setPhone(e.target.value)} disabled={step === 2} /></Field>
    {step === 2 && !ok && <><Field label="الكود (٦ أرقام)"><input dir="ltr" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e => setCode(e.target.value)} /></Field>
      <Field label="كلمة السر الجديدة" hint="١٥ حرفاً على الأقل (جملة تحفظها)"><input type="password" autoComplete="new-password" value={pw} onChange={e => setPw(e.target.value)} /></Field></>}
    {msg && <div className="mead-notice" role="alert">{msg}</div>}
    {!ok && <Button type="submit" disabled={busy}>{busy ? 'جارٍ الإرسال...' : step === 1 ? 'أرسل الكود' : 'تعيين كلمة السر'}</Button>}
  </form>;
}

export function LoginScreen() {
  const { login, register, googleLogin, forceChange } = useApp() as any;
  const [force, setForce] = useState<string | null>(null); // كلمة السر المؤقتة الحالية
  const [np, setNp] = useState('');
  const [gp, setGp] = useState<any>(null); // استكمال تسجيل Google: الدور ورقم الموبايل
  const [gv, setGv] = useState({ name: '', phone: '', role: 'passenger' });
  const [tab, setTab] = useState('login');
  const [v, setV] = useState({ name: '', phone: '', password: '', role: 'passenger' });
  const [dv, setDv] = useState(emptyDv);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k, x) => setV({ ...v, [k]: x });
  useEffect(() => { setErr(''); }, [dv]); // الرسالة القديمة تختفي بمجرد إضافة صورة أو تعديل بيان

  async function submitG(e) { e?.preventDefault?.(); setErr(''); setBusy(true); try { if (gv.role === 'driver') { const m = dvMissing(dv); if (m) { setErr(m); setBusy(false); return; } } await googleLogin(gp.credential, { role: gv.role, phone: gv.phone.trim(), name: gv.name.trim(), ...(gv.role === 'driver' ? dvPayload(dv) : {}) }); } catch (x) { setErr(x.message || 'تعذر إكمال التسجيل'); } setBusy(false); }
  async function submit(e) {
    e.preventDefault();
    setErr(''); setBusy(true);
    try {
      if (tab === 'login') await login(v.phone.trim(), v.password);
      else { if (v.role === 'driver') { const m = dvMissing(dv); if (m) { setErr(m); setBusy(false); return; } } await register({ name: v.name.trim(), phone: v.phone.trim(), password: v.password, role: v.role, ...(v.role === 'driver' ? dvPayload(dv) : {}) }); }
    } catch (x) { if (x.mustChange) { setForce(v.password); setErr(''); } else setErr(x.message || 'تعذر الاتصال بالخادم'); }
    setBusy(false);
  }
  async function submitForce(e) { e.preventDefault(); setErr(''); setBusy(true); try { await forceChange(force, np); } catch (x) { setErr(x.message || 'تعذر الاتصال بالخادم'); } setBusy(false); }

  if (force !== null) return <div className="mead-app mead-v2" data-theme="light" dir="rtl" lang="ar"><div className="mead-login"><div className="mead-card mead-login-card">
    <form className="mead-login-form" onSubmit={submitForce}>
      <p className="mead-muted mead-login-note"><Icon name="key" size={14} /> دخلت بكلمة سر مؤقتة من الإدارة. اختر كلمة سر جديدة لتكمل.</p>
      <Field label="كلمة السر الجديدة" hint="١٥ حرفاً على الأقل (جملة تحفظها)، مختلفة عن المؤقتة"><input type="password" autoComplete="new-password" value={np} onChange={e => setNp(e.target.value)} /></Field>
      {err && <div className="mead-notice" role="alert">{err}</div>}
      <Button type="submit" disabled={busy}>{busy ? 'جارٍ الحفظ...' : 'حفظ ودخول'}</Button>
    </form></div></div></div>;

  return <div className="mead-app mead-v2" data-theme="light" dir="rtl" lang="ar">
    <div className="mead-login">
      <div className="mead-card mead-login-card">
        <div className="mead-login-brand">
          <span className="mead-login-logo"><Mark size={46} /></span>
          <div><strong>Limo</strong><small>جهينة ← الكوامل · حجز مقاعد المواصلات</small></div>
        </div>
        {!gp && <>
        <div className="mead-login-tabs">
          <button type="button" className={tab === 'login' ? 'active' : ''} onClick={() => { setTab('login'); setErr(''); }}>دخول</button>
          <button type="button" className={tab === 'register' ? 'active' : ''} onClick={() => { setTab('register'); setErr(''); }}>حساب جديد</button>
        </div>
        <form onSubmit={submit}>
          {tab === 'register' && <>
            <Field label="الاسم بالكامل"><input value={v.name} onChange={e => set('name', e.target.value)} autoComplete="off" placeholder="الاسم بالكامل" /></Field>
            <Field label="نوع الحساب">
              <div className="mead-login-role">
                <button type="button" className={v.role === 'passenger' ? 'active' : ''} onClick={() => set('role', 'passenger')}><Icon name="user" size={15} /> عميل</button>
                <button type="button" className={v.role === 'driver' ? 'active' : ''} onClick={() => set('role', 'driver')}><Icon name="bus" size={15} /> سائق</button>
              </div>
            </Field>
            
          </>}
          <Field label="رقم الموبايل"><input type="tel" dir="ltr" value={v.phone} onChange={e => set('phone', e.target.value)} placeholder="01000000000" autoComplete="username" /></Field>
          {tab === 'register' && v.role === 'driver' && <DriverFields dv={dv} setDv={setDv} />}
          <Field label="كلمة السر"><input type="password" dir="ltr" value={v.password} onChange={e => set('password', e.target.value)} autoComplete={tab === 'login' ? 'current-password' : 'new-password'} /></Field>
          {err && <div className="mead-login-err" role="alert">{err}</div>}
          <Button disabled={busy} onClick={submit}>{busy ? 'جارٍ الاتصال...' : tab === 'login' ? 'دخول' : 'إنشاء الحساب'} <Icon name="arrow" /></Button>
        </form>
        </>}
        {!gp && <GoogleButton onCredential={async c => { setErr(''); try { const r = await googleLogin(c); if (r?.needsProfile) { setGp({ credential: c, email: r.email }); setGv({ name: r.name || '', phone: '', role: 'passenger' }); } } catch (x) { setErr(x.message || 'تعذر الدخول بحساب Google'); } }} />}
        {gp && <form className="mead-google-profile" onSubmit={submitG}>
          <p className="mead-muted mead-login-note">أكمل تسجيلك بحساب Google <bdi dir="ltr">{gp.email}</bdi></p>
          <Field label="الاسم بالكامل"><input value={gv.name} onChange={e => setGv({ ...gv, name: e.target.value })} autoComplete="name" /></Field>
          <Field label="نوع الحساب">
            <div className="mead-login-role">
              <button type="button" className={gv.role === 'passenger' ? 'active' : ''} onClick={() => setGv({ ...gv, role: 'passenger' })}><Icon name="user" size={15} /> عميل</button>
              <button type="button" className={gv.role === 'driver' ? 'active' : ''} onClick={() => setGv({ ...gv, role: 'driver' })}><Icon name="bus" size={15} /> سائق</button>
            </div>
          </Field>
          
          <Field label="رقم الموبايل (إجباري)"><input type="tel" dir="ltr" value={gv.phone} onChange={e => { setGv({ ...gv, phone: e.target.value }); setErr(''); }} placeholder="01000000000" autoComplete="tel" /></Field>
          {gv.role === 'driver' && <DriverFields dv={dv} setDv={setDv} />}
          {err && <div className="mead-login-err" role="alert">{err}</div>}
          <Button disabled={busy} onClick={submitG}>{busy ? 'جارٍ الحفظ...' : 'إنشاء الحساب'} <Icon name="arrow" /></Button>
          <button type="button" className="mead-link" onClick={() => { setGp(null); setErr(''); }}>إلغاء</button>
        </form>}
        {(gp ? gv.role === 'driver' : tab === 'register' && v.role === 'driver')
          ? <p className="mead-muted mead-login-note">الدخول برمز مشفر يتحقق منه الخادم. مستندات التوثيق تراها الإدارة فقط ولا تظهر للركاب.</p>
          : <p className="mead-muted mead-login-note">الدخول برمز مشفر يتحقق منه الخادم. الدفع حالياً بتحويل يدوي تراجعه الإدارة، والدفع الإلكتروني المباشر غير مفعّل بعد، ولا يوجد تحقق برسالة على الموبايل حتى الآن.</p>}
        <Forgot />
      </div>
      <div className="mead-login-dl"><AppDownload compact /></div>
      <section className="mead-card mead-login-about" aria-label="عن Limo">
        <h2>عن Limo</h2>
        <p>Limo تطبيق لحجز مقاعد المواصلات على خط جهينة ← الكوامل في محافظة سوهاج. تختار الرحلة وعدد المقاعد، وتحوّل ثمن التذكرة وترفع صورة الإيصال، وتراجع الإدارة الدفع وتؤكد حجزك.</p>
        <h3>كيف يعمل</h3>
        <ol><li>اختر الرحلة والمقاعد.</li><li>حوّل الأجرة وارفع صورة إيصال التحويل.</li><li>تراجع الإدارة الدفع وتؤكد الحجز.</li><li>تسافر مع سائق وثّقته الإدارة.</li></ol>
        <p>الدفع حالياً بتحويل يدوي تراجعه الإدارة. يمكن للسائقين التسجيل ونشر رحلاتهم بعد مراجعة الإدارة لمستنداتهم.</p>
      </section>
    </div>
  </div>;
}

// بوابة استكمال رقم الموبايل لحساب Google قديم أُنشئ برقم مؤقت داخلي (g-...)
export function PhoneGate() {
  const { completePhone, logout, session } = useApp() as any;
  const [phone, setPhone] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function submit(e) { e?.preventDefault?.(); setErr(''); setBusy(true); try { await completePhone(phone.trim()); } catch (x) { setErr(x.message || 'تعذر الحفظ'); } setBusy(false); }
  return <div className="mead-app mead-v2" data-theme="light" dir="rtl" lang="ar"><div className="mead-login"><div className="mead-card mead-login-card">
    <div className="mead-login-brand"><div><strong>أكمل حسابك</strong><small>{session.user.name}</small></div></div>
    <p className="mead-muted mead-login-note">اكتب رقم موبايلك الحقيقي لإكمال الحساب. نستخدمه للتواصل بخصوص الحجز والرحلة.</p>
    <form onSubmit={submit}>
      <Field label="رقم الموبايل (إجباري)"><input type="tel" dir="ltr" value={phone} onChange={e => { setPhone(e.target.value); setErr(''); }} placeholder="01000000000" autoComplete="tel" /></Field>
      {err && <div className="mead-login-err" role="alert">{err}</div>}
      <Button disabled={busy} onClick={submit}>{busy ? 'جارٍ الحفظ...' : 'حفظ ومتابعة'} <Icon name="arrow" /></Button>
      <button type="button" className="mead-link" onClick={() => logout()}>تسجيل الخروج</button>
    </form></div></div></div>;
}
