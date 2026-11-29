import React from 'react';
// بطاقة تنزيل تطبيق أندرويد. تختفي داخل التطبيق نفسه (وضع standalone أو غلاف أندرويد).
export const APK_URL = '/downloads/Limo-android.apk';
function inApp() { try { return matchMedia('(display-mode: standalone)').matches || String(document.referrer).startsWith('android-app://') || (window as any).navigator.standalone === true; } catch { return false; } }
export function AppDownload({ compact = false }: { compact?: boolean }) {
  if (inApp()) return null;
  return <section className={'mead-card mead-appdl' + (compact ? ' mead-appdl-compact' : '')} aria-label="تنزيل تطبيق Limo">
    <div className="mead-appdl-text"><b>تطبيق Limo للموبايل</b><span>لأجهزة أندرويد. بعد التنزيل افتح الملف وفعّل «التثبيت من مصدر غير معروف» لو طلب منك الجهاز.</span></div>
    <a className="mead-appdl-btn" href={APK_URL} download="Limo.apk">تنزيل تطبيق أندرويد</a>
    <p className="mead-appdl-ios" role="note">تطبيق آيفون غير متاح حاليًا. تقدر تستخدم Limo من المتصفح.</p>
  </section>;
}
