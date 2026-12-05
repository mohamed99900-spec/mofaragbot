// صفحة بوت محمد فرج — مولّدة من build-page.py، متعدلهاش بالإيد
const PAGE = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>بوت محمد فرج — إدارة جروبات، مذاكرة، وذكاء اصطناعي</title>
<meta name="description" content="بوت تيليجرام لإدارة الجروبات والحماية، ألعاب ونقاط، قرآن وأذكار، مواقيت الصلاة والطقس، تذكيرات، وذكاء اصطناعي للنص والصورة والفيديو.">
<meta name="theme-color" content="#0B0B0C">
<meta property="og:title" content="بوت محمد فرج">
<meta property="og:description" content="إدارة جروبات كاملة، مواقيت صلاة وتذكيرات، وذكاء اصطناعي — على تيليجرام.">
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'%3E%3Crect width='100' height='100' rx='24' fill='%230B0B0C'/%3E%3Ctext x='50' y='68' font-size='52' text-anchor='middle' fill='%23E8C86A' font-family='serif'%3EM%3C/text%3E%3C/svg%3E">
<style>
  :root{
    --bg:#0B0B0C; --bg2:#101013; --card:#141417; --line:#26262b;
    --gold:#E8C86A; --txt:#f2efe9; --dim:#a9a49b; --r:18px;
  }
  *{box-sizing:border-box}
  html,body{margin:0;padding:0}
  body{
    background:var(--bg); color:var(--txt);
    font-family:"Tajawal","Segoe UI",system-ui,-apple-system,"Noto Kufi Arabic",Arial,sans-serif;
    line-height:1.7; -webkit-font-smoothing:antialiased;
  }
  a{color:inherit;text-decoration:none}
  .wrap{max-width:1080px;margin:0 auto;padding:0 20px}
  header{position:sticky;top:0;z-index:10;background:rgba(11,11,12,.86);backdrop-filter:blur(10px);border-bottom:1px solid var(--line)}
  .nav{display:flex;align-items:center;justify-content:space-between;height:64px}
  .brand{display:flex;align-items:center;gap:10px;font-weight:700}
  .logo{width:34px;height:34px;border-radius:10px;background:linear-gradient(160deg,#E8C86A,#8a6a2c);color:#0B0B0C;display:grid;place-items:center;font-weight:900}
  .nav-links{display:flex;gap:22px;font-size:15px;color:var(--dim)}
  .nav-links a:hover{color:var(--gold)}
  @media(max-width:720px){.nav-links{display:none}}
  .hero{position:relative;padding:74px 0 46px;text-align:center;overflow:hidden}
  .hero:before{content:"";position:absolute;inset:-30% 20% auto;height:420px;
    background:radial-gradient(closest-side,rgba(232,200,106,.16),transparent 70%);filter:blur(10px);pointer-events:none}
  .kicker{display:inline-flex;align-items:center;gap:8px;font-size:13px;color:var(--gold);
    border:1px solid rgba(232,200,106,.35);border-radius:999px;padding:6px 14px;background:rgba(232,200,106,.06)}
  h1{font-size:clamp(30px,5vw,52px);margin:18px 0 10px;letter-spacing:.5px}
  .sub{color:var(--dim);font-size:clamp(15px,2vw,19px);max-width:620px;margin:0 auto}
  .cta{display:flex;gap:12px;justify-content:center;flex-wrap:wrap;margin-top:30px}
  .btn{display:inline-flex;align-items:center;gap:9px;padding:13px 24px;border-radius:14px;font-weight:700;font-size:16px;
    border:1px solid var(--line);transition:transform .15s ease,border-color .15s ease}
  .btn:hover{transform:translateY(-2px)}
  .btn.primary{background:linear-gradient(160deg,#f0d488,#c99f45);color:#17130a;border-color:transparent;
    box-shadow:0 10px 30px -12px rgba(232,200,106,.7)}
  .btn.ghost{color:var(--txt)}
  .btn.ghost:hover{border-color:var(--gold)}
  .stats{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin:46px 0 10px}
  @media(max-width:720px){.stats{grid-template-columns:repeat(2,1fr)}}
  .stat{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:18px 14px;text-align:center}
  .stat b{display:block;font-size:26px;color:var(--gold);line-height:1.2}
  .stat span{font-size:13px;color:var(--dim)}
  section{padding:52px 0}
  h2{font-size:clamp(22px,3vw,30px);margin:0 0 8px;text-align:center}
  .lead{color:var(--dim);text-align:center;margin:0 0 30px;font-size:15px}
  .grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
  @media(max-width:900px){.grid{grid-template-columns:repeat(2,1fr)}}
  @media(max-width:600px){.grid{grid-template-columns:1fr}}
  .card{background:linear-gradient(180deg,var(--card),var(--bg2));border:1px solid var(--line);border-radius:var(--r);
    padding:22px;transition:border-color .18s ease,transform .18s ease}
  .card:hover{border-color:rgba(232,200,106,.45);transform:translateY(-3px)}
  .card .ic{width:42px;height:42px;border-radius:12px;display:grid;place-items:center;
    background:rgba(232,200,106,.1);border:1px solid rgba(232,200,106,.25);margin-bottom:12px}
  .card .ic svg{width:24px;height:24px;fill:none;stroke:var(--gold);stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
  .card h3{margin:0 0 6px;font-size:18px}
  .card p{margin:0;color:var(--dim);font-size:14.5px}
  .steps{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;counter-reset:s}
  @media(max-width:820px){.steps{grid-template-columns:1fr}}
  .step{background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:24px 20px 20px;position:relative}
  .step:before{counter-increment:s;content:counter(s);position:absolute;top:-14px;inset-inline-start:20px;
    width:28px;height:28px;border-radius:50%;background:var(--gold);color:#17130a;font-weight:900;
    display:grid;place-items:center;font-size:14px}
  .step b{display:block;margin:6px 0 4px;font-size:16px}
  .step span{color:var(--dim);font-size:14px}
  .chips{display:flex;flex-wrap:wrap;gap:10px;justify-content:center}
  .chip{background:var(--card);border:1px solid var(--line);border-radius:999px;padding:8px 16px;font-size:14px;color:var(--dim);direction:ltr;unicode-bidi:isolate}
  .chip:hover{color:var(--gold);border-color:rgba(232,200,106,.4)}
  footer{border-top:1px solid var(--line);padding:26px 0;color:var(--dim);font-size:14px;text-align:center}
  footer a{color:var(--gold)}
</style>
</head>
<body>
<header>
  <div class="wrap nav">
    <div class="brand"><span class="logo">M</span><span>بوت محمد فرج</span></div>
    <nav class="nav-links">
      <a href="#features">المميزات</a>
      <a href="#start">ابدأ</a>
      <a href="#commands">الأوامر</a>
      <a href="https://bakaloria.mofarag.workers.dev/vendor/app/" target="_blank" rel="noopener">تطبيق بكالوريا</a>
    </nav>
  </div>
</header>

<div class="hero wrap">
  <span class="kicker">● شغال 24/7 على Cloudflare</span>
  <h1>بوت واحد… لكل حاجة محتاجها</h1>
  <p class="sub">إدارة جروبات كاملة مع حماية وعقوبات، ألعاب ونقاط، قرآن وأذكار، ذكاء اصطناعي للنص والصورة والفيديو، ومواقيت صلاة وتذكيرات — كله بأزرار من غير أوامر.</p>
  <div class="cta">
    <a class="btn primary" href="https://t.me/MoFaragBot" target="_blank" rel="noopener">افتح البوت على تيليجرام ↗</a>
    <a class="btn ghost" href="https://bakaloria.mofarag.workers.dev/vendor/app/" target="_blank" rel="noopener">تطبيق بكالوريا</a>
  </div>
  <div class="stats">
    <div class="stat"><b>208</b><span>أمر جاهز</span></div>
    <div class="stat"><b>69</b><span>ملف بكالوريا</span></div>
    <div class="stat"><b>15</b><span>مادة دراسية</span></div>
    <div class="stat"><b>24/7</b><span>من غير توقف</span></div>
  </div>
</div>

<section id="features" class="wrap">
  <h2>المميزات</h2>
  <p class="lead">كل حاجة متجرّبة وشغالة — مش مجرد أزرار شكلها حلو.</p>
  <div class="grid">
    <div class="card"><div class="ic"><svg viewBox="0 0 24 24"><path d="M12 3l7 3v5.5c0 4-2.9 7.2-7 9.5-4.1-2.3-7-5.5-7-9.5V6l7-3z"/><path d="M9.2 12.2l2 2 3.6-3.8"/></svg></div><h3>إدارة وحماية</h3><p>حظر، كتم، إنذارات، قوانين، أقفال، منع لينكات وسبام، وحماية من التخريب — مع لوحة تحكم للأدمن.</p></div>
    <div class="card"><div class="ic"><svg viewBox="0 0 24 24"><rect x="3" y="8" width="18" height="9" rx="4.5"/><path d="M8 11v3M6.5 12.5h3"/><circle cx="15.8" cy="12" r="1"/><circle cx="17.8" cy="14.2" r="1"/></svg></div><h3>ألعاب ونقاط</h3><p>تريفيا، خمّن الرقم، نرد، حجر ورقة مقص، إكس أو — ونقاط ومستويات وترتيب ومتجر.</p></div>
    <div class="card"><div class="ic"><svg viewBox="0 0 24 24"><rect x="4" y="7" width="16" height="12" rx="3.5"/><path d="M12 3v4"/><circle cx="9" cy="13" r="1.2"/><circle cx="15" cy="13" r="1.2"/><path d="M9.5 16.5h5"/></svg></div><h3>ذكاء اصطناعي</h3><p>تلخيص، ترجمة، شرح، كتابة — وتوليد صور وفيديو من وصف بسيط.</p></div>
    <div class="card"><div class="ic"><svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z"/><path d="M4 20.5A2.5 2.5 0 016.5 18H20v3H6.5A2.5 2.5 0 014 18.5z"/></svg></div><h3>قرآن وأذكار</h3><p>١١٤ سورة، استماع لقارئ، تفسير آية، أذكار الصباح والمساء، وسبحة إلكترونية.</p></div>
    <div class="card"><div class="ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg></div><h3>مواقيت الصلاة</h3><p>مواقيت دقيقة لمدينتك، تنبيه مع كل صلاة، التاريخ الهجري، والطقس — من غير ما تفتح حاجة تانية.</p></div>
    <div class="card"><div class="ic"><svg viewBox="0 0 24 24"><path d="M12 3a5 5 0 00-5 5v3.5L5.5 15h13L17 11.5V8a5 5 0 00-5-5z"/><path d="M10 18a2 2 0 004 0"/></svg></div><h3>تذكيرات</h3><p>«فكّرني 30m اتصل بأمي» — تذكير في الوقت اللي تحدده، وقبل كل صلاة بربع ساعة.</p></div>
    <div class="card"><div class="ic"><svg viewBox="0 0 24 24"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/></svg></div><h3>تطبيق بكالوريا</h3><p>مساعد مذاكرة كامل: شات لكل مادة، المواد والدروس، المكتبة، ونظام البكالوريا.</p></div>
  </div>
</section>

<section id="start" class="wrap">
  <h2>ابدأ في دقيقة</h2>
  <p class="lead">مش محتاج تسجيل ولا إعدادات.</p>
  <div class="steps">
    <div class="step"><b>افتح البوت</b><span>اضغط «افتح البوت» وابعت /start في تيليجرام.</span></div>
    <div class="step"><b>اختار من الأزرار</b><span>القائمة فيها كل حاجة: كتب، ألعاب، ذكاء اصطناعي، تطبيق بكالوريا.</span></div>
    <div class="step"><b>للجروبات</b><span>ضيفه جروبك وارفع أدمن — هيشتغل بحماية وقوانين وترحيب تلقائي.</span></div>
  </div>
</section>

<section id="commands" class="wrap">
  <h2>أمثلة أوامر</h2>
  <p class="lead">اكتب الكلمة لوحدها من غير سلاش — أو بالسلاش، الاتنين شغالين.</p>
  <div class="chips">
    <span class="chip">/start</span><span class="chip" style="direction:rtl">نقاطي</span><span class="chip" style="direction:rtl">تخيل قطة</span>
    <span class="chip" style="direction:rtl">لخص نص</span><span class="chip" style="direction:rtl">ترجم</span><span class="chip" style="direction:rtl">فزورة</span>
    <span class="chip" style="direction:rtl">قرآن</span><span class="chip" style="direction:rtl">أذكار</span><span class="chip" style="direction:rtl">مواقيت</span><span class="chip" style="direction:rtl">فكرني 30m</span>
    <span class="chip">/help</span>
  </div>
</section>

<footer>
  <div class="wrap">
    تطوير <a href="https://t.me/MoFaragBot">محمد فرج</a> · البوت على تيليجرام:
    <a href="https://t.me/MoFaragBot" dir="ltr">@MoFaragBot</a>
  </div>
</footer>
</body>
</html>
`;

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/health") return new Response("ok", { headers: { "content-type": "text/plain; charset=utf-8" } });
    if (url.pathname !== "/" && url.pathname !== "/index.html") return new Response("404", { status: 404 });
    return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=60" } });
  },
};
