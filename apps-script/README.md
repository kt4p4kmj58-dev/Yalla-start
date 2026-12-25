# بوت المحتوى على Google Apps Script

Gemini بيعمل الصورة والكابشن، والبوت بيبعتهم على تيليجرام بزرار موافقة، ولما توافق Buffer بينشرهم على صفحة الفيسبوك فوراً. مش محتاج Cloudflare ولا Claude API.

## 1. المفاتيح

| الاسم | منين |
|---|---|
| `TELEGRAM_BOT_TOKEN` | [@BotFather](https://t.me/BotFather): `/mybots` ثم البوت ثم API Token |
| `GEMINI_API_KEY` | [Google AI Studio](https://aistudio.google.com/apikey). توليد الصور غالباً محتاج تفعيل الدفع |
| `BUFFER_API_KEY` | وصّل صفحة الفيسبوك في [Buffer](https://buffer.com)، وبعدها Settings ثم API |
| `CLOUDINARY_URL` | حساب مجاني على [Cloudinary](https://cloudinary.com)، ومن API Keys انسخ السطر `cloudinary://KEY:SECRET@CLOUD` بعد وضع المفتاح والسر الحقيقيين مكان KEY وSECRET |

Cloudinary لازم لأن Buffer بيسحب الصورة من رابط عام، وروابط Google Drive مش بتشتغل معاه.

## 2. التشغيل

1. افتح [script.google.com](https://script.google.com) واضغط New project.
2. امسح الموجود، والصق محتوى ملف [`Code.gs`](Code.gs) كله، واحفظ.
3. من علامة الترس (Project Settings) انزل لـ **Script Properties**، وضيف المفاتيح الأربعة بنفس الأسماء.
4. ارجع للكود، اختار الدالة `setup` من فوق واضغط **Run**. جوجل هيطلب إذن: وافق. لو ظهر "Google hasn't verified this app"، اختار Advanced ثم Go to project، لأن السكريبت بتاعك إنت.
5. في الـ Execution log المفروض كل السطور ✅. افتح رابط تيليجرام اللي في الآخر واضغط Start، وخلال دقيقة هتوصلك رسالة الترحيب.

الرابط ده بيربط البوت بحسابك، فما تبعتوش لحد.

## الاستخدام

- أي موضوع تكتبه بيتحول لبوست، و`/new` بيختار الفكرة بنفسه.
- `/daily 10` بوست كل يوم الساعة 10، و`/stop` يوقفه.
- صورة وتحتها كلام: بيتعرضوا للموافقة زي ما هم.
- أول رد ممكن ياخد دقيقة، لأن البوت بيشوف الرسايل كل دقيقة.

لو نسخة Cloudflare اللي في `bot/` شغالة بنفس التوكن، وقّفها. الاتنين ما ينفعوش مع بعض.

## للمطورين

`node --test test/*.test.js`
