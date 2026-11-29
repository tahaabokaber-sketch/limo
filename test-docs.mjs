// بيانات توثيق سائق اختبارية (صور صغيرة مزيفة بصيغة صحيحة، ليست مستندات حقيقية)
const PNG = 'data:image/png;base64,' + Buffer.from('mead-test-image').toString('base64');
export const DRV = { car: 'هاي إيس بيضاء', plate: 'س ع د 1234', photo: PNG, documents: { identity: PNG, identity_back: PNG, license: PNG, vehicle: PNG } };
export const TINY = PNG;
