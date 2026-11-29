# خريطة API

كل المسارات تحت `/api`. الجلسة في `Authorization: Bearer TOKEN`. الطلبات ذات جسم تستخدم JSON. الأخطاء تعيد `{error}` مع حالة HTTP غير 2xx. الصور تعود كبايتات بنوع MIME، وليست JSON. الصور المقبولة JPEG/PNG/WebP وبحد 2MiB للصورة؛ كل مستند يُرفع في طلب مستقل.

## الحسابات

| الطريقة والمسار | الجسم / النتيجة | الصلاحية |
|---|---|---|
| POST /auth/register | name, phone, password, role:passenger، email وmethod اختياريان. يعيد user, token | بلا جلسة |
| POST /auth/driver/apply | name, phone, password، photo اختياري. حساب pending | بلا جلسة |
| POST /auth/login | identifier (هاتف أو بريد)، password. يعيد user, token | بلا جلسة |
| POST /auth/logout | إبطال الجلسة | صاحب الجلسة |
| GET /me | كائن حساب بلا كلمة المرور أو مستنداته | مسجل |
| PATCH /me | name, phone, email, method، وللسائق car, plate, photo | صاحب الحساب |
| POST /me/password | current, next | صاحب الحساب |
| DELETE /me | يرفض الحجوزات النشطة، ثم يبطل الدخول ويُبقي سجل المعاملات | عميل |
| POST /auth/recover | identifier. في الوضع الافتراضي 503، بلا ادعاء إرسال. في الاختبار dev_code | بلا جلسة |
| POST /auth/reset | identifier, code, password | كود اختبار صالح |
| PUT /me/documents | أحد identity/license/vehicle بقيمة image data URL | سائق |
| GET /drivers/:id/documents/:kind | صورة المستند | السائق نفسه أو الإدارة |
| GET /drivers/:id/photo | صورة السائق | حساب مسجل |

## الرحلات والحجوزات

| الطريقة والمسار | الجسم / النتيجة | الصلاحية |
|---|---|---|
| GET /trips | trips. السائق رحلاته، العميل المتاح وما سبق حجزه | مسجل |
| POST /trips | from, to, date YYYY-MM-DD, time HH:mm, end HH:mm | سائق معتمد |
| POST /trips/schedule | from, to, date, times:[HH:mm] | سائق معتمد |
| POST /trips/:id/start | بدء رحلة open | مالك الرحلة |
| POST /trips/:id/arrive | stop من محطات الرحلة | مالك الرحلة |
| POST /trips/:id/end | انتقال إلى ending | مالك الرحلة |
| POST /trips/:id/cancel | إلغاء الرحلة وحجوزاتها | مالك الرحلة أو الإدارة |
| POST /trips/:id/confirm-end | اعتماد النهاية وإنشاء قيد المستحقات مرة واحدة | الإدارة |
| POST /bookings | trip_id, stop, seats، name/phone اختياريان من الحساب، sender, method, landmark, receipt data URL | عميل |
| GET /bookings | حجوزات الحساب أو رحلات السائق أو كل الحجوزات للإدارة | مسجل |
| POST /bookings/:id/cancel | إلغاء قبل الركوب، بشروط الحالة | مالك الحجز |
| POST /bookings/:id/board | code | مالك الحجز المؤكد |
| POST /bookings/:id/review | status:approved/rejected | الإدارة |
| GET /bookings/:id/receipt | صورة إيصال خاصة | مالك الحجز أو الإدارة |

## المال والإدارة

| الطريقة والمسار | الجسم / النتيجة | الصلاحية |
|---|---|---|
| GET /wallet | entries, withdrawals, total, available | سائق |
| POST /withdrawals | amount عدد صحيح، method, dest | سائق معتمد |
| GET /withdrawals | طلبات السائق أو كل الطلبات للإدارة | سائق / إدارة |
| POST /withdrawals/:id/review | status:transferred/rejected. تسجيل يدوي، لا يرسل أموالاً | الإدارة |
| POST /ledger/:id/payout | تسوية المتبقي بلا تكرار ولا استهلاك للحجوزات المعلقة | الإدارة |
| GET /admin/users | users، role اختياري | الإدارة |
| POST /admin/drivers/:id/status | status:approved/pending/suspended/blocked | الإدارة |
| POST /admin/users/:id/block | blocked:true/false | الإدارة |
| POST /admin/users/:id/reset-password | كلمة سر مؤقتة في الرد مرة واحدة؛ يبطل كل جلساته | الإدارة |
| GET /settings | settings | مسجل |
| PUT /settings | values كائن القيم المعتمدة | الإدارة |
| POST /complaints | text | مسجل |
| GET /complaints | شكاوى الحساب أو الجميع للإدارة | مسجل |
| POST /complaints/:id/solve | تعيين محلولة | الإدارة |
| GET /seen | seen حسب الحساب | مسجل |
| POST /seen/mark | key, ids | مسجل |
| GET /admin/ledger | ledger | الإدارة |
| GET /admin/audit | سجل المراجعة | الإدارة |

عمليات الحجز والحركة والسحب تقبل `Idempotency-Key` لمنع تكرار نفس التنفيذ. المفتاح مقيد بالحساب والطريقة والمسار وبصمة الجسم. راجع اختبارات التزامن والأمان للأمثلة الدقيقة. لا تعدِّل القاعدة المالية مباشرة لتجاوز حالة مرفوضة.

## Google sign-up (update 24 Nov)
`POST /auth/google {credential}`: linked identity -> login (customer or driver; admin never). Unlinked and no existing account with the same email -> `{needsProfile:true,name,email}` and NO account is created. Re-send with `{credential, role:'passenger'|'driver', phone, name?}` (phone must be an Egyptian mobile, unique; role admin refused) to create the account. Driver accounts are created `pending` and need admin approval. Existing email or phone -> 409; never auto-linked: sign in with password, then `POST /me/google` (passenger or driver). Phone is not verified by SMS. Legacy Google accounts with a `g-...` placeholder phone are shown a mandatory phone screen (PATCH /me).
