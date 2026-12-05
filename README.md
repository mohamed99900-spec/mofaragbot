# بوت محمد فرج — MoFaragBot

بوت تيليجرام كامل مبني على **Cloudflare Workers** + **D1** (قاعدة بيانات SQLite) + **KV**.
شغال لايف: [@MoFaragBot](https://t.me/MoFaragBot) · صفحة الويب: [index.html](index.html)

---

## المميزات

| القسم | التفاصيل |
|---|---|
| 🛡 إدارة وحماية | حظر، كتم، إنذارات، قوانين، أقفال، منع لينكات وسبام، حماية من التخريب، لوحة تحكم |
| 🎮 ألعاب ونقاط | تريفيا، خمّن الرقم، نرد، حجر ورقة مقص، إكس أو — نقاط ومستويات وترتيب ومتجر |
| 🤖 ذكاء اصطناعي | تلخيص، ترجمة، شرح، كتابة، توليد صور وفيديو |
| 📖 قرآن وأذكار | ١١٤ سورة، استماع لقارئ، آية بالبحث، أذكار، سبحة |
| 📚 كتب البكالوريا | ٦٩ ملف PDF على ١٥ مادة، بيتبعت ملفه على طول |
| 📱 تطبيق بكالوريا | زرار مباشر لتطبيق المذاكرة |

**١٩٢ أمر** بالعربي والإنجليزي، وتقدر تكتب الكلمة لوحدها من غير سلاش.

---

## كيف بيشتغل

```
تيليجرام ──webhook──> Cloudflare Worker ──> D1 (بيانات) + KV (كاش)
                              │
                              ├─> Workers AI / Gemini / Groq  (نص)
                              ├─> FLUX space / CF flux / pollinations (صور)
                              ├─> LTX space (فيديو)
                              └─> service binding ──> worker «bakaloria» (كتب البكالوريا)
```

- **مفيش سيرفر** بيقف ولا بينام: كله على حافة Cloudflare.
- **الكتب**: البوت بيقرأ `library.json` من worker بكالوريا كل ١٠ دقايق عبر service binding (لأن Cloudflare بتمنع worker يقرأ من worker تاني على نفس النطاق — خطأ 1042).
- **الصور/الفيديو**: سلسلة مزوّدين مجانيين بالترتيب، ولو الأول خلصت حصته بينزل على اللي بعده.

---

## النشر

### ١) المتطلبات
- حساب Cloudflare (مجاني)
- بوت تيليجرام من [@BotFather](https://t.me/BotFather)

### ٢) الأسرار (Secrets) على Cloudflare
```
TELEGRAM_BOT_TOKEN   توكن البوت من BotFather
ADMIN_IDS            أرقام الأدمنز مفصولة بفاصلة
DBG_KEY              مفتاح مسارات /health التشخيصية (اختياري)
GROQ_KEY             مفتاح Groq المجاني (نص)
GOOGLE_AI_KEY        مفتاح Gemini المجاني (نص)
HF_TOKEN             توكن Hugging Face المجاني (صور/فيديو)
```

### ٣) النشر من الطرفية
```bash
# بالـ API مباشرة (بدون wrangler)
python3 deploy.py worker.js

# أو بـ wrangler
npx wrangler deploy
```

### ٤) ربط الـ webhook
```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<worker>.workers.dev/webhook"
```

---

## ملاحظات

- **مفيش أي حاجة بفلوس**: كل المزوّدين على الخطط المجانية (Cloudflare Workers AI، Groq، Gemini، Hugging Face Spaces).
- **الخصوصية**: كلام الجروبات مش بيتخزن افتراضيًا؛ التسجيل بيتفعّل بقرار الأدمن.
- في نسخة الريبو دي `DBG_KEY` بيتقرأ من `env.DBG_KEY` ومش محفوظ في الكود.

## الترخيص

الاستخدام الشخصي. الكود ملك محمد فرج.
