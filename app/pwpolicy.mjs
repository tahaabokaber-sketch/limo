// سياسة كلمات السر الجديدة فقط (تسجيل، تعيين بالكود، تغيير). تسجيل الدخول لا يتأثر بها أبداً.
// مصدر الإرشاد: NIST SP 800-63B-4 (قائمة منع للكلمات الشائعة، بلا قواعد تركيب، حد أقصى ٦٤ على الأقل).
// ملاحظة: NIST يشترط ١٥ خانة لكلمة سر وحيدة العامل؛ الحد هنا ١٥ كما يشترط NIST؛ يُسمح بالمسافات والجمل الطويلة ولا تُقصّ الكلمة.
export const MIN_NEW = 15, MAX_NEW = 128;
const COMMON = new Set(['password', 'password1', 'passw0rd', '12345678', '123456789', '1234567890', '11111111', '00000000', '01234567', 'qwertyui', 'qwerty123', 'abcd1234', 'iloveyou', 'admin123', 'letmein1', '87654321', 'مِيعاد123', 'limo12345', 'limo1234', 'mead1234', 'meaad123', 'password123', '1q2w3e4r', '12341234', '123123123', '1111111111', 'a1234567', 'aa123456', 'welcome1']);
export function newPasswordProblem(pw, ctx = {}) {
  const p = String(pw ?? '');
  if (p.length < MIN_NEW) return `اختر كلمة سر من ${MIN_NEW} حرفاً على الأقل (جملة تحفظها، والمسافات مسموحة)`;
  if (p.length > MAX_NEW) return 'كلمة السر طويلة جداً';
  const low = p.toLowerCase();
  if (COMMON.has(low) || /^(.)\1+$/.test(p)) return 'كلمة السر هذه شائعة وسهلة التخمين؛ اختر غيرها';
  const digits = p.replace(/\D/g, '');
  if (ctx.phone && (low === String(ctx.phone).toLowerCase() || (digits.length >= 8 && String(ctx.phone).replace(/\D/g, '').endsWith(digits)))) return 'لا تستخدم رقم موبايلك ككلمة سر';
  return null;
}
