# Marwasalahbot: مساعد شخصي على تيليجرام

بوت خاص بيرد على صاحبه بس. بيفهم الكلام والصور والرسايل الصوتية، وبيدوّر على النت، وبيحفظ المهام والتذكيرات والملاحظات، وبيقدر ينفّذ طلبات متكررة زي ملخص كل يوم الصبح.

شغال على Cloudflare Workers، والردود من Claude API.

## التشغيل

1. **توكن البوت:** من [@BotFather](https://t.me/BotFather) ابعت `/mybots`، اختار البوت، وبعدها API Token.
2. **مفتاح Claude:** من [platform.claude.com](https://platform.claude.com) اعمل API key واشحن رصيد. الأفضل تحديد حد أقصى للصرف الشهري من نفس الموقع.
3. **النشر:** في [Cloudflare](https://dash.cloudflare.com) اختار Workers، واعمل Worker جديد من مستودع GitHub ده:
   - الاسم: `marwasalahbot`
   - المجلد (Root directory): `bot`
   - أمر النشر: `npx wrangler deploy`
4. **المفاتيح:** في إعدادات الـ Worker (Variables and Secrets) ضيف `TELEGRAM_BOT_TOKEN` و`ANTHROPIC_API_KEY` كـ Secret.
5. **التوصيل:** افتح `https://<عنوان الـ Worker>/setup`.
6. **القفل على صاحبه:** ابعت `/start` للبوت، وهيرد برقم. احفظ الرقم كـ Secret باسم `OWNER_ID`، وابعت `/start` تاني. قبل الخطوة دي البوت بيرد بالرقم بس.

المفاتيح مكانها Cloudflare بس. ما تتكتبش في المستودع لأنه عام.

## الإعدادات

في `wrangler.jsonc`:

| الاسم | الوظيفة |
|---|---|
| `TIMEZONE` | المنطقة الزمنية للتذكيرات (`Africa/Cairo`) |
| `MODEL` | موديل Claude. موديل أصغر بيقلل التكلفة |
| `EFFORT` | مقدار التفكير: `low` أسرع وأرخص، `high` أدق |

## للمطورين

`npm install` ثم `npm test`. الاختبارات بتشغّل الـ Worker محلياً قدام نسخ وهمية من تيليجرام وClaude، وبتاخد حوالي دقيقتين.
