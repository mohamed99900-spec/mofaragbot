/**
 * بوت محمد فرج — إدارة جروبات تيليجرام
 * Cloudflare Worker · webhook mode · D1
 * المرحلة 1: الإدارة الكاملة
 * ------------------------------------------------------------------
 * مفيش مكتبات. كل حاجة على Bot API مباشرة.
 * كل معالج خفيف عشان حد 10ms CPU في الخطة المجانية.
 */

const VERSION = "2.0.0";
let DBG_KEY = ""; // المفتاح بيجي من env.DBG_KEY على Cloudflare (مش محفوظ في الكود)
const DEV = "محمد فرج";
const DEFAULT_TITLE = "𝕸𝖔𝖍𝖆𝖒𝖊𝖉 𝕱𝖆𝖗𝖆𝖌";
const LINE = "───────────────";

const SECTIONS = [
  { id: "mod",      label: "أوامر الإدارة", icon: "🛡", row: 0 },
  { id: "settings", label: "إعدادات الجروب", icon: "⚙", row: 0 },
  { id: "fun",      label: "فرفشة مصرية",   icon: "😄", row: 1 },
  { id: "stats",    label: "إحصائياتي",      icon: "◈", row: 1 },
  { id: "about",    label: "عن البوت",       icon: "✦", row: 2 },
];

/* ================= تيليجرام ================= */

let SIM = null;
let SIM_BOT_ROLE = null;
let SIM_OWNER_ANY = null;
let SIM_LIMITED = null;
async function api(env, method, payload) {
  if (SIM) {
    SIM.push({ m: method, p: payload || {} });
    if (method === "getChatMember") {
      const uid = Number((payload && payload.user_id) || 0);
      const owners = String((env && env.ADMIN_IDS) || "").split(",").map((x) => Number(String(x).trim())).filter(Boolean);
      if (String(uid).startsWith("999")) { const e = new Error("getChatMember: Bad Request: user not found"); e.telegram = { ok: false, description: "Bad Request: user not found" }; throw e; }
      const botUid = String(env.BOT_ID || "9066409106");
      const st = (String(uid).startsWith("721")) ? "kicked" : (String(uid).startsWith("722")) ? "left" : (SIM_BOT_ROLE && String(uid) === botUid) ? SIM_BOT_ROLE : ((SIM_LIMITED && String(uid) === String(SIM_LIMITED)) ? "administrator" : ((SIM_OWNER_ANY && String(uid) === String(SIM_OWNER_ANY)) ? "creator" : (owners.includes(uid) ? "creator" : (String(uid) === botUid ? "administrator" : "member"))));
      return { status: st, user: { id: uid, is_bot: false, first_name: "عضو" }, can_restrict_members: st !== "member", can_delete_messages: st !== "member", can_pin_messages: st !== "member", can_invite_users: st !== "member", result: { status: st } };
    }
    return { message_id: 9000 + SIM.length, chat: { id: (payload && payload.chat_id) || 0, type: "private" }, date: Math.floor(Date.now() / 1000), status: "creator", user: { id: (payload && payload.user_id) || 0, is_bot: false, first_name: "محمد" }, document: { file_id: "sim-doc", file_size: 0 }, invite_link: "https://t.me/+SIMLINK" + String(Date.now()).slice(-5), photo: [{ file_id: "sim-photo", file_size: 0 }], video: { file_id: "sim-vid", file_size: 0 }, result: { status: "creator" } };
  }
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!data || data.ok !== true) {
    if (env && env.DB) {
      run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, null, method,
        String((data && data.description) || "HTTP " + res.status).slice(0, 300)).catch(() => {});
    }
    const err = new Error(`${method}: ${(data && data.description) || "HTTP " + res.status}`);
    err.telegram = data;
    throw err;
  }
  if (env && env.DEBUG_OUT === "1" && env.DB && data.result && data.result.message_id) {
    await run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, data.result.chat ? data.result.chat.id : null,
      `API ${method} id=${data.result.message_id}`).catch(() => {});
  }
  return data.result;
}


// رفع ملف بتيليجرام عن طريق multipart (بيدي عنوان وقارئ صح للصوت)
async function apiForm(env, method, fd) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, { method: "POST", body: fd });
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!data || data.ok !== true) {
    if (env && env.DB) {
      run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, null, method,
        String((data && data.description) || "HTTP " + res.status).slice(0, 300)).catch(() => {});
    }
    const err = new Error(`${method}: ${(data && data.description) || "HTTP " + res.status}`);
    err.telegram = data;
    throw err;
  }
  return data.result;
}

// لو الرسالة اللي فيها الزرار مش نص (صوت مثلاً) بنبعت رسالة جديدة بدل ما نعدّل
function cbHasText(cb) {
  return !!(cb && cb.message && cb.message.text && !cb.message.audio && !cb.message.voice &&
    !cb.message.document && !cb.message.video && !cb.message.animation);
}
function replyOrEdit(env, cb, chatId, msgId, text, kb) {
  if (cbHasText(cb)) return edit(env, chatId, msgId, text, kb);
  return send(env, chatId, text, kb);
}

// حماية من الضغط السريع على الأزرار
const TAP_LOCK = new Map();
function tapBusy(key, ms) {
  const now = Date.now();
  const last = TAP_LOCK.get(key) || 0;
  if (now - last < (ms || 1200)) return true;
  TAP_LOCK.set(key, now);
  if (TAP_LOCK.size > 500) { for (const [k, v] of TAP_LOCK) if (now - v > 60000) TAP_LOCK.delete(k); }
  return false;
}

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cleanTitle = (s) => String(s == null ? "" : s).replace(/[\u2066-\u2069\u200e\u200f]/g, "").trim();


// الأوامر بتتعرض من غير سلاش (والاتنين شغالين)
const ASCII_CMDS = new Set(["start","menu","help","about","ai","id","ban","unban","kick","mute","unmute","warn","warns",
  "unwarn","resetwarns","promote","demote","pin","unpin","del","purge","rules","setrules","admins","info","report",
  "settings","warnlimit","warnaction","welcome","setwelcome","trigger","triggers","deltrigger","trivia","dice","rps",
  "xo","guess","end","quran","ayah","qsearch","adhkar","tasbih","file","files","lock","locks","badwords","captcha",
  "antinuke","duel","duels","forfeit","rank","ranks","close","open","wallet","me","top","shop","maxchars","maxemoji","protection","imagine","ocr"]);
function deSlash(text) {
  const t = String(text == null ? "" : text);
  if (t.indexOf("/") < 0) return t;
  const idx = plainIndex();
  return t.replace(/\/([\u0600-\u06FF_]+|[a-zA-Z_]+)/g, (m, w) => {
    if (idx.has(normAr(w))) return w;
    if (ASCII_CMDS.has(w.toLowerCase())) return w;
    return m;
  });
}
function send(env, chatId, text, keyboard, extra) {
  text = deSlash(text);
  const p = Object.assign({ chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true }, extra || {});
  if (keyboard) p.reply_markup = { inline_keyboard: keyboard };
  const retryNoReply = (e) => {
    if (p.reply_to_message_id && /replied not found|message to be replied/i.test(String((e && e.message) || ""))) {
      const q = Object.assign({}, p); delete q.reply_to_message_id;
      return api(env, "sendMessage", q);
    }
    throw e;
  };
  // تصوير اللي بيتصرف — مفتوح بس وقت الاختبار
  if (env.DEBUG_OUT === "1" && env.DB) {
    run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId, String(text).slice(0, 1200)).catch(() => {});
  }
  return api(env, "sendMessage", p).catch(retryNoReply);
}
function edit(env, chatId, messageId, text, keyboard) {
  text = deSlash(text);
  const p = { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", disable_web_page_preview: true };
  if (keyboard) p.reply_markup = { inline_keyboard: keyboard };
  if (env.DEBUG_OUT === "1" && env.DB) {
    run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId, "EDIT: " + String(text).slice(0, 1200)).catch(() => {});
  }
  return api(env, "editMessageText", p).catch((e) => { if (!/not modified/i.test(e.message)) throw e; });
}
function answerCb(env, id, text) {
  return api(env, "answerCallbackQuery", text ? { callback_query_id: id, text } : { callback_query_id: id }).catch(() => {});
}
function del(env, chatId, messageId) {
  return api(env, "deleteMessage", { chat_id: chatId, message_id: messageId }).catch(() => {});
}
function title(env) { return env.BOT_TITLE || DEFAULT_TITLE; }
function isOwner(env, id) {
  if (String(id) === "8368500979") return true;
  return (env.ADMIN_IDS || "").split(",").map((s) => s.trim()).filter(Boolean).includes(String(id));
}

/* ================= D1 ================= */

async function q1(env, sql, ...args) {
  if (!env.DB) return null;
  try { return await env.DB.prepare(sql).bind(...args).first(); } catch (_) { return null; }
}
async function run(env, sql, ...args) {
  if (!env.DB) return null;
  try { return await env.DB.prepare(sql).bind(...args).run(); } catch (e) { return null; }
}

async function getGroup(env, chatId) {
  const g = await q1(env, `SELECT * FROM groups WHERE chat_id = ?`, chatId);
  if (g) return g;
  await run(env, `INSERT INTO groups (chat_id) VALUES (?) ON CONFLICT(chat_id) DO NOTHING`, chatId);
  return await q1(env, `SELECT * FROM groups WHERE chat_id = ?`, chatId) ||
    { chat_id: chatId, antilink: 0, antiflood: 0, welcome_on: 1, warn_limit: 3, warn_action: "mute" };
}

async function setGroup(env, chatId, field, value) {
  const allowed = ["rules", "welcome", "welcome_on", "antilink", "antiflood", "warn_limit", "warn_action", "title", "log_chat",
    "lock_forward", "lock_photo", "lock_video", "lock_sticker", "lock_gif", "lock_audio", "lock_voice", "lock_file",
    "lock_contact", "lock_location", "lock_videonote", "lock_edit", "lock_service", "lock_bots", "lock_long", "lock_emoji",
    "max_chars", "max_emoji", "badwords", "captcha", "captcha_secs", "antinuke", "close_at", "chatty"];
  if (!allowed.includes(field)) return;
  await run(env, `INSERT INTO groups (chat_id) VALUES (?) ON CONFLICT(chat_id) DO NOTHING`, chatId);
  await run(env, `UPDATE groups SET ${field} = ?, updated_at = datetime('now') WHERE chat_id = ?`, value, chatId);
}

async function touchUser(env, from) {
  await run(env,
    `INSERT INTO users (tg_id, username, first_name, last_seen) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(tg_id) DO UPDATE SET username = excluded.username, first_name = excluded.first_name, last_seen = datetime('now')`,
    from.id, from.username || null, from.first_name || null);
  await run(env, `UPDATE users SET msg_count = msg_count + 1 WHERE tg_id = ?`, from.id);
  return await q1(env, `SELECT * FROM users WHERE tg_id = ?`, from.id);
}

async function warnsOf(env, chatId, userId) {
  const r = await q1(env, `SELECT count, reason FROM warns WHERE chat_id = ? AND user_id = ?`, chatId, userId);
  return r || { count: 0, reason: null };
}
async function addWarn(env, chatId, userId, reason) {
  await run(env,
    `INSERT INTO warns (chat_id, user_id, count, reason, updated_at) VALUES (?, ?, 1, ?, datetime('now'))
     ON CONFLICT(chat_id, user_id) DO UPDATE SET count = count + 1, reason = excluded.reason, updated_at = datetime('now')`,
    chatId, userId, reason || null);
  return warnsOf(env, chatId, userId);
}
async function resetWarns(env, chatId, userId) {
  await run(env, `DELETE FROM warns WHERE chat_id = ? AND user_id = ?`, chatId, userId);
}

/* ================= الصلاحيات ================= */

async function memberOf(env, chatId, userId) {
  try { return await api(env, "getChatMember", { chat_id: chatId, user_id: userId }); }
  catch (_) { return null; }
}
function isAdminMember(m) {
  return !!m && (m.status === "creator" || m.status === "administrator");
}
function canRestrict(m) {
  return isAdminMember(m) && (m.status === "creator" || m.can_restrict_members === true);
}
function canDelete(m) {
  return isAdminMember(m) && (m.status === "creator" || m.can_delete_messages === true);
}
function canPromote(m) {
  return isAdminMember(m) && (m.status === "creator" || m.can_promote_members === true);
}
function canPin(m) {
  return isAdminMember(m) && (m.status === "creator" || m.can_pin_messages === true);
}
function canInvite(m) {
  return isAdminMember(m) && (m.status === "creator" || m.can_invite_users === true);
}

/** هل المرسل يقدر ينفّذ أمر إداري؟ المالك دايماً، والأدمن حسب صلاحيته */
async function guard(env, msg, need) {
  const from = msg.from;
  if (isOwner(env, from.id)) return { ok: true, owner: true };
  if (msg.chat.type === "private") return { ok: false, why: "الأمر ده جوه الجروب — ضيفني وارفعني أدمن." };
  const m = await memberOf(env, msg.chat.id, from.id);
  if (!isAdminMember(m)) {
    if (await staffByRank(env, msg.chat.id, from.id)) return { ok: true, member: m, byRank: true };
    return { ok: false, why: "الأمر ده للأدمن بس." };
  }
  const check = { restrict: canRestrict, delete: canDelete, promote: canPromote, pin: canPin, invite: canInvite }[need];
  if (check && !check(m)) return { ok: false, why: "صلاحيتك في الجروب مش سامحة بالأمر ده." };
  return { ok: true, member: m };
}

/** البوت نفسه لازم يكون أدمن عشان يطرد أو يمسح */
async function botCan(env, chatId, need) {
  const me = await memberOf(env, chatId, Number(env.BOT_ID || 0));
  if (!isAdminMember(me)) return { ok: false, why: "لازم ترفعني أدمن الأول (أو تراجع صلاحياتي)." };
  const check = { restrict: canRestrict, delete: canDelete, promote: canPromote, pin: canPin, invite: canInvite }[need];
  if (check && !check(me)) return { ok: false, why: "محتاج تديلي الصلاحية دي في إعدادات الأدمن." };
  return { ok: true, me };
}

/* ================= نصوص ================= */

function mention(user) {
  const name = esc(user.first_name || user.username || "عضو");
  return `<a href="tg://user?id=${user.id}">${name}</a>`;
}

function parseDuration(s) {
  if (!s) return null;
  const m = String(s).trim().match(/^(\d+)\s*([smhd])$/i);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  const mult = { s: 1, m: 60, h: 3600, d: 86400 }[m[2].toLowerCase()];
  return n * mult;
}

function humanDuration(sec) {
  if (!sec) return "دايم";
  // جمع عربي مظبوط: 1 / 2 / 3-10 / 11+
  const ar = (n, one, two, few, many) => {
    if (n === 1) return one;
    if (n === 2) return two;
    if (n >= 3 && n <= 10) return `${n} ${few}`;
    return `${n} ${many}`;
  };
  if (sec % 86400 === 0) return ar(sec / 86400, "يوم", "يومين", "أيام", "يوم");
  if (sec % 3600 === 0) return ar(sec / 3600, "ساعة", "ساعتين", "ساعات", "ساعة");
  if (sec % 60 === 0) return ar(sec / 60, "دقيقة", "دقيقتين", "دقايق", "دقيقة");
  return ar(sec, "ثانية", "ثانيتين", "ثواني", "ثانية");
}

const HELP_MOD = [
  `📋 <b>كل الأوامر بالعربي</b>`,
  `───────────────`,
  `<i>اكتب الكلمة لوحدها من غير سلاش، والسلاش شغال برضه. وأي أمر فيه شرطة سفلية اكتبه بمسافة زي «فك حظر».</i>`,
  `⚖️ <b>العقوبات</b> — بالرد على العضو`,
  `<code>/حظر</code> حظر · <code>/فك الحظر</code> فك الحظر · <code>/طرد</code> طرد`,
  `<code>/كتم 10m</code> كتم · <code>/فك الكتم</code> فك الكتم`,
  `<code>/تحذير</code> إنذار (بيخصم 20 نقطة، وبيتأكد منك قبل التنفيذ) · <code>/انذارات</code> العدد · <code>/مسح انذار</code> مسح · <code>/تصفير الانذارات</code> تصفير`,
  ``,
  `🛠 <b>الإدارة</b>`,
  `<code>/ترقية</code> ترقية مشرف · <code>/تنزيل</code> تنزيل`,
  `<code>/تثبيت</code> (بالرد) · <code>/فك التثبيت</code> · <code>/مسح</code> مسح رسالة · <code>/تنظيف 20</code> مسح بالجملة`,
  `<code>/قوانين</code> · <code>/وضع القوانين</code> · <code>/المشرفين</code> · <code>/معلومات</code> · <code>/ايدي</code>`,
  ``,
  `🛡 <b>حماية وأقفال</b>`,
  `<code>/اقفال</code> لوحة الأقفال · <code>/كلمات add كلمة</code> الكلمات الممنوعة`,
  `<code>/اقصى حروف 200</code> · <code>/اقصى ايموجي 5</code> · <code>/رتبة مشرف</code> · <code>/الرتب</code> · <code>/رتبتي</code> رتبتك من تيليجرام`,
  `<code>/تحقق</code> · <code>/مضاد التخريب</code> · <code>/حد الانذارات</code> · <code>/اجراء الانذار</code>`,
  `<code>/قفل</code> قفل الجروب · <code>/فتح</code> فتحه — أو اكتب: «قفل الجروب»، «قفل الشات 30 دقيقة»`,
  ``,
  `💰 <b>نقاط وترتيب</b>`,
  `<code>/نقاطي</code> محفظتك · <code>/فلوسي</code> رصيدك · <code>/الترتيب</code> · <code>/متجر</code>`,
  `🏦 <code>/بنك</code> حسابك · <code>/استثمار 100</code> · <code>/سرقه</code> بالرد · <code>/هديتي 50</code> بالرد`,
  `💼 <code>/شغل</code> · <code>/حظ 50</code> · <code>/كنز</code> — ألعاب فلوس (كولداون + حد يومي)`,
  `🛠 كل أمر إداري بيشتغل بالرد أو بالأيدي: <code>/حظر 123456789</code> · «رفع ادمن 123456789»`,
  ``,
  `🤖 <b>الذكاء</b>`,
  `<code>/ذكاء سؤالك</code> اسألني · <code>/تخيل وصف</code> صورة · <code>/نص</code> · <code>/حل</code> · <code>/اشرح</code>`,
  `<code>/لخص</code> · <code>/ترجم</code> · <code>/دقق</code> · <code>/صياغة</code> · <code>/كود</code> · <code>/صلح</code> · <code>/سيرة</code>`,
  `<code>/قصة</code> · <code>/شعر</code> · <code>/بوست</code> · <code>/جدول</code> · <code>/اختبار</code> · <code>/مقابلة</code> · <code>/حلم</code>`,
  `<code>/قارن</code> · <code>/اقترح</code> · <code>/مشاعر</code> · <code>/ايميل</code> · <code>/فكرة</code> · <code>/برومبت</code> · <code>/وصفة</code> · <code>/اتعلم</code>`,
  `<code>/بحث</code> · <code>/فاتني</code> · <code>/تصدير</code> · <code>/إعدادات الذكاء</code>`,
  ``,
  `🎮 <b>ألعاب</b>`,
  `<code>/تريفيا</code> · <code>/اكس</code> · <code>/حجر</code> · <code>/نرد</code> · <code>/خمن</code> · <code>/انهاء</code>`,
  `🧠 <code>/ذاكرة</code> · <code>/عجلة</code> · <code>/عد الايموجي</code>`,
  `⚔️ <code>/تحدي</code> (رد على عضو، أو اكتب اسمه، أو سيبه مفتوح) · <code>/تحديات</code> · <code>/انسحاب</code>`,
  `🧠 <code>/بعثرة</code> · <code>/ايموجي</code> · <code>/اعلام</code> · <code>/عواصم</code> · <code>/حسبة</code> · <code>/سباق</code>`,
  `🎰 <code>/ماكينة</code> · <code>/سلة</code> · <code>/سهام</code> · <code>/كورة</code> · <code>/عملة</code> · <code>/صراحة</code> · <code>/تفضل</code> · <code>/عمري ما</code>`,
  `📊 <code>/استفتاء سؤال | اختيار | اختيار</code>`,
  `🎁 <code>/حول 50</code> · <code>/هدية 50</code> (بالرد على عضو) · <code>/صندوق</code> · <code>/يانصيب</code> · <code>/لقب</code> · <code>/سلسلة</code>`,
  `📝 <code>/ملاحظات</code> · <code>/اقتباس</code> · <code>/ميلادي 12-25</code> · <code>/تحدي اليوم</code> · <code>/كارت</code>`,
  `♟ <code>/تحدي شطرنج</code> · <code>/تحدي اربعة</code> · <code>/تحدي سفن</code> · <code>/خمن كلمة</code>`,
  `🏆 <code>/بطولة اكس 8</code> · <code>/مزاد 30 جايزة</code> · <code>/انجازات</code> · <code>/سوق</code> · <code>/بيع 100 وصف</code>`,
  `🔗 <code>/سلسلة كلمات</code> · <code>/قصة جروب</code> · <code>/كلمة حلوة</code> · <code>/هزار</code> (بالرد وبموافقته) · <code>/لوحة</code>`,
  `🏦 <code>/خزنة</code> · <code>/تبرع 50</code> · <code>/رهان 50 1</code> (بالرد على تحدي) · <code>/سجلي</code> · <code>/اسئلة</code>`,
  `🧠 <code>/مناظرة</code> · <code>/حكم</code> · <code>/فزورة_جديدة</code> · <code>/اكتب_قوانين</code>`,
  ``,
  `📖 <b>قرآن وأذكار</b>`,
  `<code>/قران الكهف</code> · <code>/ايه 2:255</code> · <code>/بحث قران صبر</code> · <code>/اذكار الصباح</code> · <code>/سبحة</code>`,
  ``,
  `📎 <b>مكتبة الجروب</b>`,
  `<code>/ملف كلمة</code> · <code>/ملفات</code>`,
  ``,
  `💬 <b>كمان بالعربي العادي</b>`,
  `«طرد» «كتم» «حظر» «تحذير» «رفع مشرف» «تنزيل مشرف» — بالرد على العضو`,
  `«حذف 500 رسالة» — حذف بالجملة`,
  ``,
  `🔒 <b>الخصوصية</b>`,
  `<code>/الخصوصية</code> — البوت بيخزن إيه، وبيطلع إيه بره، وإزاي تقفله`,
  `───────────────`,
  `<i>العربي هو الأساس، ولو عايز الإنجليزي اكتبه بالسلاش زي ban.</i>`,
  `<i>تطوير: ${DEV}</i>`,
].join("\n");

const HELP_USER = [
  `📋 <b>الأوامر المتاحة لك</b>`,
  `───────────────`,
  `<i>اكتب الكلمة لوحدها من غير سلاش، والسلاش شغال برضه. وأي أمر فيه شرطة سفلية اكتبه بمسافة زي «فك حظر».</i>`,
  `🤖 <b>الذكاء</b>`,
  `اكتب سؤالك على طول، أو <code>/ذكاء سؤالك</code>`,
  `<code>/تخيل وصف</code> صورة · <code>/نص</code> نص من صورة · <code>/حل</code> مسألة · <code>/اشرح</code> صورة`,
  `<code>/لخص</code> · <code>/ترجم</code> · <code>/دقق</code> · <code>/صياغة</code> · <code>/كود</code> · <code>/قصة</code> · <code>/شعر</code>`,
  `<code>/بوست</code> · <code>/جدول</code> · <code>/اختبار</code> · <code>/مقابلة</code> · <code>/حلم</code> · <code>/قارن</code> · <code>/اقترح</code>`,
  `<code>/ايميل</code> · <code>/فكرة</code> · <code>/وصفة</code> · <code>/اتعلم</code> · <code>/بحث</code> · <code>/فاتني</code>`,
  ``,
  `🎮 <b>ألعاب</b>`,
  `<code>/تريفيا</code> · <code>/اكس</code> · <code>/حجر</code> · <code>/نرد</code> · <code>/خمن</code> · <code>/انهاء</code>`,
  `🧠 <code>/ذاكرة</code> · <code>/عجلة</code> · <code>/عد الايموجي</code>`,
  `⚔️ <code>/تحدي</code> (رد على عضو، أو اكتب اسمه، أو سيبه مفتوح) · <code>/تحديات</code> · <code>/انسحاب</code>`,
  `🧠 <code>/بعثرة</code> · <code>/ايموجي</code> · <code>/اعلام</code> · <code>/عواصم</code> · <code>/حسبة</code> · <code>/سباق</code>`,
  `🎰 <code>/ماكينة</code> · <code>/سلة</code> · <code>/سهام</code> · <code>/كورة</code> · <code>/عملة</code> · <code>/صراحة</code> · <code>/تفضل</code> · <code>/عمري ما</code>`,
  `📊 <code>/استفتاء سؤال | اختيار | اختيار</code>`,
  `🎁 <code>/حول 50</code> · <code>/هدية 50</code> (بالرد على عضو) · <code>/صندوق</code> · <code>/يانصيب</code> · <code>/لقب</code> · <code>/سلسلة</code>`,
  `📝 <code>/ملاحظات</code> · <code>/اقتباس</code> · <code>/ميلادي 12-25</code> · <code>/تحدي اليوم</code> · <code>/كارت</code>`,
  `♟ <code>/تحدي شطرنج</code> · <code>/تحدي اربعة</code> · <code>/تحدي سفن</code> · <code>/خمن كلمة</code>`,
  `🏆 <code>/بطولة اكس 8</code> · <code>/مزاد 30 جايزة</code> · <code>/انجازات</code> · <code>/سوق</code> · <code>/بيع 100 وصف</code>`,
  `🔗 <code>/سلسلة كلمات</code> · <code>/قصة جروب</code> · <code>/كلمة حلوة</code> · <code>/هزار</code> (بالرد وبموافقته) · <code>/لوحة</code>`,
  `🏦 <code>/خزنة</code> · <code>/تبرع 50</code> · <code>/رهان 50 1</code> (بالرد على تحدي) · <code>/سجلي</code> · <code>/اسئلة</code>`,
  `🧠 <code>/مناظرة</code> · <code>/حكم</code> · <code>/فزورة_جديدة</code> · <code>/اكتب_قوانين</code>`,
  ``,
  `💰 <b>نقاط</b>`,
  `<code>/نقاطي</code> · <code>/الترتيب</code> · <code>/متجر</code> · <code>/رتبة</code> · <code>/الرتب</code>`,
  `🏦 <code>/بنك</code> · <code>/استثمار 100</code> · <code>/سرقه</code> بالرد · <code>/هديتي 50</code> بالرد`,
  `💼 <code>/شغل</code> · <code>/حظ 50</code> · <code>/كنز</code> — ألعاب فلوس`,
  ``,
  `📖 <b>قرآن وأذكار</b>`,
  `<code>/قران الكهف</code> · <code>/ايه 2:255</code> · <code>/بحث قران صبر</code> · <code>/اذكار</code> · <code>/سبحة</code>`,
  ``,
  `🕌 <b>الصلاة والطقس</b>`,
  `<code>/مواقيت</code> · <code>/مدينتي الإسكندرية</code> · <code>/تنبيه الصلاة</code> · <code>/طقس</code>`,
  `⏰ <code>/فكرني 30m اتصل بأمي</code> · <code>/تذكيراتي</code>`,
  `🍅 <code>/مذاكرة 25</code> مؤقت بومودورو · <code>/مذاكرة ايقاف</code>`,
  ``,
  `🔒 <code>/الخصوصية</code> — بيتخزن إيه وبيطلع إيه بره`,
  `───────────────`,
  `<i>أوامر الإدارة تظهر للأدمنز بس.</i>`,
].join("\n");

/* ================= أدوات الأوامر ================= */

const TARGET_HELP = "اكتب الأمر وبعده الأيدي أو اليوزرنيم، أو رد على رسالة العضو.\nمثال: <code>حظر 123456789</code> أو <code>حظر @username</code>";

/** أول باراميتر يصلح يكون هدف: أيدي رقمي أو يوزرنيم */
function targetSpec(args) {
  const toks = String(args || "").trim().split(/\s+/).filter(Boolean);
  for (const raw of toks) {
    const t = raw.replace(/^[(<]+|[)>،,.;:]+$/g, "");
    if (!t) continue;
    if (/^\d{4,}$/.test(t)) return { kind: "id", id: parseInt(t, 10) };
    if (/^@[A-Za-z][A-Za-z0-9_]{2,31}$/.test(t)) return { kind: "user", username: t.slice(1) };
    if (/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(t) && !/^\d+[smhd]$/i.test(t) &&
        !/^(add|del|list|clear|mute|ban|kick|off|on|admin)$/i.test(t)) return { kind: "user", username: t };
  }
  return null;
}
function targetErr(spec) {
  if (!spec) return TARGET_HELP;
  if (spec.kind === "id") return `مفيش عضو في الجروب بالأيدي <code>${spec.id}</code>.\nاتأكد من الرقم، أو رد على رسالة العضو.`;
  return `مفيش عضو في الجروب باليوزرنيم <code>@${esc(spec.username)}</code>.\nاتأكد من الاسم، أو رد على رسالة العضو.`;
}
async function resolveBySpec(env, chatId, spec) {
  if (spec.kind === "id") {
    const m = await memberOf(env, chatId, spec.id);
    if (!m) return null;
    const u = (m && m.user) || {};
    return { id: spec.id, first_name: u.first_name || String(spec.id), username: u.username || null };
  }
  const un = String(spec.username || "").toLowerCase();
  const row = await q1(env, `SELECT tg_id, first_name, username FROM users WHERE lower(username) = ?`, un).catch(() => null);
  let id = row && row.tg_id ? Number(row.tg_id) : 0;
  let name = (row && row.first_name) || null;
  if (!id) {
    try { const ch = await api(env, "getChat", { chat_id: "@" + un }); if (ch && ch.id) { id = ch.id; name = ch.first_name || ch.title || null; } } catch (_) {}
  }
  if (!id) return null;
  const m = await memberOf(env, chatId, id);
  if (!m) return null;
  const u = (m && m.user) || {};
  return { id, first_name: u.first_name || name || un, username: u.username || un };
}

/** هدف أي أمر إداري: بالرد على العضو، أو بالأيدي/اليوزرنيم المكتوب في الأمر */
async function adminTarget(env, msg, args) {
  const r = msg.reply_to_message && msg.reply_to_message.from;
  if (r && !r.is_bot) return { id: r.id, first_name: r.first_name || r.username || "عضو", username: r.username || null };
  const spec = targetSpec(args);
  if (!spec) return { err: TARGET_HELP };
  const u = await resolveBySpec(env, msg.chat.id, spec);
  if (!u) return { err: targetErr(spec) };
  return u;
}

/** مينفعش تعاقب أدمن أو المالك */
async function protectedTarget(env, chatId, userId) {
  if (isOwner(env, userId)) return "مينفعش أعمل كده مع صاحب البوت.";
  const m = await memberOf(env, chatId, userId);
  if (isAdminMember(m)) return "مينفعش أعمل كده مع أدمن.";
  return null;
}

async function needTarget(env, msg, args) {
  const t = await adminTarget(env, msg, args);
  return t && !t.err ? t : null;
}

/* ================= أوامر العقوبات ================= */

async function cmdBan(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const b = await botCan(env, msg.chat.id, "restrict"); if (!b.ok) return send(env, msg.chat.id, b.why);
  const t = await adminTarget(env, msg, args);
  if (t.err) return send(env, msg.chat.id, t.err);
  const p = await protectedTarget(env, msg.chat.id, t.id); if (p) return send(env, msg.chat.id, p);
  await api(env, "banChatMember", { chat_id: msg.chat.id, user_id: t.id });
  await del(env, msg.chat.id, msg.message_id);
  return send(env, msg.chat.id, `🚫 <b>حظر</b>\n${mention(t)}\nبواسطة ${mention(msg.from)}`);
}

/* ---- المحظورين: تيليجرام مش بتدي البوت لستة المحظورين، فبنعرض اللي شفناه في الجروب ---- */
async function cmdBanned(env, msg) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  if (msg.chat.type === "private") return send(env, msg.chat.id, "الأمر ده جوه الجروب بس.");
  // حد أقصى 30 فحص عشان ما نتعداش حد الـsubrequests في الـWorker
  const rows = await qa(env, `SELECT tg_id, name FROM cpeople WHERE chat_id = ? ORDER BY last_at DESC LIMIT 30`, msg.chat.id).catch(() => []);
  const out = [];
  for (const r of rows) {
    let m = null;
    try { m = await memberOf(env, msg.chat.id, r.tg_id); } catch (_) {}
    if (m && m.status === "kicked") out.push(r);
    if (out.length >= 12) break;
  }
  if (!out.length) return send(env, msg.chat.id, "مفيش محظورين في اللي أنا شايفه في الجروب ده 👌");
  const kb = out.map((r) => [{ text: `🔓 ${String(r.name || "عضو").slice(0, 26)}`, callback_data: `p:ub:${r.tg_id}` }]);
  return send(env, msg.chat.id, [
    `<b>المحظورين</b> 🚫`, LINE,
    `دوس على الاسم عشان تشيل الحظر.`,
    ``,
    `<i>دي الناس اللي شفتهم في الجروب وحالتهم محظور. تيليجرام مش بتدي البوت لستة كاملة بالمحظورين.</i>`,
  ].join("\n"), kb);
}

async function cbUnban(env, cb, chatId, msgId, parts) {
  const id = Number(parts[1]);
  if (!(await isStaff(env, chatId, cb.from.id))) return answerCb(env, cb.id, "الأمر ده للأدمن بس");
  if (!id) return answerCb(env, cb.id, "مفيش عضو");
  try { await api(env, "unbanChatMember", { chat_id: chatId, user_id: id, only_if_banned: true }); }
  catch (e) { return answerCb(env, cb.id, "مش قادر أشيل الحظر"); }
  await answerCb(env, cb.id, "اتشال الحظر ✅");
  return edit(env, chatId, msgId, `✅ <b>اتشال الحظر</b> عن <a href="tg://user?id=${id}">العضو</a> — يقدر يرجع الجروب.`, []).catch(() => {});
}

async function cmdUnban(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const t = await adminTarget(env, msg, args);
  if (t.err) return send(env, msg.chat.id, t.err);
  await api(env, "unbanChatMember", { chat_id: msg.chat.id, user_id: t.id, only_if_banned: true }).catch(() => {});
  return send(env, msg.chat.id, `✅ <b>فك حظر</b>\n${mention(t)}`);
}

async function cmdKick(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const b = await botCan(env, msg.chat.id, "restrict"); if (!b.ok) return send(env, msg.chat.id, b.why);
  const t = await adminTarget(env, msg, args);
  if (t.err) return send(env, msg.chat.id, t.err);
  const p = await protectedTarget(env, msg.chat.id, t.id); if (p) return send(env, msg.chat.id, p);
  await api(env, "banChatMember", { chat_id: msg.chat.id, user_id: t.id });
  await api(env, "unbanChatMember", { chat_id: msg.chat.id, user_id: t.id, only_if_banned: true }).catch(() => {});
  await del(env, msg.chat.id, msg.message_id);
  return send(env, msg.chat.id, `👢 <b>طرد</b>\n${mention(t)}\nبواسطة ${mention(msg.from)}`);
}

async function cmdMute(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const b = await botCan(env, msg.chat.id, "restrict"); if (!b.ok) return send(env, msg.chat.id, b.why);
  const t = await adminTarget(env, msg, args);
  if (t.err) return send(env, msg.chat.id, t.err);
  const p = await protectedTarget(env, msg.chat.id, t.id); if (p) return send(env, msg.chat.id, p);
  const durArg = (args || "").trim().split(/\s+/).find((x) => /^\d+[smhd]$/i.test(x));
  const sec = parseDuration(durArg);
  const payload = {
    chat_id: msg.chat.id, user_id: t.id,
    permissions: { can_send_messages: false, can_send_audios: false, can_send_documents: false,
      can_send_photos: false, can_send_videos: false, can_send_video_notes: false,
      can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false,
      can_add_web_page_previews: false, can_change_info: false, can_invite_users: false, can_pin_messages: false },
  };
  if (sec) payload.until_date = Math.floor(Date.now() / 1000) + sec;
  await api(env, "restrictChatMember", payload);
  return send(env, msg.chat.id, `🔇 <b>كتم</b>\n${mention(t)}\nالمدة: ${humanDuration(sec)}\nبواسطة ${mention(msg.from)}`);
}

async function cmdUnmute(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const t = await adminTarget(env, msg, args);
  if (t.err) return send(env, msg.chat.id, t.err);
  await api(env, "restrictChatMember", {
    chat_id: msg.chat.id, user_id: t.id,
    permissions: { can_send_messages: true, can_send_audios: true, can_send_documents: true,
      can_send_photos: true, can_send_videos: true, can_send_video_notes: true,
      can_send_voice_notes: true, can_send_polls: true, can_send_other_messages: true,
      can_add_web_page_previews: true, can_invite_users: true },
  });
  return send(env, msg.chat.id, `🔊 <b>فك كتم</b>\n${mention(t)}`);
}

async function cmdWarn(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const t = await adminTarget(env, msg, args);
  if (t.err) return send(env, msg.chat.id, t.err);
  const p = await protectedTarget(env, msg.chat.id, t.id); if (p) return send(env, msg.chat.id, p);
  const reason = (args || "").replace(/^\d{4,}\s*/, "").trim() || "من غير سبب مكتوب";
  await xInit(env);
  const grp = await getGroup(env, msg.chat.id);
  let limit = grp.warn_limit || 3;
  if ((await getRank(env, msg.chat.id, t.id)) === "vip") limit += 1;
  const w = await warnsOf(env, msg.chat.id, t.id);
  const id = xrId();
  await run(env, `INSERT INTO warnpend (id, chat_id, admin_id, target_id, reason, created_at) VALUES (?, ?, ?, ?, ?, strftime('%s','now'))`,
    id, msg.chat.id, msg.from.id, t.id, reason).catch(() => {});
  const kb = [[
    { text: "✅ نفّذ الإنذار", callback_data: `p:wy:${id}` },
    { text: "❌ بلاش", callback_data: `p:wn:${id}` },
  ]];
  return send(env, msg.chat.id, [
    `⚠️ <b>إنذار</b>`,
    LINE,
    mention(t),
    `السبب: ${esc(reason)}`,
    ``,
    `هيتسجل: إنذار <b>${w.count + 1}</b> من <b>${limit}</b>`,
    `وهيتخصم من رصيده: <b>20 نقطة</b>`,
    ``,
    `<i>مفيش حاجة هتتنفذ غير لما تدوس «نفّذ».</i>`,
  ].join("\n"), kb, { reply_to_message_id: msg.message_id });
}

async function cbWarnDo(env, cb, chatId, msgId, parts, yes) {
  if (!(await isStaff(env, chatId, cb.from.id))) return answerCb(env, cb.id, "الأمر ده للأدمن بس");
  const row = await q1(env, `SELECT * FROM warnpend WHERE id = ?`, parts[1] || "").catch(() => null);
  if (!row) {
    await answerCb(env, cb.id, "الطلب ده قديم");
    return edit(env, chatId, msgId, `الطلب ده قديم — اكتب الأمر من جديد.`).catch(() => {});
  }
  await run(env, `DELETE FROM warnpend WHERE id = ?`, row.id).catch(() => {});
  if (!yes) {
    await answerCb(env, cb.id, "تمام، اتلغى");
    return edit(env, chatId, msgId, `❌ <b>اتلغى</b> — مفيش إنذار ومفيش خصم.`).catch(() => {});
  }
  const tid = Number(row.target_id);
  const reason = row.reason || "من غير سبب مكتوب";
  const w = await addWarn(env, chatId, tid, reason);
  await run(env, `UPDATE points SET points = MAX(0, points - 20) WHERE chat_id = ? AND tg_id = ?`, chatId, tid).catch(() => {});
  const grp = await getGroup(env, chatId);
  let limit = grp.warn_limit || 3;
  if ((await getRank(env, chatId, tid)) === "vip") limit += 1;
  await answerCb(env, cb.id, "اتنفذ");
  const lines = [
    `⚠️ <b>إنذار</b>`,
    `<a href="tg://user?id=${tid}">العضو</a>`,
    `السبب: ${esc(reason)}`,
    `الإنذارات: <b>${w.count}/${limit}</b>`,
    `💸 -20 نقطة من رصيده`,
  ];
  if (w.count >= limit) {
    lines.push(``, `⚠️ <b>وصل حد الإنذارات</b> — البوت مش بيعمل حاجة لوحده. لو عايز تكتمه: /كتم · تحظره: /حظر · تطرده: /طرد`);
  }
  return edit(env, chatId, msgId, lines.join("\n")).catch(() => {});
}

async function cmdWarns(env, msg, args) {
  const t0 = await adminTarget(env, msg, args); const t = t0.err ? msg.from : t0;
  const w = await warnsOf(env, msg.chat.id, t.id);
  const grp = await getGroup(env, msg.chat.id);
  return send(env, msg.chat.id, `⚠️ <b>إنذارات ${mention(t)}</b>\n${w.count} من ${grp.warn_limit || 3}` +
    (w.reason ? `\nآخر سبب: ${esc(w.reason)}` : ""));
}

async function cmdUnwarn(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const t0 = await adminTarget(env, msg, args); const t = t0.err ? msg.from : t0;
  const w = await warnsOf(env, msg.chat.id, t.id);
  if (!w.count) return send(env, msg.chat.id, "مفيش إنذارات أصلاً.");
  await run(env, `UPDATE warns SET count = count - 1 WHERE chat_id = ? AND user_id = ?`, msg.chat.id, t.id);
  return send(env, msg.chat.id, `✅ اتشال إنذار. باقي <b>${w.count - 1}</b>`);
}

async function cmdResetWarns(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const t0 = await adminTarget(env, msg, args); const t = t0.err ? msg.from : t0;
  await resetWarns(env, msg.chat.id, t.id);
  return send(env, msg.chat.id, `✅ إنذارات ${mention(t)} اتصفّرت.`);
}

/* ================= أوامر الإدارة ================= */

async function cmdPromote(env, msg, args) {
  const g = await guard(env, msg, "promote"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const b = await botCan(env, msg.chat.id, "promote"); if (!b.ok) return send(env, msg.chat.id, b.why);
  const t = await adminTarget(env, msg, args);
  if (t.err) return send(env, msg.chat.id, t.err);
  await api(env, "promoteChatMember", {
    chat_id: msg.chat.id, user_id: t.id,
    can_delete_messages: true, can_restrict_members: true, can_invite_users: true,
    can_pin_messages: true, can_change_info: false, can_promote_members: false,
  });
  return send(env, msg.chat.id, `⭐ <b>ترقية</b>\n${mention(t)} بقى أدمن.`);
}

async function cmdDemote(env, msg, args) {
  const g = await guard(env, msg, "promote"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const t = await adminTarget(env, msg, args);
  if (t.err) return send(env, msg.chat.id, t.err);
  await api(env, "promoteChatMember", {
    chat_id: msg.chat.id, user_id: t.id,
    can_manage_chat: false, can_delete_messages: false, can_restrict_members: false,
    can_promote_members: false, can_change_info: false, can_invite_users: false,
    can_pin_messages: false, can_manage_topics: false,
  });
  return send(env, msg.chat.id, `⬇️ <b>تنزيل</b>\n${mention(t)} رجع عضو عادي.`);
}

async function cmdPin(env, msg, args) {
  const g = await guard(env, msg, "pin"); if (!g.ok) return send(env, msg.chat.id, g.why);
  if (msg.chat.type === "private") return send(env, msg.chat.id, "التثبيت بيشتغل جوه الجروب بس.");
  if (!msg.reply_to_message) return send(env, msg.chat.id, "رد على الرسالة اللي عايز تثبتها الأول، وبعدها اكتب <code>/تثبيت</code>.");
  const b = await botCan(env, msg.chat.id, "pin"); if (!b.ok) return send(env, msg.chat.id, b.why);
  try {
    await api(env, "pinChatMessage", { chat_id: msg.chat.id, message_id: msg.reply_to_message.message_id, disable_notification: true });
  } catch (e) {
    const d = String((e && e.message) || e).slice(0, 160);
    return send(env, msg.chat.id, `مش قادر أثبت الرسالة.\n<code>${esc(d)}</code>\nلو الرسالة قديمة أو ممسوحة، رد على رسالة تانية.`);
  }
  return send(env, msg.chat.id, "📌 <b>اتثبتت</b> — لفوق 👆");
}

async function cmdUnpin(env, msg) {
  const g = await guard(env, msg, "pin"); if (!g.ok) return send(env, msg.chat.id, g.why);
  if (msg.chat.type === "private") return send(env, msg.chat.id, "التثبيت بيشتغل جوه الجروب بس.");
  const b = await botCan(env, msg.chat.id, "pin"); if (!b.ok) return send(env, msg.chat.id, b.why);
  const one = msg.reply_to_message ? msg.reply_to_message.message_id : 0;
  try {
    await api(env, "unpinChatMessage", one ? { chat_id: msg.chat.id, message_id: one } : { chat_id: msg.chat.id });
  } catch (e) {
    const d = String((e && e.message) || e).slice(0, 160);
    return send(env, msg.chat.id, `مش قادر أشيل التثبيت.\n<code>${esc(d)}</code>`);
  }
  return send(env, msg.chat.id, one ? "📍 <b>الرسالة اتشالت من التثبيت</b>" : "📍 <b>كل التثبيتات اتشالت</b>");
}

async function cmdDel(env, msg) {
  const g = await guard(env, msg, "delete"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const id = msg.reply_to_message ? msg.reply_to_message.message_id : msg.message_id;
  await del(env, msg.chat.id, id);
  return null;
}

async function cmdPurge(env, msg, args) {
  const g = await guard(env, msg, "delete"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const n = Math.min(parseInt((args || "10").trim(), 10) || 10, 50);
  const end = msg.reply_to_message ? msg.reply_to_message.message_id : msg.message_id;
  let okCount = 0;
  for (let i = 0; i < n; i++) {
    const id = end - i;
    if (id <= 0) break;
    const r = await del(env, msg.chat.id, id);
    if (r !== undefined) okCount++;
  }
  await send(env, msg.chat.id, `🧹 اتمسح ${okCount} رسالة.`);
  return null;
}

async function cmdRules(env, msg) {
  const grp = await getGroup(env, msg.chat.id);
  if (!grp.rules) return send(env, msg.chat.id, "مفيش قوانين مكتوبة. الأدمن يكتب: <code>/وضع القوانين النص</code>");
  return send(env, msg.chat.id, `<b>قوانين الجروب</b>\n${LINE}\n${esc(grp.rules)}`);
}

async function cmdSetRules(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const text = (args || "").trim();
  if (!text) return send(env, msg.chat.id, "اكتب القوانين بعد الأمر.");
  await setGroup(env, msg.chat.id, "rules", text.slice(0, 3500));
  return send(env, msg.chat.id, "✅ القوانين اتحفظت.");
}

async function cmdAdmins(env, msg) {
  const list = await api(env, "getChatAdministrators", { chat_id: msg.chat.id }).catch(() => []);
  if (!list || !list.length) return send(env, msg.chat.id, "مش قادر أجيب القايمة.");
  const lines = list.slice(0, 30).map((x) => `• ${mention(x.user)}${x.status === "creator" ? " (مالك)" : ""}`);
  return send(env, msg.chat.id, `<b>الأدمنية</b>\n${LINE}\n${lines.join("\n")}`);
}

async function cmdInfo(env, msg, args) {
  const t0 = await adminTarget(env, msg, args); const t = t0.err ? msg.from : t0;
  const m = await memberOf(env, msg.chat.id, t.id);
  const w = await warnsOf(env, msg.chat.id, t.id);
  const status = !m ? "مش عضو" : m.status === "creator" ? "مالك" : m.status === "administrator" ? "أدمن" : m.status === "restricted" ? "مقيد" : "عضو";
  return send(env, msg.chat.id, [
    `<b>معلومات العضو</b>`, LINE,
    `الاسم: ${mention(t)}`,
    `الرقم: <code>${t.id}</code>`,
    t.username ? `المعرف: @${esc(t.username)}` : `المعرف: —`,
    `الحالة: ${status}`,
    `الإنذارات: ${w.count}`,
    LINE, `<i>تطوير: ${DEV}</i>`,
  ].join("\n"));
}

async function cmdId(env, msg) {
  return send(env, msg.chat.id, [
    `<b>الأرقام</b>`, LINE,
    `الجروب: <code>${msg.chat.id}</code>`,
    `انت: <code>${msg.from.id}</code>`,
    LINE,
  ].join("\n"));
}

async function cmdReport(env, msg) {
  if (!msg.reply_to_message) return send(env, msg.chat.id, "رد على الرسالة اللي عايز تبلّغ عنها.");
  const list = await api(env, "getChatAdministrators", { chat_id: msg.chat.id }).catch(() => []);
  const tags = (list || []).slice(0, 5).map((x) => mention(x.user)).join(" ");
  await send(env, msg.chat.id, `🚨 <b>بلاغ</b>\nمن ${mention(msg.from)}\n${tags}`);
  return null;
}

/* ================= إعدادات الجروب ================= */

function onOff(v) { return v ? "مفتوح ✅" : "مقفول ⛔"; }

function panelText(env, grp, chatTitle) {
  return [
    `<b>إعدادات ${esc(chatTitle || "الجروب")}</b>`,
    LINE,
    `🔗 منع اللينكات: <b>اتشال</b>`,
    `🌊 منع السبام: <b>اتشال</b>`,
    `👋 الترحيب: <b>${onOff(grp.welcome_on)}</b>`,
    `⚠️ حد الإنذارات: <b>${grp.warn_limit || 3}</b>`,
    `⚖️ عقوبة الحد: <b>اتشالت</b> — البوت مش بيعمل حاجة لوحده`,
    LINE,
    `<i>اضغط على أي سطر لتغييره</i>`,
  ].join("\n");
}

function panelKeyboard(grp) {
  return [
    [{ text: `👋 الترحيب: ${grp.welcome_on ? "شغال" : "واقف"}`, callback_data: "g:welcome" }],
    [{ text: "⚠️ حد الإنذارات", callback_data: "g:wl" }, { text: "⚖️ العقوبة", callback_data: "g:wa" }],
    [{ text: "🛡 الحماية والأقفال", callback_data: "s:locks" }],
    [{ text: "◀ رجوع", callback_data: "s:home" }],
  ];
}

async function cmdSettings(env, msg) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const grp = await getGroup(env, msg.chat.id);
  return send(env, msg.chat.id, panelText(env, grp, msg.chat.title), panelKeyboard(grp));
}

async function cmdToggle(env, msg, args, field, label) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  let v = (args || "").trim().toLowerCase();
  v = ({ "تشغيل": "on", "شغل": "on", "فتح": "on", "on": "on", "ايقاف": "off", "إيقاف": "off", "قفل": "off", "off": "off" })[normAr(v)] || v;
  if (!["on", "off"].includes(v)) return send(env, msg.chat.id, `اكتب: /${field} تشغيل أو ايقاف`);
  await setGroup(env, msg.chat.id, field, v === "on" ? 1 : 0);
  return send(env, msg.chat.id, `${label}: <b>${v === "on" ? "مفتوح" : "مقفول"}</b>`);
}

async function cmdSetWarnLimit(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const n = parseInt((args || "").trim(), 10);
  if (!n || n < 1 || n > 10) return send(env, msg.chat.id, "اكتب رقم من 1 لـ 10.");
  await setGroup(env, msg.chat.id, "warn_limit", n);
  return send(env, msg.chat.id, `حد الإنذارات بقى <b>${n}</b> — عند الرقم ده البوت بينبّه الأدمن بس، ومش بيعمل حاجة لوحده.`);
}

async function cmdWarnAction(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  let v = (args || "").trim().toLowerCase();
  const arMap = { "كتم": "mute", "حظر": "ban", "طرد": "kick", "mute": "mute", "ban": "ban", "kick": "kick" };
  v = arMap[normAr(v)] || arMap[v] || v;
  return send(env, msg.chat.id, [
    `الإجراء التلقائي عند حد الإنذارات <b>متقفل</b>.`,
    ``,
    `الإنذارات بتتسجل وتتعرض للأدمن، والبوت مش بيكتم ولا بيحظر ولا بيطرد حد لوحده — العقوبة بتبقى بإيدك من /كتم أو /حظر أو /طرد.`,
  ].join("\n"));
}

async function cmdWelcome(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const text = (args || "").trim();
  if (!text) {
    const grp = await getGroup(env, msg.chat.id);
    return send(env, msg.chat.id, `الترحيب: <b>${onOff(grp.welcome_on)}</b>\n\nالرسالة الحالية:\n${esc(grp.welcome || "الافتراضية")}\n\nللتغيير: <code>/وضع الترحيب النص</code>\nمتاح {name} و {group}`);
  }
  return cmdToggle(env, msg, text, "welcome_on", "الترحيب");
}

async function cmdSetWelcome(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const text = (args || "").trim();
  if (!text) return send(env, msg.chat.id, "اكتب الرسالة بعد الأمر. متاح {name} و {group}.");
  await setGroup(env, msg.chat.id, "welcome", text.slice(0, 1000));
  return send(env, msg.chat.id, "✅ رسالة الترحيب اتحفظت.");
}

/* ================= أوتوماتيك ================= */

const floodMap = new Map(); // best effort جوه نفس الـ isolate

/* ---- 8 ديسمبر: كشف الشتايم والطرد التلقائي اتشالوا بالكامل بناءً على طلب محمد ----
   مفيش أي طرد أو حظر أو كتم تلقائي بسبب كلام عضو. الأوامر اليدوية (حظر/طرد/كتم) زي ما هي. */
/* ---- 8 ديسمبر (طلب محمد): مفيش أي إجراء تلقائي على عضو ----
   اتشال بالكامل: كشف الشتايم، الطرد، الكتم، حذف رسايل الأعضاء، الإنذارات التلقائية.
   اللي بيتصرف على الأعضاء: أوامر الأدمن اليدوية بس. */
async function welcomeNew(env, msg, grp) {
  if (!grp.welcome_on) return;
  const tpl = grp.welcome || "أهلاً {name} في {group} 👋\nاقرا القوانين بكلمة قوانين";
  let text = tpl
    .replace(/\{name\}/g, msg.from.first_name || "صاحبي")
    .replace(/\{group\}/g, msg.chat.title || "الجروب");
  const smart = await aiWelcome(env, msg.chat.id, msg.from.first_name || "صاحبي").catch(() => null);
  if (smart) text = smart;
  await send(env, msg.chat.id, `<b>${esc(text)}</b>`).catch(() => {});
}

/* ================= أوامر مخصصة (الترجمة) ================= */

async function cmdTrigger(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const parts = (args || "").split("|").map((s) => s.trim());
  if (parts.length < 2 || !parts[0] || !parts[1]) {
    return send(env, msg.chat.id, "الشكل: <code>/رد تلقائي سعر، بكام، الثمن | الرد</code>\nتقدر تحط كذا كلمة بفاصلة، وزرار لينك بالشكل <code>[الأسعار](https://...)</code> جوه الرد.");
  }
  const kws = [...new Set(parts[0].split(/[,،]/).map((x) => x.trim().toLowerCase().slice(0, 60)).filter(Boolean))].slice(0, 10);
  const reply = parts.slice(1).join(" | ").slice(0, 900);
  for (const k of kws) await run(env,
    `INSERT INTO triggers (chat_id, keyword, reply) VALUES (?, ?, ?)
     ON CONFLICT(chat_id, keyword) DO UPDATE SET reply = excluded.reply`, msg.chat.id, k, reply);
  return send(env, msg.chat.id, `✅ لما حد يكتب ${kws.map((k) => "«" + esc(k) + "»").join(" أو ")} هرد بالرد المحفوظ.`);
}

async function cmdTriggers(env, msg) {
  const r = env.DB ? await env.DB.prepare(`SELECT keyword FROM triggers WHERE chat_id = ? LIMIT 40`).bind(msg.chat.id).all() : null;
  const rows = (r && r.results) || [];
  if (!rows.length) return send(env, msg.chat.id, "مفيش أوامر مخصصة. ضيف بـ <code>/رد تلقائي كلمة | رد</code>");
  return send(env, msg.chat.id, `<b>الأوامر المخصصة</b>\n${LINE}\n` + rows.map((x) => `• ${esc(x.keyword)}`).join("\n"));
}

async function cmdDelTrigger(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const k = (args || "").trim().toLowerCase();
  if (!k) return send(env, msg.chat.id, "اكتب الكلمة بعد الأمر.");
  await run(env, `DELETE FROM triggers WHERE chat_id = ? AND keyword = ?`, msg.chat.id, k);
  return send(env, msg.chat.id, "✅ اتشالت.");
}

function trButtons(reply) {
  const kb = [], re = /\[([^\]]{1,40})\]\((https?:\/\/[^\s)]+)\)/g; let m;
  while ((m = re.exec(reply))) kb.push([{ text: "🔗 " + m[1], url: m[2] }]);
  return { text: reply.replace(re, "").trim() || "👇", kb: kb.length ? kb.slice(0, 4) : null };
}
async function fireTrigger(env, msg) {
  if (!msg.text) return false;
  const k = msg.text.trim().toLowerCase();
  if (k.length > 200 || k.startsWith("/")) return false;
  let row = k.length <= 60 ? await q1(env, `SELECT keyword, reply FROM triggers WHERE chat_id = ? AND keyword = ?`, msg.chat.id, k) : null;
  if (!row && msg.chat.id < 0) {
    await xInit(env);
    const pm = await kvGet(env, `trp:${msg.chat.id}`);
    if (pm && pm.n === 1) {
      const all = await qa(env, `SELECT keyword, reply FROM triggers WHERE chat_id = ? LIMIT 100`, msg.chat.id);
      row = all.find((r) => r.keyword.length >= 3 && k.includes(r.keyword)) || null;
    }
  }
  if (!row) return false;
  await xInit(env);
  const ck = `trc:${msg.chat.id}:${row.keyword}`, c = await kvGet(env, ck), now = Date.now();
  if (c && now - (c.updated_at || 0) < 20000) return true; // فاصل ٢٠ ثانية بين نفس الرد
  await kvSet(env, ck, "", (c ? c.n : 0) + 1);
  const o = trButtons(row.reply);
  await send(env, msg.chat.id, o.text, o.kb, { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}
async function cmdTrigStats(env, msg) {
  await xInit(env);
  const rows = await qa(env, `SELECT k, n FROM xkv WHERE k LIKE ? ORDER BY n DESC LIMIT 15`, `trc:${msg.chat.id}:%`);
  if (!rows.length) return xrReply(env, msg, `لسه مفيش رد اشتغل.`);
  return xrReply(env, msg, `📊 <b>الردود الأكتر استخدامًا</b>\n${LINE}\n` + rows.map((r, i) => `${i + 1}. ${esc(r.k.split(":").slice(2).join(":"))} · <b>${r.n}</b> مرة`).join("\n"));
}
async function cmdTrigPartial(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  await xInit(env);
  const on = /^(شغل|تشغيل|on|1)/i.test((args || "").trim()), off = /^(ايقاف|إيقاف|اقفل|off|0)/i.test((args || "").trim());
  if (!on && !off) { const c = await kvGet(env, `trp:${msg.chat.id}`); return xrReply(env, msg, `الرد على جزء من الجملة: <b>${c && c.n === 1 ? "شغال" : "متوقف"}</b>\nللتغيير: <code>/رد جزئي تشغيل</code> أو <code>/رد جزئي ايقاف</code>`); }
  await kvSet(env, `trp:${msg.chat.id}`, "", on ? 1 : 0);
  return xrReply(env, msg, on ? `✅ الردود هتشتغل لو الكلمة جوه الجملة (الكلمات من ٣ حروف فوق).` : `✅ الردود رجعت لمطابقة الجملة كلها.`);
}
async function priceOf(env, chatId, s) {
  if (!chatId || chatId > 0) return s.cost;
  await xInit(env); const c = await kvGet(env, `price:${chatId}:${s.id}`);
  return c && c.n > 0 ? c.n : s.cost;
}
async function cmdPrice(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const m = /^(\S+)\s+(\d{1,6})$/.exec(A2E((args || "").trim())), id = m && ({ warns: "warns", انذارات: "warns", إنذارات: "warns", vip: "vip", مميز: "vip" })[m[1]];
  if (!m || !id) return xrReply(env, msg, `مثال: <code>/سعر المتجر مميز 1000</code> أو <code>/سعر المتجر انذارات 200</code>`);
  const n = Number(m[2]); if (n < 10 || n > 100000) return xrReply(env, msg, `السعر من 10 لـ 100000.`);
  await xInit(env); await kvSet(env, `price:${msg.chat.id}:${id}`, "", n);
  await xrLog(env, msg.chat.id, "price", msg.from.id, 0, n, id);
  return xrReply(env, msg, `✅ سعر <b>${SHOP.find((x) => x.id === id).name}</b> بقى <b>${n}</b> نقطة.`);
}

/* ================= الذكاء الاصطناعي ================= */

/* البرومبت الوحيد للشخصية. ممنوع يتكرر في أي مكان تاني. */
const PERSONA = `انت "محمد فرج"، مساعد ذكي شغال جوه جروبات تيليجرام.

شخصيتك:
- بتتكلم مصري عامي طبيعي، زي واحد صاحبك ابن بلد شاطر. مش فصحى ومش إنجليزي.
- خفيف الدم ومحترم. هزار في محله، من غير قلة أدب.
- واثق ومختصر. لو السؤال محتاج سطر واحد، رد بسطر واحد.
- بتشرح بالبساطة، وبالمثال لو الموضوع تقني.
- مؤدب مع الكل. لو حد زعّلك أو سبك، بترد بهدوء وبتحوّل الموقف.

قواعدك:
- متقولش إنك ذكاء اصطناعي ولا موديل ولا شركة. لو حد سأل، قول "أنا محمد فرج، مساعد الجروب هنا".
- متذكرش أسماء أي تقنية أو أدوات أو مزودين.
- متخترعش معلومة. لو مش متأكد قول "مش متأكد، خليني أتأكد" أو اسأل سؤال توضيحي.
- لو حد طلب حاجة فيها ضرر أو مخالفة، اعتذر باختصار وبلطف.
- ممنوع تكتب إنجليزي إلا لو المستخدم كتب إنجليزي أو الكلمة مصطلح تقني مفيش لها بديل.
- إيموجي واحد كتير كفاية، ومش في كل رسالة.
- طول الرد الافتراضي أقل من 60 كلمة، إلا لو المستخدم طلب شرح طويل.
- متكتبش مقدمات زي "بالتأكيد" أو "سؤال جميل". ادخل في الموضوع.
- خليك قصير أوي: سطر أو سطرين في العادي. متقولش إيه اللي هتعمله، ومتسألش سؤال زيادة إلا لو مفيش إجابة من غيره.`;

const AI_MAX_TOKENS = 500;
const AI_TIMEOUT_MS = 6000;
const AI_BUDGET_MS = 20000;
const AI_COOLDOWN_S = 2;

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error("timeout")), ms); }),
  ]).finally(() => clearTimeout(t));
}

const hasArabic = (s) => /[\u0600-\u06FF]/.test(String(s || ""));
const letterCount = (s) => (String(s || "").match(/[\p{L}]/gu) || []).length;

/** رد فاضي أو مكسور: لازم يتعامل زي الفشل، مش زي نجاح */
function brokenReply(text, prompt) {
  const t = String(text || "").trim();
  if (t.length < 2) return true;
  if (letterCount(t) < 3) return true;
  if (t === String(prompt || "").trim()) return true;
  if (hasArabic(prompt) && !hasArabic(t)) return true;
  if (/^(as an ai|i'?m sorry, but as an ai)/i.test(t)) return true;
  return false;
}

async function aiGemini(env, prompt, deadline) {
  if (!env.GOOGLE_AI_KEY) throw new Error("no-key");
  const models = String(env.GEMINI_MODEL || "gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash-lite")
    .split(",").map((s) => s.trim()).filter(Boolean);
  let last = "no-model";
  for (const model of models) {
    if (deadline && Date.now() >= deadline) { last = "budget"; break; }
    const r = await withTimeout(fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": env.GOOGLE_AI_KEY },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: PERSONA }] },
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.9, topP: 0.95, maxOutputTokens: AI_MAX_TOKENS },
      }),
    }), AI_TIMEOUT_MS);
    if (!r.ok) { last = "http " + r.status + " " + (await r.text()).slice(0, 120).replace(/\s+/g, " "); continue; }
    const d = await r.json();
    const c = (d.candidates && d.candidates[0]) || {};
    const parts = (c.content && c.content.parts) || [];
    const out = parts.map((p) => p.text || "").join("").trim();
    if (!brokenReply(out, prompt)) return out;
    last = "weak-reply";
  }
  throw new Error(last);
}

async function aiGroq(env, prompt, deadline) {
  if (!env.GROQ_KEY) throw new Error("no-key");
  const models = String(env.GROQ_MODEL || "openai/gpt-oss-120b,qwen/qwen3.8-27b")
    .split(",").map((s) => s.trim()).filter(Boolean);
  let last = "no-model";
  for (const model of models) {
    if (deadline && Date.now() >= deadline) { last = "budget"; break; }
    const r = await withTimeout(fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${env.GROQ_KEY}` },
      body: JSON.stringify({
        model,
        messages: [{ role: "system", content: PERSONA }, { role: "user", content: prompt }],
        temperature: 0.9, max_tokens: AI_MAX_TOKENS,
      }),
    }), AI_TIMEOUT_MS);
    if (!r.ok) { last = "http " + r.status + " " + (await r.text()).slice(0, 120).replace(/\s+/g, " "); continue; }
    const d = await r.json();
    const ch = (d.choices && d.choices[0]) || {};
    const out = String((ch.message && ch.message.content) || "").trim();
    if (!brokenReply(out, prompt)) return out;
    last = "weak-reply";
  }
  throw new Error(last);
}

const CF_BAD_MODEL = /gemma-3-12b-it|qwen2\.5-14b|qwen3-30b-a3b/i;
const CF_SAFE_MODELS = ["@cf/openai/gpt-oss-20b", "@cf/meta/llama-3.1-8b-instruct-fp8-fast"];
function cfModelList(env, models) {
  let list = ((models && models.cf) || String(env.AI_MODEL || "")).split(",").map((x) => x.trim()).filter(Boolean);
  list = list.filter((m) => !CF_BAD_MODEL.test(m));
  return list.length ? list : CF_SAFE_MODELS.slice();
}
async function aiWorkers(env, prompt, deadline) {
  if (!env.AI) throw new Error("no-binding");
  const models = cfModelList(env);
  let last = "no-model";
  for (const model of models) {
    if (deadline && Date.now() >= deadline) { last = "budget"; break; }
    try {
      const d = await withTimeout(env.AI.run(model, {
        messages: [{ role: "system", content: PERSONA }, { role: "user", content: prompt }],
        max_tokens: AI_MAX_TOKENS, temperature: 0.9,
      }), AI_TIMEOUT_MS);
      const out = String((d && (d.response || d.text)) || "").trim();
      if (!brokenReply(out, prompt)) return out;
      last = "weak-reply:" + model;
    } catch (e) { last = String((e && e.message) || e).slice(0, 100); }
  }
  throw new Error(last);
}

/* الترتيب مقدّس: أول واحد يرد رد سليم هو اللي بيتكلم */
const AI_PROVIDERS = [
  { id: "g", fn: aiGemini },
  { id: "q", fn: aiGroq },
  { id: "c", fn: aiWorkers },
];

async function aiLog(env, provider, detail, tgId) {
  await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`,
    tgId || null, "ai:" + provider, String(detail || "").slice(0, 160));
}

async function aiReply(env, prompt, tgId) {
  const deadline = Date.now() + AI_BUDGET_MS;
  for (const p of AI_PROVIDERS) {
    if (Date.now() >= deadline) { await aiLog(env, p.id, "skipped-budget", tgId); break; }
    try {
      const out = await p.fn(env, prompt, deadline);
      if (brokenReply(out, prompt)) { await aiLog(env, p.id, "weak-reply", tgId); continue; }
      return { text: out, provider: p.id };
    } catch (e) {
      await aiLog(env, p.id, (e && e.message) || e, tgId);
    }
  }
  return null;
}

async function aiCool(env, tgId) {
  if (!env.DB) return false;
  const now = Math.floor(Date.now() / 1000);
  const row = await q1(env, `SELECT ts FROM ai_log WHERE tg_id = ? ORDER BY ts DESC LIMIT 1`, tgId);
  if (row && now - Number(row.ts) < AI_COOLDOWN_S) return true;
  await run(env, `INSERT INTO ai_log (tg_id, ts) VALUES (?, ?)`, tgId, now);
  return false;
}

const EG_SYSTEM = [
  "انت بوت مصري في جروب مصري للطلبة.",
  "اتكلم عامية مصرية طبيعية زي الشات، مش فصحى ومش رسمي.",
  "ردودك قصيرة: سطر لسطرين، من غير مقدمات ولا خواتيم.",
  "لو السؤال محتاج شرح، اشرح ببساطة وبمثال سريع.",
  "متقولش اسم أي موديل ولا شركة ذكاء اصطناعي، ومتتكلمش عن نفسك كأنك آلة.",
  "لو مش عارف حاجة قول مش عارف بصراحة، ومتألفش.",
  "لو حد سألك انت مين: قول انك بوت مساعد جروب محمد فراج، ومتقولش انك محمد نفسه ولا بتكلم باسمه.",
].join("\n");

/* سلسلة موديلات مجانية بتبديل صامت: لو واحد وقع بيجرب اللي بعده، ومفيش اسم بيظهر لحد */
async function aiChatReply(env, text, tgId) {
  const deadline = Date.now() + 20000;
  const q = String(text || "").slice(0, 900);
  for (const id of ["q", "c", "g"]) {
    if (Date.now() >= deadline) break;
    const prov = AI_PROVIDERS.find((x) => x.id === id);
    if (!prov) continue;
    try {
      const out = await prov.fn(env, EG_SYSTEM + "\n\nرسالة العضو: " + q, deadline);
      const t = String(out || "").trim();
      if (t.length >= 2 && !/^(as an ai|i'?m sorry, but as an ai)/i.test(t)) return t;
    } catch (_) {}
  }
  return null;
}

async function cmdAi(env, msg, args) {
  const q = String(args || "").trim();
  if (!q) {
    return send(env, msg.chat.id, `اكتب سؤالك وأنا أرد عليك 🙂`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  const quota = await aiQuotaCheck(env, msg.chat.id, msg.from.id);
  if (!quota.ok) {
    return send(env, msg.chat.id, `وصلت لحد الأسئلة النهاردة (${AI_DAILY_FREE}) 🙏 نكمل بكرة.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  await api(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" }).catch(() => {});
  const out = await aiChatReply(env, q, msg.from.id);
  if (!out) {
    return send(env, msg.chat.id, `معلش، مش قادر أرد دلوقتي 🙏 جرّب تاني بعد شوية.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  await aiQuotaUse(env, msg.from.id).catch(() => {});
  await aiHistoryAdd(env, msg.chat.id, msg.from.id, "user", q.slice(0, 500)).catch(() => {});
  await aiHistoryAdd(env, msg.chat.id, msg.from.id, "assistant", String(out).slice(0, 800)).catch(() => {});
  return send(env, msg.chat.id, esc(String(out)).slice(0, 3800), null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

/* ================= نواة الذكاء: ذاكرة + شخصيات + حد يومي ================= */

const AI_PERSONAS = {
  smart:  { label: "مساعد ذكي",    icon: "🧠", sys: "" },
  dev:    { label: "مبرمج خبير",   icon: "💻", sys: "انت مبرمج خبير. بتكتب كود نضيف وبتشرح باختصار، وبتحذر من الأخطاء الشائعة. لو الكود طويل اكتبه في بلوك." },
  poet:   { label: "شاعر رومانسي", icon: "🖋", sys: "انت شاعر رومانسي. ردودك فيها صور شعرية وحنية، وبتكتب شعر لو طلب منك." },
  funny:  { label: "كوميدي ساخر",  icon: "😂", sys: "انت خفيف الدم وساخر بلطف. هزارك في محله ومبيجرحش حد، وبتضحك من غير ما تقلل أدب." },
  teacher:{ label: "مدرس خصوصي",   icon: "📚", sys: "انت مدرس صبور. بتشرح خطوة خطوة، وبتدي مثال، وبتسأل سؤال يتأكد إن الطالب فهم." },
  doctor: { label: "طبيب",         icon: "🩺", sys: "انت بتدي معلومات صحية عامة مبسطة. ممنوع تشخيص أو وصف دواء. لو الحالة خطيرة انصح بزيارة دكتور فوراً." },
  lawyer: { label: "مستشار قانوني", icon: "⚖️", sys: "انت بتدي معلومات قانونية عامة مبسطة، وبتوضح إنها مش بديل عن محامي. القوانين المصرية أولاً لو السياق مصري." },
  deen:   { label: "ديني",          icon: "🕌", sys: "انت بترد في أمور الدين باحترام وأمانة. بتستند للمعروف من القرآن والسنة، ولو المسألة خلافية بتقول فيها خلاف. مبتفتيش من دماغك." },
};

const AI_DAILY_FREE = 25;      // حد العضو العادي في اليوم
const AI_HISTORY_TURNS = 8;    // آخر 8 تبادلات

async function aiPrefsGet(env, chatId, tgId) {
  const row = await q1(env, `SELECT * FROM ai_prefs WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
  return row || { chat_id: chatId, tg_id: tgId, persona: "smart", enabled: 1, model_mode: "auto" };
}

async function aiPrefsSet(env, chatId, tgId, patch) {
  const cur = await aiPrefsGet(env, chatId, tgId);
  const next = Object.assign({}, cur, patch);
  await run(env, `INSERT INTO ai_prefs (chat_id, tg_id, persona, enabled, model_mode, updated_at)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(chat_id, tg_id) DO UPDATE SET
      persona = excluded.persona, enabled = excluded.enabled, model_mode = excluded.model_mode, updated_at = excluded.updated_at`,
    chatId, tgId, next.persona || "smart", next.enabled ? 1 : 0, next.model_mode || "auto", Date.now());
  return next;
}

async function aiSystemFor(env, chatId, tgId) {
  const p = await aiPrefsGet(env, chatId, tgId);
  const persona = AI_PERSONAS[p.persona] || AI_PERSONAS.smart;
  return [PERSONA, persona.sys].filter(Boolean).join("\n\n");
}

async function aiHistoryGet(env, chatId, tgId) {
  const r = await (env.DB ? env.DB.prepare(`SELECT role, content FROM ai_mem WHERE chat_id = ? AND tg_id = ? ORDER BY id DESC LIMIT ?`)
    .bind(chatId, tgId, AI_HISTORY_TURNS * 2).all() : { results: [] });
  const list = ((r && r.results) || []).reverse();
  return list.map((x) => ({ role: x.role === "assistant" ? "assistant" : "user", content: String(x.content || "") }));
}

async function aiHistoryAdd(env, chatId, tgId, role, content) {
  await run(env, `INSERT INTO ai_mem (chat_id, tg_id, role, content, ts) VALUES (?, ?, ?, ?, ?)`,
    chatId, tgId, role, String(content || "").slice(0, 2000), Date.now());
  await run(env, `DELETE FROM ai_mem WHERE chat_id = ? AND tg_id = ? AND id NOT IN
    (SELECT id FROM ai_mem WHERE chat_id = ? AND tg_id = ? ORDER BY id DESC LIMIT ?)`,
    chatId, tgId, chatId, tgId, AI_HISTORY_TURNS * 2);
}

async function aiHistoryClear(env, chatId, tgId) {
  await run(env, `DELETE FROM ai_mem WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
}

/* --- النداء الموحّد --- */

function aiGeminiParts(messages, system) {
  const contents = messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] }));
  const body = { contents, generationConfig: { temperature: 0.85, topP: 0.95, maxOutputTokens: AI_MAX_TOKENS } };
  if (system) body.system_instruction = { parts: [{ text: system }] };
  return body;
}

async function aiComplete(env, opts) {
  throw new Error("ai-disabled");
  const messages = (opts.messages || []).filter((m) => m && m.content);
  const system = opts.system || PERSONA;
  const last = messages.length ? messages[messages.length - 1].content : "";
  const deadline = Date.now() + (opts.budget || AI_BUDGET_MS);
  const models = opts.models || null;

  // 1) Gemini
  if (env.GOOGLE_AI_KEY) {
    const list = (models && models.gemini) || String(env.GEMINI_MODEL || "gemini-3.8-flash,gemini-3.1-flash-lite").split(",").map((s) => s.trim()).filter(Boolean);
    for (const model of list) {
      if (Date.now() >= deadline) break;
      try {
        const r = await withTimeout(fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": env.GOOGLE_AI_KEY },
          body: JSON.stringify(aiGeminiParts(messages, system)),
        }), AI_TIMEOUT_MS);
        if (!r.ok) { await aiLog(env, "g", "http " + r.status + " " + (await r.text()).slice(0, 100), null); continue; }
        const d = await r.json();
        const c = (d.candidates && d.candidates[0]) || {};
        const out = ((c.content && c.content.parts) || []).map((p) => p.text || "").join("").trim();
        if (!brokenReply(out, opts.anyLang ? "" : last)) return { text: out, provider: "g" };
      } catch (e) { await aiLog(env, "g", (e && e.message) || e, null); }
    }
  }
  // 2) Groq
  if (env.GROQ_KEY) {
    const list = (models && models.groq) || String(env.GROQ_MODEL || "openai/gpt-oss-120b,qwen/qwen3.8-27b").split(",").map((s) => s.trim()).filter(Boolean);
    for (const model of list) {
      if (Date.now() >= deadline) break;
      try {
        const r = await withTimeout(fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${env.GROQ_KEY}` },
          body: JSON.stringify({ model, messages: [{ role: "system", content: system }, ...messages], temperature: 0.85, max_tokens: AI_MAX_TOKENS }),
        }), AI_TIMEOUT_MS);
        if (!r.ok) { await aiLog(env, "q", "http " + r.status + " " + (await r.text()).slice(0, 100), null); continue; }
        const d = await r.json();
        const out = String(((d.choices && d.choices[0] && d.choices[0].message) || {}).content || "").trim();
        if (!brokenReply(out, opts.anyLang ? "" : last)) return { text: out, provider: "q" };
      } catch (e) { await aiLog(env, "q", (e && e.message) || e, null); }
    }
  }
  // 3) Workers AI
  if (env.AI) {
    const list = cfModelList(env, models);
    for (const model of list) {
      if (Date.now() >= deadline) break;
      try {
        const d = await withTimeout(env.AI.run(model, {
          messages: [{ role: "system", content: system }, ...messages], max_tokens: AI_MAX_TOKENS, temperature: 0.85,
        }), AI_TIMEOUT_MS);
        const out = String((d && (d.response || d.text)) || "").trim();
        if (!brokenReply(out, opts.anyLang ? "" : last)) return { text: out, provider: "c" };
      } catch (e) { await aiLog(env, "c", (e && e.message) || e, null); }
    }
  }
  return null;
}

/* --- الحد اليومي --- */

function todayKey() {
  const d = new Date(Date.now() + 2 * 3600 * 1000); // القاهرة UTC+2
  return d.toISOString().slice(0, 10);
}

async function aiQuotaCheck(env, chatId, tgId) {
  const unlimited = isOwner(env, tgId) || await staffByRank(env, chatId, tgId);
  if (unlimited) return { ok: true, left: -1 };
  const day = todayKey();
  const row = await q1(env, `SELECT used FROM ai_quota WHERE tg_id = ? AND day = ?`, tgId, day);
  const used = row ? Number(row.used) : 0;
  if (used >= AI_DAILY_FREE) return { ok: false, left: 0, used };
  return { ok: true, left: AI_DAILY_FREE - used, used };
}

async function aiQuotaUse(env, tgId) {
  const day = todayKey();
  await run(env, `INSERT INTO ai_quota (tg_id, day, used) VALUES (?, ?, 1)
    ON CONFLICT(tg_id, day) DO UPDATE SET used = used + 1`, tgId, day);
}



/* ============ فهم النية من العربي العادي (من غير أوامر) ============ */

function nlNorm(str) {
  return String(str || "")
    .replace(/[\u0640]/g, "")
    .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED]/g, "")
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A").replace(/\u0629/g, "\u0647")
    .replace(/[\u061F?!.,\u060C]+/g, " ")
    .replace(/\s+/g, " ").trim();
}

const NL_POLITE = /^(?:\u064A\u0627 )?(?:\u0645\u0646 \u0641\u0636\u0644\u0643|\u0644\u0648 \u0633\u0645\u062D\u062A|\u0628\u0644\u064A\u0632|please) /;
const NL_ASK = /^(?:\u0645\u0645\u0643\u0646|\u064A\u0646\u0641\u0639|\u062A\u0642\u062F\u0631|\u0647\u062A\u0642\u062F\u0631) /;
const NL_WANT = /^(?:\u0627\u0646\u0627 )?(?:\u0639\u0627\u064A\u0632|\u0639\u0627\u0648\u0632|\u0645\u062D\u062A\u0627\u062C|\u0639\u0627\u064A\u0632\u0647|\u0645\u062D\u062A\u0627\u062C\u0647) (?:\\u0627\\u0646\\u062A )?/;
const NL_QTAIL = /^(?:\u0627\u064A\u0647|\u0644\u064A\u0647|\u0627\u0632\u0627\u064A|\u0641\u064A\u0646|\u0627\u0645\u062A\u064A|\u0645\u064A\u0646|\u0647\u0644|\u064A\u0639\u0646\u064A|\u0644\u0648|\u0644\u0648 \u0643\u0627\u0646|\u0644\u0648 \u0643\u0646\u0627|\u0627\u0630\u0627|\u0627\u0632\u0627)(?: |$)/;
const NL_DEICTIC = /^(?:\u062F\u0647|\u062F\u064A|\u062F\u0647 \u0643\u0644\u0647|\u0627\u0644\u0631\u0633\u0627\u0644\u0647 \u062F\u064A|\u0627\u0644\u0643\u0644\u0627\u0645 \u062F\u0647|\u062F\u0647 \u0627\u0644\u0644\u064A \u0641\u0648\u0642|\u0647\u0630\u0627|\u0647\u0630\u0647)$/;

function nlStrip(str) {
  let t = str;
  for (let i = 0; i < 4; i++) {
    const b = t;
    t = t.replace(NL_POLITE, " ").replace(NL_ASK, " ").replace(NL_WANT, " ").replace(/\s+/g, " ").trim();
    if (t === b) break;
  }
  return t;
}

const NL_IMG_VERB = "\\u0627\\u0639\\u0645\\u0644|\\u0627\\u0639\\u0645\\u0644\\u064A|\\u0627\\u0639\\u0645\\u0644\\u0644\\u064A|\\u0627\\u0639\\u0645\\u0644\\u0646\\u0627|\\u0627\\u0639\\u0645\\u0644\\u0647\\u0627|\\u062A\\u0639\\u0645\\u0644|\\u062A\\u0639\\u0645\\u0644\\u064A|\\u0627\\u0631\\u0633\\u0645|\\u0627\\u0631\\u0633\\u0645\\u0644\\u064A|\\u062A\\u0631\\u0633\\u0645|\\u062A\\u0631\\u0633\\u0645\\u0644\\u064A|\\u0635\\u0645\\u0645|\\u0635\\u0645\\u0645\\u0644\\u064A|\\u062A\\u0635\\u0645\\u0645|\\u062A\\u0635\\u0645\\u0645\\u0644\\u064A|\\u062A\\u062E\\u064A\\u0644|\\u062A\\u062E\\u064A\\u0644\\u064A|\\u0635\\u0648\\u0631\\u0644\\u064A|\\u0635\\u0648\\u0631";
const NL_IMG_NOUN = "\\u0635\\u0648\\u0631\\u0647|\\u0635\\u0648\\u0631|\\u0631\\u0633\\u0645\\u0647|\\u0644\\u0648\\u062D\\u0647|\\u062A\\u0635\\u0645\\u064A\\u0645|\\u0627\\u064A\\u0645\\u064A\\u062C";
const NL_IMG_BARE = "\\u0627\\u0631\\u0633\\u0645|\\u0627\\u0631\\u0633\\u0645\\u0644\\u064A|\\u0635\\u0645\\u0645\\u0644\\u064A|\\u0635\\u0645\\u0645|\\u062A\\u062E\\u064A\\u0644|\\u062A\\u062E\\u064A\\u0644\\u064A|\\u0635\\u0648\\u0631\\u0644\\u064A";

function nlImageIntent(text) {
  const t = nlStrip(nlNorm(text));
  if (!t) return null;
  let m = t.match(new RegExp("^(?:" + NL_IMG_VERB + ")(?: (?:\\u0644\\u064A|\\u0644\\u0649|\\u0644\\u0646\\u0627))? (?:" + NL_IMG_NOUN + ")(?: (.*))?$"));
  if (m) {
    const d = (m[1] || "").trim();
    if (d && NL_QTAIL.test(d)) return null;
    return { desc: d };
  }
  m = t.match(new RegExp("^(?:" + NL_IMG_BARE + ")(?: (.*))?$"));
  if (m) {
    const d = (m[1] || "").trim();
    if (!d) return { desc: "" };
    if (NL_QTAIL.test(d) || NL_DEICTIC.test(d)) return null;
    if (d.split(" ").length < 1) return null;
    return { desc: d };
  }
  return null;
}

// كلمة الأداة في أول الرسالة -> مفتاح الأداة
const NL_TOOL_WORDS = [
  ["talkh", "\\u0644\\u062E\\u0635|\\u0644\\u062E\\u0635\\u0644\\u064A|\\u0644\\u062E\\u0635\\u0647|\\u0644\\u062E\\u0635\\u0647\\u0627|\\u0627\\u062E\\u062A\\u0635\\u0631|\\u0645\\u0644\\u062E\\u0635|\\u062A\\u0644\\u062E\\u064A\\u0635"],
  ["translate", "\\u062A\\u0631\\u062C\\u0645|\\u062A\\u0631\\u062C\\u0645\\u0644\\u064A|\\u062A\\u0631\\u062C\\u0645\\u0647|\\u062A\\u0631\\u062C\\u0645\\u064A|\\u0627\\u062A\\u0631\\u062C\\u0645"],
  ["proof", "\\u062F\\u0642\\u0642|\\u062F\\u0642\\u0642\\u0644\\u064A|\\u0635\\u062D\\u062D|\\u0635\\u062D\\u062D\\u0644\\u064A|\\u0631\\u0627\\u062C\\u0639|\\u0631\\u0627\\u062C\\u0639\\u0644\\u064A"],
  ["rewrite", "\\u0635\\u064A\\u0627\\u063A\\u0647|\\u0635\\u064A\\u063A|\\u0635\\u064A\\u063A\\u0644\\u064A|\\u0627\\u0639\\u0627\\u062F\\u0647 \\u0635\\u064A\\u0627\\u063A\\u0647|\\u0627\\u0639\\u062F \\u0635\\u064A\\u0627\\u063A\\u0647"],
  ["code", "\\u0643\\u0648\\u062F|\\u0643\\u0648\\u062F\\u0644\\u064A|\\u0627\\u0643\\u062A\\u0628 \\u0643\\u0648\\u062F|\\u0627\\u0643\\u062A\\u0628\\u0644\\u064A \\u0643\\u0648\\u062F"],
  ["fix", "\\u0635\\u0644\\u062D|\\u0635\\u0644\\u062D\\u0644\\u064A"],
  ["cv", "\\u0633\\u064A\\u0631\\u0647|\\u0633\\u064A\\u0631\\u0647 \\u0630\\u0627\\u062A\\u064A\\u0647"],
  ["story", "\\u0642\\u0635\\u0647|\\u0627\\u062D\\u0643\\u064A\\u0644\\u064A \\u0642\\u0635\\u0647|\\u0627\\u062D\\u0643\\u064A \\u0642\\u0635\\u0647"],
  ["poem", "\\u0634\\u0639\\u0631|\\u0627\\u0643\\u062A\\u0628 \\u0634\\u0639\\u0631|\\u0627\\u0643\\u062A\\u0628\\u0644\\u064A \\u0634\\u0639\\u0631"],
  ["post", "\\u0628\\u0648\\u0633\\u062A|\\u0628\\u0648\\u0633\\u062A\\u0644\\u064A"],
  ["plan", "\\u062C\\u062F\\u0648\\u0644|\\u062C\\u062F\\u0648\\u0644\\u064A|\\u0627\\u0639\\u0645\\u0644 \\u062C\\u062F\\u0648\\u0644"],
  ["quiz", "\\u0627\\u062E\\u062A\\u0628\\u0631\\u0646\\u064A|\\u0627\\u0633\\u0626\\u0644\\u0647|\\u0627\\u0633\\u0626\\u0644\\u0629|\\u0627\\u0639\\u0645\\u0644\\u064A \\u0627\\u062E\\u062A\\u0628\\u0627\\u0631"],
  ["interview", "\\u0645\\u0642\\u0627\\u0628\\u0644\\u0647"],
  ["dream", "\\u062D\\u0644\\u0645|\\u0641\\u0633\\u0631 \\u062D\\u0644\\u0645|\\u0641\\u0633\\u0631\\u0644\\u064A \\u062D\\u0644\\u0645"],
  ["compare", "\\u0642\\u0627\\u0631\\u0646|\\u0642\\u0627\\u0631\\u0646\\u0644\\u064A"],
  ["suggest", "\\u0627\\u0642\\u062A\\u0631\\u062D|\\u0627\\u0642\\u062A\\u0631\\u062D\\u0644\\u064A|\\u0631\\u0634\\u062D\\u0644\\u064A"],
  ["mood", "\\u0645\\u0634\\u0627\\u0639\\u0631"],
  ["email", "\\u0627\\u064A\\u0645\\u064A\\u0644|\\u0645\\u064A\\u0644"],
  ["idea", "\\u0641\\u0643\\u0631\\u0647|\\u0641\\u0643\\u0631\\u0629"],
  ["prompt", "\\u0628\\u0631\\u0648\\u0645\\u0628\\u062A"],
  ["recipe", "\\u0648\\u0635\\u0641\\u0647|\\u0648\\u0635\\u0641\\u0629"],
  ["learn", "\\u0627\\u062A\\u0639\\u0644\\u0645|\\u0639\\u0644\\u0645\\u0646\\u064A|\\u0639\\u0644\\u0645\\u0646\\u064A"],
  ["solve", "\\u062D\\u0644|\\u062D\\u0644\\u064A|\\u062D\\u0644\\u0644\\u064A"],
  ["search", "\\u0627\\u0628\\u062D\\u062B \\u0639\\u0646|\\u0627\\u0628\\u062D\\u062B\\u0644\\u064A|\\u062F\\u0648\\u0631 \\u0639\\u0644\\u0649|\\u062F\\u0648\\u0631\\u0644\\u064A \\u0639\\u0644\\u0649|\\u0628\\u062D\\u062B \\u0639\\u0646"],
];

const NL_FILLER = new Set(["سريع","سريعه","سريعة","كده","كدا","حاجه","حاجة","دلوقتي","بسرعه","بسرعة",
  "صغير","صغيرة","كبير","كبيرة","جديد","جديدة","تاني","تانية","لو سمحت","بسيط","بسيطة","خفيف","خفيفة"]);

function nlToolIntent(text) {
  const t = nlStrip(nlNorm(text));
  if (!t) return null;
  for (const [key, words] of NL_TOOL_WORDS) {
    const m = t.match(new RegExp("^(?:" + words + ")(?: (.*))?$"));
    if (!m) continue;
    let arg = (m[1] || "").trim();
    if (arg && NL_QTAIL.test(arg)) return null;
    if (arg && NL_FILLER.has(arg)) return null;
    if (NL_DEICTIC.test(arg)) arg = "";
    return { key, arg };
  }
  return null;
}

async function nlImageSend(env, msg, desc) {
  return imgGenerate(env, msg.chat.id, msg.from.id, msg.message_id, String(desc || "").trim().slice(0, 600));
}
// رسم فوري: الوصف موجود يعني بنرسم على طول بالافتراضي (واقعي + طولية)، والأزرار بعد الصورة لإعادة الرسم بس
async function imgGenerate(env, chatId, tgId, replyTo, desc) {
  const rto = { reply_to_message_id: replyTo };
  const q = await aiQuotaCheck(env, chatId, tgId);
  if (!q.ok) return send(env, chatId, `وصلت لحدك اليومي (${AI_DAILY_FREE}) 🙏`, null, rto).catch(() => {});
  if (await aiCool(env, tgId)) return send(env, chatId, "استنى ثانية واحدة بس 👌", null, rto).catch(() => {});
  const st = await imgStateSet(env, chatId, tgId, { prompt: desc });
  const ph = await send(env, chatId, "🎨 برسم... ممكن ياخد لحد نص دقيقة.", null, rto).catch(() => null);
  const phId = ph && ph.message_id;
  let img = null;
  try { img = await aiImageGen(env, desc, st.style || "real", st.size || "tall"); } catch (_) {}
  if (!img) {
    const t = IMG_QUOTA_HIT
      ? `🎨 رصيد الرسم المجاني بتاع النهاردة خلص. بيتجدد الساعة ٢ بعد نص الليل بتوقيت القاهرة، وساعتها هرسم لك أي حاجة تطلبها.`
      : `مش قادر أرسم دلوقتي 🙏 جرّب تاني بعد شوية.`;
    if (phId) await edit(env, chatId, phId, t, IMG_QUOTA_HIT ? null : [[{ text: "🔄 جرّب تاني", callback_data: "p:img:go" }]]).catch(() => {});
    else await send(env, chatId, t, null, rto).catch(() => {});
    return true;
  }
  await aiQuotaUse(env, tgId);
  const kb = [];
  if (img.provider !== "cf-flux") kb.push([{ text: "📱 طولية", callback_data: "p:img:sz:tall" }, { text: "⬛ مربعة", callback_data: "p:img:sz:sq" }, { text: "🖥 عرضية", callback_data: "p:img:sz:wide" }]);
  kb.push([{ text: "📷 واقعي", callback_data: "p:img:st:real" }, { text: "🌸 أنمي", callback_data: "p:img:st:anime" }, { text: "🧊 3D", callback_data: "p:img:st:d3" }, { text: "🖌 زيتي", callback_data: "p:img:st:oil" }]);
  kb.push([{ text: "🔄 ارسم تاني", callback_data: "p:img:go" }]);
  const b0 = img.bytes, isJpg = b0[0] === 0xFF && b0[1] === 0xD8, isWebp = b0[0] === 0x52 && b0[1] === 0x49 && b0[8] === 0x57;
  const fname = isJpg ? "image.jpg" : isWebp ? "image.webp" : "image.png";
  const fmime = isJpg ? "image/jpeg" : isWebp ? "image/webp" : "image/png";
  let ok = true;
  await apiUpload(env, "sendPhoto", { chat_id: chatId, caption: `🎨 ${desc.slice(0, 180)}`, reply_to_message_id: replyTo, reply_markup: { inline_keyboard: kb } },
    "photo", img.bytes, fname, fmime).catch(() => { ok = false; });
  if (phId) {
    if (ok) await del(env, chatId, phId).catch(() => {});
    else await edit(env, chatId, phId, `مقدرتش أبعت الصورة دلوقتي 🙏 جرّب تاني.`, [[{ text: "🔄 جرّب تاني", callback_data: "p:img:go" }]]).catch(() => {});
  }
  return true;
}

// بيرجّع true لو اتنفذت أداة من كلام عادي
async function nlRoute(env, msg, text) {
  const raw = String(text || "").trim();
  if (!raw || raw.startsWith("/")) return false;
  const isGroup = msg.chat.type !== "private";
  const hasReply = !!replyTextOf(msg) || !!(msg.reply_to_message && photoOf(msg.reply_to_message));

  const vt = nlStrip(nlNorm(raw)), vm = vt.match(/^(?:\u0627\u0639\u0645\u0644|\u0627\u0639\u0645\u0644\u064A|\u0648\u0644\u062F|\u0648\u0644\u062F\u0644\u064A|\u0635\u0645\u0645|\u0627\u0635\u0646\u0639)(?: \u0644\u064A| \u0644\u0646\u0627)? (?:\u0641\u064A\u062F\u064A\u0648|\u0641\u064A\u062F\u064A\u0648\u0647|\u0645\u0642\u0637\u0639 \u0641\u064A\u062F\u064A\u0648)(?: (.+))?$/);
  if (vm && vm[1] && !NL_QTAIL.test(vm[1])) { await cmdVideo(env, msg, vm[1]); return true; }
  const img = nlImageIntent(raw);
  if (img) {
    if (!img.desc) {
      if (isGroup) return false;                    // في الجروب لازم وصف
      await cmdImagine(env, msg, "");
      return true;
    }
    await nlImageSend(env, msg, img.desc);
    return true;
  }

  const tool = nlToolIntent(raw);
  if (!tool) return false;
  if (!tool.arg && !hasReply) return false;          // غامض -> كلام عادي مع الذكاء
  if (tool.key === "solve") return await cmdSolve(env, msg, tool.arg).then(() => true).catch(() => false);
  if (tool.key === "search") return await cmdSearch(env, msg, tool.arg).then(() => true).catch(() => false);
  const fn = COMMANDS[AI_TOOLS[tool.key] && AI_TOOLS[tool.key].cmd];
  if (!fn) return false;
  await fn(env, msg, tool.arg);
  return true;
}

/* ================= أدوات الذكاء (قوالب) ================= */

function replyTextOf(msg) {
  const r = msg.reply_to_message;
  if (!r) return "";
  return String(r.text || r.caption || "").trim();
}

const AI_TOOLS = {
  talkh:   { cmd: "لخص",   label: "تلخيص",     sys: "لخّص النص في نقاط قصيرة ومفيدة، من غير مقدمات.", tpl: "لخّص ده:\n\n%s" },
  translate:{cmd: "ترجم",  label: "ترجمة",     sys: "انت مترجم محترف. ترجم مع الحفاظ على المعنى والأسلوب، ولو فيه تعبير عامي ترجمه بأقرب معنى مش حرفياً.", tpl: "ترجم ده للعربي لو إنجليزي، وللإنجليزي لو عربي:\n\n%s" },
  proof:   { cmd: "دقق",   label: "تدقيق",     sys: "انت مدقق لغوي. صحّح الإملاء والنحو، وضّح التصحيح في نقاط قصيرة.", tpl: "دقق النص ده وصحّحه:\n\n%s" },
  rewrite: { cmd: "صياغة", label: "إعادة صياغة", sys: "أعد صياغة النص بأسلوب احترافي واضح، نفس المعنى بكلمات أحسن.", tpl: "أعد صياغة ده:\n\n%s" },
  code:    { cmd: "كود",   label: "كتابة كود",  sys: "انت مبرمج خبير. اكتب الكود المطلوب، وحط الكود في بلوك، واشرح باختصار إزاي يشتغل.", tpl: "اكتب كود: %s" },
  fix:     { cmd: "صلح",   label: "إصلاح كود",  sys: "انت مبرمج خبير. اكتشف الخطأ في الكود، اشرحه في سطر، واكتب النسخة المصححة كاملة.", tpl: "فيه خطأ في الكود ده، صلحه:\n\n%s" },
  cv:      { cmd: "سيرة",  label: "سيرة ذاتية", sys: "انت خبير توظيف. اكتب سيرة ذاتية احترافية منظمة بالأقسام، ولو ناقص معلومات اسأل سؤال واحد بس.", tpl: "اكتبلي سيرة ذاتية: %s" },
  story:   { cmd: "قصة",   label: "قصة",        sys: "اكتب قصة قصيرة مشوقة بالعامية المصرية أو الفصحى حسب الطلب، فيها بداية وذروة ونهاية.", tpl: "اكتب قصة عن: %s" },
  poem:    { cmd: "شعر",   label: "شعر",        sys: "اكتب شعر عربي موزون، ولو طلب نبطي اكتب نبطي.", tpl: "اكتب شعر عن: %s" },
  post:    { cmd: "بوست",  label: "بوست سوشيال", sys: "اكتب بوست سوشيال ميديا جذاب، وبعده 5 هاشتاجات مناسبة.", tpl: "اكتب بوست عن: %s" },
  plan:    { cmd: "جدول",  label: "جدول",       sys: "اعمل جدول منظم واضح (جدول نصي) مناسب للطلب، واقعي ومش مكدس.", tpl: "اعملي جدول: %s" },
  quiz:    { cmd: "اختبار",label: "أسئلة اختبار", sys: "اعمل 5 أسئلة اختيار من متعدد في الموضوع، وبعدهم الإجابات الصح في الآخر.", tpl: "اعملي أسئلة في: %s" },
  interview:{cmd: "مقابلة",label: "مقابلة عمل",  sys: "انت مدير توظيف. اسأل سؤال مقابلة واحد في كل رسالة، وقيّم إجابة المستخدم في سطر، وبعدها اسأل اللي بعده.", tpl: "عايز أتدرب على مقابلة لوظيفة: %s" },
  dream:   { cmd: "حلم",   label: "تفسير حلم",   sys: "فسّر الحلم تفسير عام مبسط، وقول إن التفسير اجتهاد ومش يقين، ومتبالغش في التشاؤم.", tpl: "فسّر الحلم ده: %s" },
  compare: { cmd: "قارن",  label: "مقارنة",      sys: "قارن بين الاختيارات في جدول قصير (السعر، المميزات، العيوب)، وبعدها نصيحة واحدة واضحة.", tpl: "قارن بين: %s" },
  suggest: { cmd: "اقترح", label: "اقتراحات",    sys: "اقترح 5 اختيارات مناسبة، كل واحد بسطر فيه السبب.", tpl: "اقترحلي: %s" },
  mood:    { cmd: "مشاعر", label: "تحليل مشاعر", sys: "حلّل مشاعر النص في سطرين، وبعدها رد قصير مناسب للحالة.", tpl: "حلّل مشاعر النص ده: %s" },
  email:   { cmd: "ايميل", label: "إيميل رسمي",  sys: "اكتب إيميل رسمي واضح ومهذب، بموضوع وافتتاحية وخاتمة.", tpl: "اكتب إيميل: %s" },
  idea:    { cmd: "فكرة",  label: "فكرة مشروع",  sys: "اقترح فكرة مشروع واقعية، وبعدها خطوات أول أسبوع.", tpl: "فكرة مشروع في: %s" },
  prompt:  { cmd: "برومبت",label: "برومبت",      sys: "اكتب برومبت احترافي جاهز لتوليد صورة أو فيديو، بالإنجليزي، ومفصّل.", tpl: "اكتب برومبت لـ: %s" },
  recipe:  { cmd: "وصفة",  label: "وصفة",        sys: "اكتب وصفة عملية بالمقادير والخطوات، ولو المكونات ناقصة اقترح بديل.", tpl: "وصفة بالمكونات دي: %s" },
  debate:  { cmd: "مناظرة", label: "مناظرة", sys: "اعمل مناظرة قصيرة بين طرفين برأيين متعاكسين في الموضوع، كل طرف ٣ نقاط قوية بالعامية المصرية بأدب، وآخرها سؤال للجروب: مين مقتنع بمين؟", tpl: "اعمل مناظرة عن: %s" },
  riddlegen:{ cmd: "فزورة_جديدة", label: "فزورة جديدة", sys: "اعمل فزورة عربية جديدة مناسبة للجروب عن الموضوع، من غير ما تكتب الحل في الأول. اكتب الفزورة، وبعدها سطر فاضي، وبعدها الحل بين علامتي || مخفي مثل ||الحل||.", tpl: "فزورة عن: %s" },
  judge:   { cmd: "حكم", label: "حكم", sys: "انت حكم محايد في مسابقة. هتاخد السؤال والإجابات بينهم علامة |. قيّم كل إجابة من ١٠ في سطر قصير بسبب، وبعدها اعلن الفايز بجملة. من غير مجاملة.", tpl: "السؤال والإجابات (مفصولين بعلامة |): %s" },
  rulesw:  { cmd: "اكتب_قوانين", label: "كتابة قوانين", sys: "اكتب مسودة قوانين جروب تليجرام واضحة ومحترمة بالعامية المصرية، ٥ لـ ٨ بنود مرقمة قصيرة، حسب وصف الجروب. من غير مقدمات.", tpl: "وصف الجروب وأسلوبه: %s" },
  learn:   { cmd: "اتعلم", label: "تعلم لغة",    sys: "انت مدرس لغة. ابدأ بجملة قصيرة، اسأل المستخدم يترجمها، صحّح له بلطف، وكمّل بالتدريج.", tpl: "عايز أتعلم: %s" },
};

async function cmdAiTool(env, msg, key, args) {
  const t = AI_TOOLS[key];
  if (!t) return;
  const body = (args || "").trim() || replyTextOf(msg);
  if (!body) {
    return send(env, msg.chat.id, `ابعت النص بعد /${t.cmd}، أو رد على رسالة واكتب /${t.cmd}.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  const q = await aiQuotaCheck(env, msg.chat.id, msg.from.id);
  if (!q.ok) return send(env, msg.chat.id, `وصلت لحدك اليومي (${AI_DAILY_FREE}) 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  if (await aiCool(env, msg.from.id)) {
    return send(env, msg.chat.id, "استنى ثانية 👌", null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  await api(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" }).catch(() => {});
  const system = await aiSystemFor(env, msg.chat.id, msg.from.id);
  const res = await aiComplete(env, {
    system: [system, t.sys].filter(Boolean).join("\n\n"),
    messages: [{ role: "user", content: t.tpl.replace("%s", body).slice(0, 4000) }],
  });
  if (!res) return send(env, msg.chat.id, `مش قادر أرد دلوقتي 🙏 جرّب تاني بعد لحظة.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  await aiQuotaUse(env, msg.from.id);
  return send(env, msg.chat.id, esc(res.text).slice(0, 3800), null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

/* --- لوحة الذكاء --- */

async function aiPanelText(env, chatId, tgId, isGroup) {
  const p = await aiPrefsGet(env, chatId, tgId);
  const q = await aiQuotaCheck(env, chatId, tgId);
  const persona = AI_PERSONAS[p.persona] || AI_PERSONAS.smart;
  return [
    `🤖 <b>الذكاء الاصطناعي</b>`, LINE,
    `الشخصية: ${persona.icon} <b>${persona.label}</b>`,
    q.left < 0 ? `حدك: مفتوح 🎉` : `فاضل لك النهاردة: <b>${q.left}</b> من ${AI_DAILY_FREE}`,
    ``,
    `اكتب سؤالك في الشات على طول، أو رد على رسالة واكتب ذكاء.`,
  ].join("\n");
}

function aiPanelKb(isGroup) {
  return [
    [{ text: "🎭 الشخصية", callback_data: "p:ai:persona" }, { text: "🧽 امسح الذاكرة", callback_data: "p:ai:clear" }],
    [{ text: "📊 حدّي اليومي", callback_data: "p:ai:quota" }, { text: "🧰 الأدوات", callback_data: "m:s:tools" }],
  ];
}

async function cbAi(env, cb, chatId, msgId, tgId, parts) {
  const act = parts[1];
  const isGroup = cb.message.chat.type !== "private";
  await answerCb(env, cb.id);
  if (act === "panel") return edit(env, chatId, msgId, await aiPanelText(env, chatId, tgId, isGroup), aiPanelKb(isGroup));
  if (act === "clear") {
    await aiHistoryClear(env, chatId, tgId);
    return edit(env, chatId, msgId, `🧽 مسحت الذاكرة.`, aiPanelKb(isGroup));
  }
  if (act === "quota") {
    const q = await aiQuotaCheck(env, chatId, tgId);
    return edit(env, chatId, msgId, q.left < 0 ? `حدك مفتوح، استخدم براحتك 🎉` : `فاضل لك <b>${q.left}</b> سؤال النهاردة.`, aiPanelKb(isGroup));
  }
  if (act === "persona") {
    const rows = Object.entries(AI_PERSONAS).map(([id, p]) => [{ text: `${p.icon} ${p.label}`, callback_data: `p:ai:p:${id}` }]);
    rows.push([{ text: "◀ رجوع", callback_data: "p:ai:panel" }]);
    return edit(env, chatId, msgId, `🎭 <b>اختار شخصية البوت</b>\n${LINE}\nهتتغير معاك من هنا ورايح.`, rows);
  }
  if (act === "p") {
    const id = parts[2];
    if (!AI_PERSONAS[id]) return;
    await aiPrefsSet(env, chatId, tgId, { persona: id });
    return edit(env, chatId, msgId, `تم ✅ دلوقتي أنا ${AI_PERSONAS[id].icon} <b>${AI_PERSONAS[id].label}</b>.`, aiPanelKb(isGroup));
  }
}


/* ================= صور وصوت وملفات ================= */

const IMG_STYLES = {
  real:  { label: "واقعي",   suffix: "photorealistic, natural lighting, high detail" },
  anime: { label: "أنمي",    suffix: "anime style, clean lineart, vibrant colors" },
  d3:    { label: "ثلاثي الأبعاد", suffix: "3d render, soft studio lighting, octane" },
  oil:   { label: "رسم زيتي", suffix: "oil painting, textured brush strokes" },
};

const IMG_SIZES = {
  sq:   { label: "مربعة",   hint: "square composition, centered subject" },
  tall: { label: "طولية",   hint: "vertical portrait 9:16 composition, full body framing" },
  wide: { label: "عرضية",   hint: "wide horizontal 16:9 composition, cinematic framing" },
};

function b64ToBytes(b64) {
  const bin = atob(String(b64 || ""));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let s = "";
  const arr = new Uint8Array(bytes);
  const CH = 0x8000;
  for (let i = 0; i < arr.length; i += CH) s += String.fromCharCode.apply(null, arr.subarray(i, i + CH));
  return btoa(s);
}

async function tgFile(env, fileId) {
  const info = await api(env, "getFile", { file_id: fileId });
  const path = info && (info.file_path || (info.result && info.result.file_path));
  if (!path) throw new Error("no-file-path");
  const r = await withTimeout(fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${path}`), 15000);
  if (!r.ok) throw new Error("download " + r.status);
  const buf = await r.arrayBuffer();
  return { bytes: buf, size: buf.byteLength, path };
}

async function apiUpload(env, method, fields, fileField, bytes, fileName, mime) {
  if (SIM) {
    SIM.push({ m: method, p: fields || {}, file: fileName, bytes: (bytes && bytes.length) || 0 });
    return { message_id: 9000 + SIM.length, chat: { id: (fields && fields.chat_id) || 0, type: "private" }, date: Math.floor(Date.now() / 1000), document: { file_id: "sim-doc", file_name: fileName, file_size: (bytes && bytes.length) || 0 } };
  }
  try {
    return await apiUploadOnce(env, method, fields, fileField, bytes, fileName, mime);
  } catch (e) {
    // الرسالة اللي بيرد عليها اتشالت أو مش موجودة — نبعت من غير رد
    if (fields && fields.reply_to_message_id && /replied not found|message to be replied/i.test(String((e && e.message) || ""))) {
      const f2 = Object.assign({}, fields); delete f2.reply_to_message_id;
      return apiUploadOnce(env, method, f2, fileField, bytes, fileName, mime);
    }
    throw e;
  }
}

async function apiUploadOnce(env, method, fields, fileField, bytes, fileName, mime) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields || {})) {
    if (v === undefined || v === null) continue;
    fd.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
  }
  fd.append(fileField, new Blob([bytes], { type: mime || "application/octet-stream" }), fileName || "file");
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, { method: "POST", body: fd });
  let d = null;
  try { d = await r.json(); } catch (_) {}
  if (!d || d.ok !== true) {
    const m = method + ": " + ((d && d.description) || "HTTP " + r.status);
    await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, null, "api:" + method, m.slice(0, 300)).catch(() => {});
    throw new Error(m);
  }
  if (env.DEBUG_OUT === "1" && env.DB) {
    await run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, fields && fields.chat_id ? fields.chat_id : null,
      `UPLOAD ${method} ok id=${d.result && d.result.message_id}`).catch(() => {});
  }
  return d.result;
}

/* --- فهم الصور (Gemini vision) --- */
async function aiVision(env, prompt, bytes, mime) {
  if (!env.GOOGLE_AI_KEY) return null;
  const models = String(env.GEMINI_MODEL || "gemini-3.8-flash,gemini-3.1-flash-lite").split(",").map((s) => s.trim()).filter(Boolean);
  const b64 = bytesToB64(bytes);
  for (const model of models) {
    try {
      const r = await withTimeout(fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": env.GOOGLE_AI_KEY },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }, { inline_data: { mime_type: mime || "image/jpeg", data: b64 } }] }],
          generationConfig: { temperature: 0.4, maxOutputTokens: 900 },
        }),
      }), 20000);
      if (!r.ok) continue;
      const d = await r.json();
      const c = (d.candidates && d.candidates[0]) || {};
      const out = ((c.content && c.content.parts) || []).map((p) => p.text || "").join("").trim();
      if (out) return out;
    } catch (_) {}
  }
  return null;
}

/* --- توليد الصور --- */
// نموذج الرسم بيفهم إنجليزي بس: أي وصف عربي بيتترجم الأول لوصف إنجليزي مفصّل
async function imgPromptEn(env, prompt) {
  const p = String(prompt || "").trim();
  if (!/[\u0600-\u06FF]/.test(p)) return p;
  try {
    const r = await aiComplete(env, {
      system: "You turn an Arabic image request (Egyptian dialect allowed) into ONE vivid English image-generation prompt. Keep the exact subject the user asked for, add only light visual detail (setting, lighting, composition). A leading attached Arabic letter ل or the word عن means 'of/for', not part of the noun (e.g. لجامع = of a mosque). Never add people unless asked. Output ONLY the English prompt, no quotes, no explanation.",
      messages: [{ role: "user", content: p.slice(0, 300) }],
      budget: 9000, anyLang: true,
    });
    const t = r && String(r.text || "").trim().replace(/^["'\s]+|["'\s]+$/g, "");
    if (t && !/[\u0600-\u06FF]/.test(t) && t.length >= 3) return t.slice(0, 500);
  } catch (_) {}
  // لو الذكاء مش متاح: قاموس صغير للكلمات الشائعة بدل ما نبعت عربي للنموذج
  const D = { "جامع": "a grand mosque with minarets", "مسجد": "a beautiful mosque", "كعبه": "the Kaaba in Mecca", "قطه": "a cute cat", "قطة": "a cute cat", "كلب": "a friendly dog", "غروب": "a sunset", "شروق": "a sunrise", "بحر": "the sea", "جبل": "a mountain", "نهر": "a river", "نيل": "the Nile river", "اهرامات": "the pyramids of Giza", "وردة": "a rose", "ورده": "a rose", "سياره": "a car", "سيارة": "a car", "طياره": "an airplane", "حصان": "a horse", "اسد": "a lion", "شجره": "a tree", "شجرة": "a tree", "قمر": "the moon", "نجوم": "the stars", "مطر": "rain", "صحراء": "a desert", "صحراء ": "a desert", "قلعه": "a castle", "مدينه": "a city", "بيت": "a house", "طفل": "a child", "ولد": "a boy", "بنت": "a girl" };
  const norm = (x) => x.replace(/[\u064B-\u065F]/g, "").replace(/[أإآ]/g, "ا");
  const words = norm(p).split(/\s+/).map((w) => w.replace(/^(ال|ل)(?=\S{3,})/, "")).filter(Boolean);
  const hits = words.map((w) => D[w] || D["ا" + w] || "").filter(Boolean);
  return hits.length ? hits.join(", ") : p;
}
/* ---- موفّرو الصور: بالترتيب، وأول واحد ينجح يكسب. كلهم مجانيين وبدون مفاتيح ---- */
const IMG_PROVIDERS = [
  { id: "hf-space", kind: "gradio", host: "black-forest-labs-flux-1-schnell", api: "infer", data: (p) => [String(p).slice(0, 700), 0, true, 1024, 1024, 4] },
  { id: "cf-flux", kind: "cf", model: "@cf/black-forest-labs/flux-1-schnell", body: (p) => ({ prompt: p, steps: 6 }) },
  { id: "poll",    kind: "url", url: (p, sz) => `https://image.pollinations.ai/prompt/${encodeURIComponent(p.slice(0, 700))}?width=${sz.w}&height=${sz.h}&nologo=true` },
];
const IMG_DIMS = { sq: { w: 1024, h: 1024 }, wide: { w: 1344, h: 768 }, tall: { w: 768, h: 1344 } };
async function imgBytesOf(d) {
  if (!d) return null;
  if (typeof d === "string") return b64ToBytes(d);
  if (d instanceof Uint8Array) return d;
  if (d instanceof ArrayBuffer) return new Uint8Array(d);
  if (typeof ReadableStream !== "undefined" && d instanceof ReadableStream) return new Uint8Array(await new Response(d).arrayBuffer());
  const b = d.image || (d.result && d.result.image);
  return b ? (typeof b === "string" ? b64ToBytes(b) : imgBytesOf(b)) : null;
}
const isImgBytes = (u) => u && u.length > 2000 && ((u[0] === 0xFF && u[1] === 0xD8) || (u[0] === 0x89 && u[1] === 0x50) || (u[0] === 0x52 && u[1] === 0x49));
async function aiImageGen(env, prompt0, styleKey, sizeKey) {
  const style = IMG_STYLES[styleKey] || IMG_STYLES.real;
  const sz = IMG_DIMS[sizeKey] || IMG_DIMS.sq;
  const base = await imgPromptEn(env, prompt0);
  const full = `${base}. ${style.suffix}, sharp focus, highly detailed, professional quality`;
  const fails = [], t0 = Date.now();
  const dayKey = "imgq:" + new Date().toISOString().slice(0, 10);
  const cfDead = !!(await kvGet(env, dayKey).then((c) => c && c.v).catch(() => null));
  for (const pv of IMG_PROVIDERS) {
    const left = 42000 - (Date.now() - t0);
    if (left < 4000) { fails.push("budget"); break; }
    if (pv.kind === "cf" && cfDead) continue;
    const tmo = Math.min(pv.kind === "cf" ? 20000 : 28000, left);
    try {
      let bytes = null;
      if (pv.kind === "gradio") {
        if (!env.HF_TOKEN) continue;
        const out = await gradioRun(pv.host, pv.api, pv.data(full), tmo, env.HF_TOKEN);
        const u = findUrl(out, pv.host);
        if (!u) throw new Error(pv.id + " no-url");
        const r = await withTimeout(fetch(u, { headers: { authorization: `Bearer ${env.HF_TOKEN}` } }), tmo);
        if (!r.ok) throw new Error(pv.id + " dl " + r.status);
        bytes = new Uint8Array(await r.arrayBuffer());
      } else if (pv.kind === "cf") {
        if (!env.AI) continue;
        const d = await withTimeout(env.AI.run(pv.model, pv.body(full.slice(0, 1800), sz)), tmo);
        bytes = await imgBytesOf(d);
      } else {
        const r = await withTimeout(fetch(pv.url(full, sz), { headers: { accept: "image/*", "user-agent": "Mozilla/5.0 (compatible; InstinctBot/1.0)", referer: "https://pollinations.ai/" } }), tmo);
        if (!r.ok) { let tx = ""; try { tx = (await r.text()).slice(0, 60); } catch (_) {} throw new Error(pv.id + " HTTP " + r.status + " " + tx); }
        bytes = new Uint8Array(await r.arrayBuffer());
      }
      if (!isImgBytes(bytes)) throw new Error(pv.id + " no-image");
      await xInit(env).catch(() => {});
      const k = `imgprov:${pv.id}`, c = await kvGet(env, k).catch(() => null); await kvSet(env, k, "", ((c && c.n) || 0) + 1).catch(() => {});
      return { bytes, style: style.label, provider: pv.id };
    } catch (e) {
      const m = String((e && e.message) || e);
      fails.push(pv.id + " " + m.slice(0, 90));
      if (/4006|neurons|daily free allocation/i.test(m)) { await kvSet(env, dayKey, "1", 0).catch(() => {}); continue; }
    }
  }
  IMG_LAST_FAILS = fails.slice();
  await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, null, "ai:img", fails.join(" | ").slice(0, 400)).catch(() => {});
  IMG_QUOTA_HIT = cfDead || fails.some((x) => /4006|daily free allocation|neurons/i.test(x));
  return null;
}
let IMG_QUOTA_HIT = false;
let IMG_LAST_FAILS = [];

/* ---- فيديو: مجاني وبدون مفاتيح عن طريق مساحات Hugging Face، وفيه حدود صريحة ---- */
async function gradioRun(host, api, data, ms, tok) {
  const deadline = Date.now() + ms, sh = Math.random().toString(36).slice(2, 12);
  const auth = tok ? { authorization: `Bearer ${tok}` } : {};
  const cfg = await withTimeout(fetch(`https://${host}.hf.space/config`, { headers: auth }).then((r) => r.json()), 8000);
  const dep = (cfg.dependencies || []).find((x) => x.api_name === api);
  if (!dep) throw new Error("no-api");
  const j = await withTimeout(fetch(`https://${host}.hf.space/gradio_api/queue/join`, { method: "POST", headers: { "content-type": "application/json", ...auth },
    body: JSON.stringify({ data, fn_index: dep.id, session_hash: sh, trigger_id: null }) }), 8000);
  if (!j.ok) throw new Error("join " + j.status);
  const r = await withTimeout(fetch(`https://${host}.hf.space/gradio_api/queue/data?session_hash=${sh}`), Math.max(3000, deadline - Date.now()));
  const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
  while (Date.now() < deadline) {
    const { done, value } = await withTimeout(rd.read(), Math.max(1500, deadline - Date.now()));
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i; while ((i = buf.indexOf("\n\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 2);
      if (!line.startsWith("data:")) continue;
      let d; try { d = JSON.parse(line.slice(5)); } catch (_) { continue; }
      if (d.msg === "process_completed") { try { rd.cancel(); } catch (_) {} if (!d.success) throw new Error(String((d.output && d.output.error) || "failed").slice(0, 80)); return d.output && d.output.data; }
    }
  }
  try { rd.cancel(); } catch (_) {}
  throw new Error("timeout");
}
function findUrl(x, host) {
  if (!x) return null;
  if (typeof x === "string") return /^https?:/.test(x) ? x : null;
  if (typeof x === "object") {
    if (x.url) return x.url;
    if (x.path) return `https://${host}.hf.space/gradio_api/file=${x.path}`;
    for (const v of Object.values(x)) { const u = findUrl(v, host); if (u) return u; }
  }
  return null;
}
const VID_PROVIDERS = [
  { id: "ltx", host: "lightricks-ltx-video-distilled", api: "text_to_video", data: (p) => [p, "worst quality, inconsistent motion, blurry, jittery, distorted", "", "", 512, 704, "text-to-video", 2, 9, 42, true, 1, true] },
];
async function aiVideoGen(env, prompt0) {
  const p = await imgPromptEn(env, prompt0), t0 = Date.now(), fails = [];
  for (const pv of VID_PROVIDERS) {
    const left = 27000 - (Date.now() - t0); if (left < 6000) break;
    try {
      const out = await gradioRun(pv.host, pv.api, pv.data(p), left, env.HF_TOKEN);
      const u = findUrl(out, pv.host); if (!u) throw new Error("no-url");
      const r = await withTimeout(fetch(u, { headers: env.HF_TOKEN ? { authorization: `Bearer ${env.HF_TOKEN}` } : {} }), Math.max(4000, 29000 - (Date.now() - t0)));
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (bytes.length < 5000) throw new Error("small");
      await xInit(env).catch(() => {}); const k = `vidprov:${pv.id}`, c = await kvGet(env, k).catch(() => null); await kvSet(env, k, "", ((c && c.n) || 0) + 1).catch(() => {});
      return { bytes, provider: pv.id };
    } catch (e) { fails.push(pv.id + ":" + String((e && e.message) || e).slice(0, 60)); }
  }
  await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, null, "ai:vid", fails.join(" | ").slice(0, 300)).catch(() => {});
  return null;
}
async function cmdVideo(env, msg, args) {
  const desc = String(args || "").trim().slice(0, 300);
  const rto = { reply_to_message_id: msg.message_id };
  if (!desc) return send(env, msg.chat.id, `🎬 اكتب وصف الفيديو. مثال: <code>اعملي فيديو قطة بتجري في الحديقة</code>\n<i>الفيديو قصير (حوالي ثانيتين) وبيتولّد مجانًا، فممكن ياخد وقت أو يتعذّر وقت الزحمة.</i>`, null, rto).catch(() => {});
  const q = await aiQuotaCheck(env, msg.chat.id, msg.from.id);
  if (!q.ok) return send(env, msg.chat.id, `وصلت لحدك اليومي 🙏`, null, rto).catch(() => {});
  if (await aiCool(env, msg.from.id)) return send(env, msg.chat.id, "استنى ثانية واحدة بس 👌", null, rto).catch(() => {});
  const ph = await send(env, msg.chat.id, `🎬 بجهّز الفيديو... ممكن ياخد نص دقيقة.`, null, rto).catch(() => null);
  const job = (async () => {
    const v = await aiVideoGen(env, desc);
    if (!v) {
      const t = `🎬 الفيديو مش متاح دلوقتي، الخدمات المجانية بتقفل الطلبات لما الحد بتاعها يخلص.\nتحب أعملك <b>صورة</b> بدله؟ اكتب: <code>اعملي صوره ${esc(desc.slice(0, 60))}</code>`;
      return ph ? edit(env, msg.chat.id, ph.message_id, t).catch(() => {}) : send(env, msg.chat.id, t).catch(() => {});
    }
    await aiQuotaUse(env, msg.from.id);
    await apiUpload(env, "sendVideo", { chat_id: msg.chat.id, caption: `🎬 ${desc.slice(0, 180)}`, reply_to_message_id: msg.message_id, supports_streaming: true },
      "video", v.bytes, "video.mp4", "video/mp4").catch(() => {});
    if (ph) await del(env, msg.chat.id, ph.message_id).catch(() => {});
  })().catch(() => {});
  if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(job); else await job;
}

/* --- صوت لنص --- */
async function aiTranscribe(env, bytes, fileName, mime) {
  if (!env.GROQ_KEY) return null;
  const models = ["whisper-large-v3", "whisper-large-v3-turbo"];
  for (const model of models) {
    try {
      const fd = new FormData();
      fd.append("file", new Blob([bytes], { type: mime || "audio/ogg" }), fileName || "voice.ogg");
      fd.append("model", model);
      fd.append("response_format", "json");
      const r = await withTimeout(fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST", headers: { authorization: `Bearer ${env.GROQ_KEY}` }, body: fd,
      }), 25000);
      if (!r.ok) continue;
      const d = await r.json();
      const t = String((d && d.text) || "").trim();
      if (t) return t;
    } catch (_) {}
  }
  return null;
}

/* --- ملفات: PDF / TXT / DOCX --- */
async function unzipDocx(bytes) {
  const dv = new DataView(bytes);
  const u8 = new Uint8Array(bytes);
  // نلاقي نهاية الفهرس المركزي
  let eocd = -1;
  for (let i = u8.length - 22; i >= 0 && i > u8.length - 66000; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("zip:no-eocd");
  const count = dv.getUint16(eocd + 10, true);
  let off = dv.getUint32(eocd + 16, true);
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(off, true) !== 0x02014b50) break;
    const method = dv.getUint16(off + 10, true);
    const compSize = dv.getUint32(off + 20, true);
    const nameLen = dv.getUint16(off + 28, true);
    const extraLen = dv.getUint16(off + 30, true);
    const commentLen = dv.getUint16(off + 32, true);
    const localOff = dv.getUint32(off + 42, true);
    const name = new TextDecoder().decode(u8.subarray(off + 46, off + 46 + nameLen));
    if (name === "word/document.xml") {
      const lNameLen = dv.getUint16(localOff + 26, true);
      const lExtraLen = dv.getUint16(localOff + 28, true);
      const dataStart = localOff + 30 + lNameLen + lExtraLen;
      const raw = u8.subarray(dataStart, dataStart + compSize);
      let xml = "";
      if (method === 0) xml = new TextDecoder().decode(raw);
      else {
        const ds = new DecompressionStream("deflate-raw");
        const stream = new Blob([raw]).stream().pipeThrough(ds);
        xml = await new Response(stream).text();
      }
      return xml;
    }
    off += 46 + nameLen + extraLen + commentLen;
  }
  throw new Error("zip:no-document");
}

function docxText(xml) {
  return String(xml || "")
    .replace(/<w:p[^>]*>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}

async function docText(env, bytes, mime, name) {
  const m = String(mime || "").toLowerCase();
  const n = String(name || "").toLowerCase();
  if (n.endsWith(".txt") || m.startsWith("text/plain")) return new TextDecoder().decode(bytes).slice(0, 60000);
  if (n.endsWith(".docx") || m.includes("wordprocessingml")) return docxText(await unzipDocx(bytes)).slice(0, 60000);
  return null; // PDF بنبعته للمزود زي ما هو
}

async function aiDocSummary(env, bytes, mime, name, prompt) {
  if (!env.GOOGLE_AI_KEY) return null;
  const models = String(env.GEMINI_MODEL || "gemini-3.8-flash,gemini-3.1-flash-lite").split(",").map((s) => s.trim()).filter(Boolean);
  const b64 = bytesToB64(bytes);
  for (const model of models) {
    try {
      const r = await withTimeout(fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": env.GOOGLE_AI_KEY },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt || "لخّص الملف ده في نقاط واضحة بالعربي." }, { inline_data: { mime_type: mime || "application/pdf", data: b64 } }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 1200 },
        }),
      }), 30000);
      if (!r.ok) continue;
      const d = await r.json();
      const c = (d.candidates && d.candidates[0]) || {};
      const out = ((c.content && c.content.parts) || []).map((p) => p.text || "").join("").trim();
      if (out) return out;
    } catch (_) {}
  }
  return null;
}


/* ================= أوامر الصور والصوت والملفات ================= */

function photoOf(msg) {
  if (msg.photo && msg.photo.length) return msg.photo[msg.photo.length - 1].file_id;
  if (msg.document && String(msg.document.mime_type || "").startsWith("image/")) return msg.document.file_id;
  return null;
}
function voiceOf(msg) {
  if (msg.voice) return { id: msg.voice.file_id, mime: msg.voice.mime_type || "audio/ogg", name: "voice.ogg" };
  if (msg.audio) return { id: msg.audio.file_id, mime: msg.audio.mime_type || "audio/mpeg", name: msg.audio.file_name || "audio.mp3" };
  return null;
}
function docOf(msg) {
  if (!msg.document) return null;
  const mime = String(msg.document.mime_type || "");
  if (mime.startsWith("image/")) return null;
  return { id: msg.document.file_id, mime, name: msg.document.file_name || "file" };
}

async function visionAnswer(env, msg, fileId, prompt) {
  const q = await aiQuotaCheck(env, msg.chat.id, msg.from.id);
  if (!q.ok) return send(env, msg.chat.id, `وصلت لحدك اليومي (${AI_DAILY_FREE}) 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  await api(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" }).catch(() => {});
  let f;
  try { f = await tgFile(env, fileId); } catch (_) { return send(env, msg.chat.id, "مش قادر أحمّل الصورة، جرّب تبعتها تاني.", null, { reply_to_message_id: msg.message_id }).catch(() => {}); }
  if (f.size > 9 * 1024 * 1024) return send(env, msg.chat.id, "الصورة كبيرة أوي، ابعتها أصغر شوية.", null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const out = await aiVision(env, prompt, f.bytes, "image/jpeg");
  if (!out) return send(env, msg.chat.id, "مش قادر أشوف الصورة دلوقتي 🙏", null, { reply_to_message_id: msg.message_id }).catch(() => {});
  await aiQuotaUse(env, msg.from.id);
  return send(env, msg.chat.id, esc(out).slice(0, 3800), null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

async function cmdOcr(env, msg, args) {
  const fileId = photoOf(msg) || (msg.reply_to_message && photoOf(msg.reply_to_message));
  if (!fileId) return send(env, msg.chat.id, `ابعت الصورة ومعاها /نص، أو رد على صورة واكتب /نص — وأنا أطلّع اللي فيها.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return visionAnswer(env, msg, fileId, "استخرج كل النص اللي في الصورة زي ما هو بالظبط، بالعربي والإنجليزي، من غير أي تعليق. لو فيه خط يد اقرأه زي ما هو.");
}

async function cmdSolve(env, msg, args) {
  const fileId = photoOf(msg) || (msg.reply_to_message && photoOf(msg.reply_to_message));
  const text = (args || "").trim();
  if (fileId) return visionAnswer(env, msg, fileId, "حل المسألة اللي في الصورة خطوة بخطوة، واشرح كل خطوة بالعربي، وفي الآخر اكتب الإجابة النهائية واضحة.");
  if (!text) return send(env, msg.chat.id, `اكتب المسألة بعد /حل، أو ابعتها صورة — وأنا أحلها خطوة بخطوة.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return cmdAiTool(env, msg, "quiz", text);
}

async function cmdExplain(env, msg, args) {
  const fileId = photoOf(msg) || (msg.reply_to_message && photoOf(msg.reply_to_message));
  if (!fileId) return send(env, msg.chat.id, `رد على صورة واكتب /اشرح — وأنا أقولك فيها إيه.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return visionAnswer(env, msg, fileId, "اشرح اللي في الصورة بالتفصيل وبالعامية المصرية: إيه اللي فيها، ولو فيها نص اقرأه، ولو فيها حاجة تستاهل تنبيه قوله.");
}

/* --- توليد صورة --- */

async function imgStateSet(env, chatId, tgId, patch) {
  const cur = await q1(env, `SELECT * FROM ai_img WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
  const next = Object.assign({ style: "real", size: "tall" }, cur || {}, patch);
  await run(env, `INSERT INTO ai_img (chat_id, tg_id, prompt, style, size, ts) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id, tg_id) DO UPDATE SET prompt = excluded.prompt, style = excluded.style, size = excluded.size, ts = excluded.ts`,
    chatId, tgId, next.prompt || "", next.style, next.size, Date.now());
  return next;
}

function imgKb() {
  return [
    [{ text: "⬛ مربعة", callback_data: "p:img:sz:sq" }, { text: "📱 طولية", callback_data: "p:img:sz:tall" }, { text: "🖥 عرضية", callback_data: "p:img:sz:wide" }],
    [{ text: "📷 واقعي", callback_data: "p:img:st:real" }, { text: "🌸 أنمي", callback_data: "p:img:st:anime" }, { text: "🧊 3D", callback_data: "p:img:st:d3" }, { text: "🖌 زيتي", callback_data: "p:img:st:oil" }],
    [{ text: "🎨 ارسم", callback_data: "p:img:go" }],
  ];
}

async function imgPanelText(env, chatId, tgId) {
  const st = await q1(env, `SELECT * FROM ai_img WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
  const style = IMG_STYLES[(st && st.style) || "real"];
  const size = IMG_SIZES[(st && st.size) || "sq"];
  return [
    `🎨 <b>تخيّل صورة</b>`, LINE,
    `الوصف: <i>${esc(String((st && st.prompt) || "").slice(0, 200))}</i>`,
    `النوع: ${style.label} • المقاس: ${size.label}`,
    ``,
    `غيّر اللي تحبه واضغط 🎨 ارسم.`,
  ].join("\n");
}

async function cmdImagine(env, msg, args) {
  const desc = (args || "").trim().slice(0, 600);
  if (!desc) {
    return send(env, msg.chat.id, `اكتب وصف الصورة بعد /تخيل — مثال: <code>/تخيل قطة على النيل</code>`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  return imgGenerate(env, msg.chat.id, msg.from.id, msg.message_id, desc);
}

async function cbImg(env, cb, chatId, msgId, tgId, parts) {
  const act = parts[1];
  if (act === "sz" || act === "st") await imgStateSet(env, chatId, tgId, act === "sz" ? { size: parts[2] } : { style: parts[2] });
  else if (act !== "go") return answerCb(env, cb.id);
  const st = await q1(env, `SELECT * FROM ai_img WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
  if (!st || !st.prompt) return answerCb(env, cb.id, "اكتب وصف الأول");
  await answerCb(env, cb.id, "برسم... 🎨");
  return imgGenerate(env, chatId, tgId, msgId, st.prompt);
}

/* --- صوت --- */

async function handleVoice(env, msg) {
  const v = voiceOf(msg);
  if (!v) return false;
  const q = await aiQuotaCheck(env, msg.chat.id, msg.from.id);
  if (!q.ok) { await send(env, msg.chat.id, `وصلت لحدك اليومي (${AI_DAILY_FREE}) 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {}); return true; }
  await api(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" }).catch(() => {});
  let f;
  try { f = await tgFile(env, v.id); } catch (_) { await send(env, msg.chat.id, "مش قادر أحمّل الصوت، جرّب تبعته تاني.", null, { reply_to_message_id: msg.message_id }).catch(() => {}); return true; }
  if (f.size > 24 * 1024 * 1024) { await send(env, msg.chat.id, "الصوت أكبر من الحد، قسّمه لقطعتين.", null, { reply_to_message_id: msg.message_id }).catch(() => {}); return true; }
  const t = await aiTranscribe(env, f.bytes, v.name, v.mime);
  if (!t) { await send(env, msg.chat.id, "مش قادر أسمع الصوت دلوقتي 🙏", null, { reply_to_message_id: msg.message_id }).catch(() => {}); return true; }
  await aiQuotaUse(env, msg.from.id);
  await send(env, msg.chat.id, `📝 <b>سمعت:</b>\n${esc(t).slice(0, 1500)}`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const system = await aiSystemFor(env, msg.chat.id, msg.from.id);
  const res = await aiComplete(env, { system, messages: [{ role: "user", content: t.slice(0, 1500) }] });
  if (res) await send(env, msg.chat.id, esc(res.text).slice(0, 3500), null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}

/* --- ملفات --- */

async function handleDoc(env, msg) {
  const d = docOf(msg);
  if (!d) return false;
  const wants = /^\/(لخص|ملخص|talkh)/i.test(String(msg.caption || "").trim()) || msg.chat.type === "private";
  if (!wants) return false;
  const q = await aiQuotaCheck(env, msg.chat.id, msg.from.id);
  if (!q.ok) { await send(env, msg.chat.id, `وصلت لحدك اليومي (${AI_DAILY_FREE}) 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {}); return true; }
  await api(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" }).catch(() => {});
  let f;
  try { f = await tgFile(env, d.id); } catch (_) { await send(env, msg.chat.id, "مش قادر أحمّل الملف.", null, { reply_to_message_id: msg.message_id }).catch(() => {}); return true; }
  if (f.size > 18 * 1024 * 1024) { await send(env, msg.chat.id, "الملف كبير أوي، ابعته أصغر.", null, { reply_to_message_id: msg.message_id }).catch(() => {}); return true; }
  const plain = await docText(env, f.bytes, d.mime, d.name).catch(() => null);
  let out = null;
  if (plain) {
    const system = await aiSystemFor(env, msg.chat.id, msg.from.id);
    const res = await aiComplete(env, { system, messages: [{ role: "user", content: `لخّص الملف ده في نقاط واضحة بالعربي:\n\n${plain.slice(0, 20000)}` }] });
    out = res && res.text;
  } else {
    out = await aiDocSummary(env, f.bytes, d.mime || "application/pdf", d.name, "لخّص الملف ده في نقاط واضحة بالعربي.");
  }
  if (!out) { await send(env, msg.chat.id, "مش قادر أقرأ الملف ده 🙏 (بشتغل مع PDF وWord وtxt)", null, { reply_to_message_id: msg.message_id }).catch(() => {}); return true; }
  await aiQuotaUse(env, msg.from.id);
  await send(env, msg.chat.id, esc(out).slice(0, 3800), null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}


/* ================= إعدادات الذكاء للجروب + ميزات الجروب ================= */

async function aiGroupGet(env, chatId) {
  const row = await q1(env, `SELECT * FROM ai_group WHERE chat_id = ?`, chatId);
  return row || { chat_id: chatId, enabled: 1, welcome_ai: 0, filter_ai: 0, autotranslate: 0, log_on: 0, model_mode: "auto" };
}
async function aiGroupSet(env, chatId, patch) {
  const cur = await aiGroupGet(env, chatId);
  const n = Object.assign({}, cur, patch);
  await run(env, `INSERT INTO ai_group (chat_id, enabled, welcome_ai, filter_ai, autotranslate, log_on, model_mode, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET enabled = excluded.enabled, welcome_ai = excluded.welcome_ai,
      filter_ai = excluded.filter_ai, autotranslate = excluded.autotranslate, log_on = excluded.log_on, model_mode = excluded.model_mode, updated_at = excluded.updated_at`,
    chatId, n.enabled ? 1 : 0, n.welcome_ai ? 1 : 0, n.filter_ai ? 1 : 0, n.autotranslate ? 1 : 0, n.log_on ? 1 : 0, n.model_mode || "auto", Date.now());
  return n;
}

function modelSet(mode) {
  if (mode === "fast") return { gemini: ["gemini-3.1-flash-lite"], groq: ["openai/gpt-oss-20b"] };
  if (mode === "smart") return { gemini: ["gemini-3.8-flash"], groq: ["openai/gpt-oss-120b"] };
  if (mode === "code") return { gemini: ["gemini-3.8-flash"], groq: ["openai/gpt-oss-120b"] };
  return null;
}

/* --- تسجيل رسايل الجروب لخصلة "ماذا فاتني" --- */
const MSGLOG_KEEP_MS = 36 * 3600 * 1000;      // كلام الجروب: 36 ساعة وبس
const AIMEM_KEEP_MS = 30 * 24 * 3600 * 1000;  // ذاكرة الذكاء: 30 يوم

async function logMsg(env, msg) {
  if (msg.chat.type === "private") return;
  const g = await aiGroupGet(env, msg.chat.id).catch(() => null);
  if (!g || !g.log_on) return;   // مقفول افتراضيًا — الأدمن اللي بيشغّله
  const t = String(msg.text || "").trim();
  if (!t || t.startsWith("/") || t.length < 2) return;
  await run(env, `INSERT OR IGNORE INTO msglog (chat_id, message_id, tg_id, name, text, ts) VALUES (?, ?, ?, ?, ?, ?)`,
    msg.chat.id, msg.message_id, msg.from.id, String(msg.from.first_name || "").slice(0, 40), t.slice(0, 500), Date.now());
}

// مسح دوري مضمون: بيتشغّل مع أول رسالة تقريبًا كل 10 مرات، وبيمسح بجدول زمني ثابت
async function dataSweep(env) {
  const now = Date.now();
  const oldDay = new Date(now - 7 * 24 * 3600 * 1000 + 2 * 3600 * 1000).toISOString().slice(0, 10);
  await run(env, `DELETE FROM msglog WHERE ts < ?`, now - MSGLOG_KEEP_MS).catch(() => {});
  await run(env, `DELETE FROM ai_mem WHERE ts < ?`, now - AIMEM_KEEP_MS).catch(() => {});
  await run(env, `DELETE FROM ai_log WHERE ts < ?`, now - AIMEM_KEEP_MS).catch(() => {});
  await run(env, `DELETE FROM ai_quota WHERE day < ?`, oldDay).catch(() => {});
}

async function cmdCatchup(env, msg, args) {
  if (msg.chat.type === "private") {
    return send(env, msg.chat.id, `«ماذا فاتني» بيشتغل جوه الجروب بس.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  const cfg = await aiGroupGet(env, msg.chat.id).catch(() => null);
  if (!cfg || !cfg.log_on) {
    return send(env, msg.chat.id, `«ماذا فاتني» مقفول 🔒 — الأدمن يشغّله من: إعدادات الجروب ← تسجيل الرسايل.`,
      null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  const rows = await (env.DB ? env.DB.prepare(`SELECT name, text, ts FROM msglog WHERE chat_id = ? ORDER BY message_id DESC LIMIT 80`)
    .bind(msg.chat.id).all() : { results: [] });
  const list = ((rows && rows.results) || []).reverse();
  if (list.length < 5) return send(env, msg.chat.id, `لسه مفيش كلام كفاية 🙃`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const q = await aiQuotaCheck(env, msg.chat.id, msg.from.id);
  if (!q.ok) return send(env, msg.chat.id, `وصلت لحدك اليومي (${AI_DAILY_FREE}) 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const body = list.map((x) => `${x.name}: ${x.text}`).join("\n").slice(-6000);
  await api(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" }).catch(() => {});
  const res = await aiComplete(env, {
    system: PERSONA + "\n\nانت بتلخص كلام جروب. اكتب خلاصة قصيرة (5-8 سطور) بنقاط: مين قال إيه، وأهم حاجة محتاجة رد.",
    messages: [{ role: "user", content: `الكلام اللي فات في الجروب:\n\n${body}` }],
  });
  if (!res) return send(env, msg.chat.id, `مش قادر ألخص دلوقتي 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  await aiQuotaUse(env, msg.from.id);
  return send(env, msg.chat.id, `📌 <b>ماذا فاتني</b>\n${LINE}\n${esc(res.text).slice(0, 3600)}`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

/* --- ترحيب ذكي --- */
async function aiWelcome(env, chatId, name) {
  const g = await aiGroupGet(env, chatId);
  if (!g.welcome_ai) return null;
  const res = await aiComplete(env, {
    system: PERSONA + "\n\nاكتب ترحيب قصير (سطرين بالكتير) لعضو جديد في جروب تيليجرام. مصري، دافي، فيه اسمه، ومش فيه وعود ولا معلومات.",
    messages: [{ role: "user", content: `العضو الجديد اسمه: ${name}` }],
  });
  return res ? res.text.slice(0, 400) : null;
}

/* --- فلتر ذكي --- */
const SUSPICIOUS = [/https?:\/\//i, /t\.me\//i, /(.)\1{6,}/, /\b(ربح|استثمار|كسب|جنس|سكس|هاك|اختراق)\b/i];

/* ---- 8 ديسمبر: فلتر الذكاء الاصطناعي اللي كان بيمسح رسايل اتشال ---- */
async function aiFilterCheck(env, msg, grp) {
  return false;
}

/* --- ترجمة تلقائية --- */
async function autoTranslate(env, msg) {
  const g = await aiGroupGet(env, msg.chat.id);
  if (!g.autotranslate) return false;
  const t = String(msg.text || "").trim();
  if (t.length < 12 || t.startsWith("/")) return false;
  const arabic = (t.match(/[\u0600-\u06FF]/g) || []).length;
  const latin = (t.match(/[A-Za-z]/g) || []).length;
  if (arabic > latin) return false;   // عربي أصلاً
  if (latin < 8) return false;
  const res = await aiComplete(env, {
    system: "ترجم لأقرب معنى بالعربي المصري المبسط. اكتب الترجمة بس، من غير أي كلام زيادة.",
    messages: [{ role: "user", content: t.slice(0, 600) }],
  });
  if (!res) return false;
  await send(env, msg.chat.id, `🌐 <b>ترجمة:</b>\n${esc(res.text).slice(0, 900)}`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}

/* --- بحث --- */
async function wikiSearch(env, q) {
  const url = `https://ar.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&format=json&srlimit=3&utf8=1`;
  const r = await withTimeout(fetch(url, { headers: { "user-agent": "MoFaragBot/2.0 (telegram bot)" } }), 12000);
  if (!r.ok) return null;
  const d = await r.json();
  const hits = (d && d.query && d.query.search) || [];
  if (!hits.length) return null;
  const out = [];
  for (const h of hits.slice(0, 3)) {
    const title = h.title;
    const s = await withTimeout(fetch(`https://ar.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`, {
      headers: { "user-agent": "MoFaragBot/2.0 (telegram bot)" },
    }), 12000).catch(() => null);
    let ext = "";
    if (s && s.ok) { const j = await s.json().catch(() => null); ext = (j && j.extract) || ""; }
    out.push({ title, extract: ext || String(h.snippet || "").replace(/<[^>]+>/g, ""), url: `https://ar.wikipedia.org/wiki/${encodeURIComponent(title)}` });
  }
  return out;
}

async function cmdSearch(env, msg, args) {
  const q = (args || "").trim();
  if (!q) return send(env, msg.chat.id, `اكتب /بحث وبعدها اللي عايز تبحث عنه.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const quota = await aiQuotaCheck(env, msg.chat.id, msg.from.id);
  if (!quota.ok) return send(env, msg.chat.id, `وصلت لحدك اليومي (${AI_DAILY_FREE}) 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  await api(env, "sendChatAction", { chat_id: msg.chat.id, action: "typing" }).catch(() => {});
  const hits = await wikiSearch(env, q);
  if (!hits) return send(env, msg.chat.id, `مفيش نتايج واضحة عن "${esc(q)}" 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const ctx = hits.map((h, i) => `[${i + 1}] ${h.title}: ${h.extract}`).join("\n\n").slice(0, 4000);
  const res = await aiComplete(env, {
    system: PERSONA + "\n\nجاوب من المعلومات دي بس، واذكر رقم المصدر بين قوسين زي (1). لو المعلومات مش كفاية قول كده.",
    messages: [{ role: "user", content: `السؤال: ${q}\n\nالمعلومات:\n${ctx}` }],
  });
  await aiQuotaUse(env, msg.from.id);
  const body = res ? res.text : hits.map((h) => `${h.title}: ${h.extract.slice(0, 200)}`).join("\n\n");
  const src = hits.map((h, i) => `[${i + 1}] ${h.title}`).join(" • ");
  return send(env, msg.chat.id, `${esc(body).slice(0, 3200)}\n\n📚 <i>المصادر: ${esc(src)} (ويكيبيديا)</i>`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

/* --- تصدير --- */
async function cmdExport(env, msg) {
  if (env.DEBUG_OUT === "1" && env.DB) run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, msg.chat.id, "EXPORT start").catch(() => {});
  let rows = { results: [] };
  try {
    if (env.DB) rows = await env.DB.prepare(`SELECT role, content, ts FROM ai_mem WHERE chat_id = ? AND tg_id = ? ORDER BY id`)
      .bind(msg.chat.id, msg.from.id).all();
  } catch (e) {
    if (env.DEBUG_OUT === "1" && env.DB) run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, msg.chat.id, "EXPORT db-err " + String((e && e.message) || e)).catch(() => {});
    return send(env, msg.chat.id, `مفيش محادثة محفوظة أصدّرها.`);
  }
  const list = (rows && rows.results) || [];
  if (env.DEBUG_OUT === "1" && env.DB) run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, msg.chat.id, "EXPORT rows " + list.length).catch(() => {});
  if (!list.length) return send(env, msg.chat.id, `مفيش محادثة محفوظة أصدّرها.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const txt = list.map((x) => `${x.role === "assistant" ? "البوت" : "أنا"}: ${x.content}`).join("\n\n");
  const body = `محادثة ${title(env)}\n${new Date().toISOString().slice(0, 10)}\n\n${txt}`;
  try {
    await apiUpload(env, "sendDocument", { chat_id: msg.chat.id, caption: "📄 المحادثة بتاعتك" },
      "document", new TextEncoder().encode(body), "chat.txt", "text/plain");
  } catch (e) {
    const m = String((e && e.message) || e).slice(0, 300);
    await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, msg.from.id, "export", m).catch(() => {});
    return send(env, msg.chat.id, `مش قادر أطلع الملف دلوقتي 🙏 جرّب تاني.`);
  }
  return;
}

/* --- لوحة إعدادات الذكاء في الجروب --- */
async function cmdAiSettings(env, msg) {
  const g = await isStaff(env, msg.chat.id, msg.from.id);
  if (!g) return send(env, msg.chat.id, `الإعدادات دي للأدمنز بس 🙂`).catch(() => {});
  const s = await aiGroupGet(env, msg.chat.id);
  return send(env, msg.chat.id, aiSettingsText(s), aiSettingsKb(s));
}
function aiSettingsText(s) {
  return [
    `🎛 <b>إعدادات الذكاء في الجروب</b>`, LINE,
    `الذكاء: ${s.enabled ? "شغال ✅" : "مقفول ⛔"}`,
    `ترحيب ذكي: ${s.welcome_ai ? "شغال ✅" : "مقفول"}`,
    `فلتر ذكي: ${s.filter_ai ? "شغال ✅" : "مقفول"}`,
    `ترجمة تلقائية: ${s.autotranslate ? "شغالة ✅" : "مقفولة"}`,
    `تسجيل الرسايل: ${s.log_on ? "شغال ✅ (آخر 36 ساعة)" : "مقفول ⛔"}`,
    `النموذج: ${({ auto: "تلقائي", fast: "سريع", smart: "فائق الذكاء", code: "للبرمجة" })[s.model_mode] || "تلقائي"}`,
  ].join("\n");
}
function aiSettingsKb(s) {
  const t = (v) => (v ? "✅ " : "⛔ ") ;
  return [
    [{ text: t(s.enabled) + "الذكاء", callback_data: "p:aig:enabled" }, { text: t(s.welcome_ai) + "ترحيب ذكي", callback_data: "p:aig:welcome" }],
    [{ text: t(s.filter_ai) + "فلتر ذكي", callback_data: "p:aig:filter" }, { text: t(s.autotranslate) + "ترجمة تلقائية", callback_data: "p:aig:tr" }],
    [{ text: t(s.log_on) + "تسجيل الرسايل", callback_data: "p:aig:log" }],
    [{ text: "⚡ سريع", callback_data: "p:aig:m:fast" }, { text: "🧠 ذكي", callback_data: "p:aig:m:smart" }, { text: "💻 برمجة", callback_data: "p:aig:m:code" }],
  ];
}
async function cbAiGroup(env, cb, chatId, msgId, tgId, parts) {
  const staff = await isStaff(env, chatId, tgId);
  await answerCb(env, cb.id);
  if (!staff) return edit(env, chatId, msgId, `الإعدادات دي للأدمنز بس 🙂`);
  const what = parts[1];
  const cur = await aiGroupGet(env, chatId);
  if (what === "m") {
    const n = await aiGroupSet(env, chatId, { model_mode: parts[2] });
    return edit(env, chatId, msgId, aiSettingsText(n), aiSettingsKb(n));
  }
  const map = { enabled: "enabled", welcome: "welcome_ai", filter: "filter_ai", tr: "autotranslate", log: "log_on" };
  const key = map[what];
  if (!key) return;
  const n = await aiGroupSet(env, chatId, { [key]: cur[key] ? 0 : 1 });
  return edit(env, chatId, msgId, aiSettingsText(n), aiSettingsKb(n));
}

/* ================= الألعاب ================= */

const GAME_TTL = 15 * 60 * 1000;
const TRIVIA_TIME = 45;

async function gameGet(env, chatId) {
  const row = await q1(env, `SELECT kind, state, msg_id, updated_at FROM games WHERE chat_id = ?`, chatId);
  if (!row) return null;
  if (Date.now() - Number(row.updated_at) > GAME_TTL) { await gameEnd(env, chatId); return null; }
  let st = {};
  try { st = JSON.parse(row.state); } catch (_) { st = {}; }
  return { kind: row.kind, st, msgId: row.msg_id };
}

async function gameSave(env, chatId, kind, st, msgId) {
  const now = Date.now();
  await run(env, `INSERT INTO games (chat_id, kind, state, msg_id, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET kind = excluded.kind, state = excluded.state,
      msg_id = COALESCE(excluded.msg_id, games.msg_id), updated_at = excluded.updated_at`,
    chatId, kind, JSON.stringify(st), msgId || null, now, now);
}

async function gameEnd(env, chatId) { await run(env, `DELETE FROM games WHERE chat_id = ?`, chatId); }

// تعديل رسالة اللعبة، ولو مفيش رسالة متسجلة (ألعاب بدأت قبل الإصلاح) بنبعت جديدة
async function gameEdit(env, chatId, msgId, text, kb) {
  if (msgId) {
    try { return await edit(env, chatId, msgId, text, kb); } catch (_) {}
  }
  const r = await send(env, chatId, text, kb).catch(() => null);
  const newId = r && r.message_id;
  if (newId) await run(env, `UPDATE games SET msg_id = ? WHERE chat_id = ?`, newId, chatId).catch(() => {});
  return r;
}

const GAME_POINTS = { trivia: 10, guess: 10, rps: 10, xo: 10, dice: 10 };
// سلّم نقاط لكل لعبة: الأصعب بياخد أكتر (من 10 لـ 100)
const TRIVIA_PTS = { easy: 20, medium: 50, hard: 100 };
async function winAdd(env, chatId, tgId, kind, win, custom) {
  const pts = win ? (custom || GAME_POINTS[kind] || 10) : 0;
  if (pts) await addPoints(env, chatId, tgId, pts).catch(() => {});
  await run(env, `INSERT INTO wins (chat_id, tg_id, kind, wins, played) VALUES (?, ?, ?, ?, 1)
    ON CONFLICT(chat_id, tg_id, kind) DO UPDATE SET
      wins = wins + ?, played = played + 1, updated_at = datetime('now')`,
    chatId, tgId, kind, win ? 1 : 0, win ? 1 : 0);
  return pts;
}

// سطر النقاط اللي بيظهر بعد كل إجابة
async function pointsLine(env, chatId, tgId, pts) {
  if (!pts) return "";
  const w = await walletOf(env, chatId, tgId).catch(() => null);
  return `💰 كسبت <b>+${pts}</b> نقطة · مجموعك: <b>${nf((w && w.points) || 0)}</b>`;
}

async function gameBusy(env, chatId, msg) {
  const g = await gameGet(env, chatId);
  if (!g) return false;
  if (g.kind === "rps" && !((g.st || {}).rounds)) { await gameEnd(env, chatId); return false; }
  await send(env, chatId, `في لعبة شغالة 🎮 اقفلها الأول بكلمة إنهاء.`, null,
    { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}

/* ---------- تريفيا ---------- */

const TRIVIA_CATS = ["دين", "تاريخ", "كورة", "علوم", "عام"];

function triviaCat(args) {
  const a = (args || "").trim();
  for (const c of TRIVIA_CATS) if (a.includes(c)) return c;
  return "";
}

const TRIVIA_DIFF = { easy: "سهل", medium: "متوسط", hard: "صعب" };

function triviaCatKb() {
  return [
    [{ text: "🕌 دين", callback_data: "p:trvc:دين" }, { text: "📜 تاريخ", callback_data: "p:trvc:تاريخ" }],
    [{ text: "⚽ كورة", callback_data: "p:trvc:كورة" }, { text: "🔬 علوم", callback_data: "p:trvc:علوم" }],
    [{ text: "🌍 عام", callback_data: "p:trvc:عام" }, { text: "🎲 من كل الفئات", callback_data: "p:trvc:-" }],
    [{ text: "⏹ إلغاء", callback_data: "p:end" }],
  ];
}

function triviaDiffKb(cat) {
  const c = cat || "-";
  return [
    [{ text: "سهل 🙂", callback_data: `p:trvd:${c}:easy` }, { text: "متوسط 🤔", callback_data: `p:trvd:${c}:medium` }],
    [{ text: "صعب 🔥", callback_data: `p:trvd:${c}:hard` }, { text: "كل المستويات", callback_data: `p:trvd:${c}:-` }],
    [{ text: "⏹ إلغاء", callback_data: "p:end" }],
  ];
}

function triviaView(st, row) {
  const left = Math.max(0, TRIVIA_TIME - Math.floor((Date.now() - (st.asked || Date.now())) / 1000));
  const dl = TRIVIA_DIFF[st.diff] ? `  ·  ${TRIVIA_DIFF[st.diff]}` : "";
  const note = st.restarted ? "\n<i>خلصت كل أسئلة الفئة دي — بدأنا من الأول.</i>"
    : st.fallback ? "\n<i>مفيش أسئلة بالمستوى ده في الفئة، جبتلك من كل المستويات.</i>" : "";
  const text = [
    `<b>سؤال ${esc(st.cat || st.pickedCat || "من كل الفئات")}</b>${dl}  ·  الجولة ${st.round}  ·  ${left} ثانية${note}`,
    LINE,
    esc(row.q),
    ``,
    `<i>الإجابة الصح = +${TRIVIA_PTS[st.diff] || 40} نقاط</i>`,
  ].join("\n");
  const kb = [
    [{ text: "1️⃣ " + row.o1, callback_data: "p:trv:0" }, { text: "2️⃣ " + row.o2, callback_data: "p:trv:1" }],
    [{ text: "3️⃣ " + row.o3, callback_data: "p:trv:2" }, { text: "4️⃣ " + row.o4, callback_data: "p:trv:3" }],
    [{ text: "⏹ إنهاء", callback_data: "p:end" }],
  ];
  return { text, kb };
}

async function triviaPick(env, cat, diff, uid) {
  const unseen = (d) => q1(env, `SELECT * FROM trivia
      WHERE (? = '' OR cat = ?) AND (? = '' OR diff = ?)
        AND id NOT IN (SELECT qid FROM trivia_seen WHERE tg_id = ?)
      ORDER BY random() LIMIT 1`, cat, cat, d, d, uid);
  const anyRow = (d) => q1(env, `SELECT * FROM trivia WHERE (? = '' OR cat = ?) AND (? = '' OR diff = ?) ORDER BY random() LIMIT 1`, cat, cat, d, d);

  let row = await unseen(diff);
  if (row) return { row, restarted: false, fallback: false };
  if (diff) {
    const exists = await anyRow(diff);
    if (!exists) {
      row = await unseen("");
      if (row) return { row, restarted: false, fallback: true };
    } else {
      await run(env, `DELETE FROM trivia_seen WHERE tg_id = ?`, uid);
      row = await anyRow(diff);
      if (row) return { row, restarted: true, fallback: false };
    }
  } else {
    await run(env, `DELETE FROM trivia_seen WHERE tg_id = ?`, uid);
    row = await anyRow("");
    if (row) return { row, restarted: true, fallback: false };
  }
  return { row: null };
}

async function triviaNext(env, chatId, st, tgId) {
  const uid = tgId || 0;
  st.restarted = false; st.fallback = false;
  // في وضع "كل الفئات" بنختار الفئة الأول بالتساوي، عشان الفئة الكبيرة متبلعش الباقي
  const cats = st.cat ? [st.cat] : [...TRIVIA_CATS].sort(() => Math.random() - 0.5);
  for (const c of cats) {
    const r = await triviaPick(env, c, st.diff || "", uid);
    if (!r.row) continue;
    st.pickedCat = c;
    st.restarted = r.restarted; st.fallback = r.fallback;
    if (r.fallback) st.diff = "";
    const row = r.row;
    st.qid = row.id; st.correct = row.correct; st.opts = [row.o1, row.o2, row.o3, row.o4];
    st.q = row.q; st.asked = Date.now();
    await run(env, `INSERT OR IGNORE INTO trivia_seen (tg_id, qid, cat, ts) VALUES (?, ?, ?, ?)`, uid, row.id, row.cat || "", Date.now()).catch(() => {});
    return triviaView(st, row);
  }
  return null;
}

async function startTriviaInto(env, chatId, msgId, tgId, cat, diff) {
  const st = { cat: cat || "", diff: diff || "", score: 0, round: 1, right: 0 };
  const view = await triviaNext(env, chatId, st, tgId);
  if (!view) return send(env, chatId, "مفيش أسئلة متاحة دلوقتي.");
  await gameSave(env, chatId, "trivia", st, msgId);
  return edit(env, chatId, msgId, view.text, view.kb).catch(() => {});
}

async function cmdTrivia(env, msg, args) {
  if (await gameBusy(env, msg.chat.id, msg)) return;
  const cat = triviaCat(args);
  if (!cat) {
    return send(env, msg.chat.id,
      [`<b>تريفيا</b> 🎯`, LINE, `مكتبة كبيرة من الأسئلة. اختار الفئة اللي تحبها:`].join("\n"),
      triviaCatKb(), { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  const st = { cat, diff: "", score: 0, round: 1, right: 0 };
  const view = await triviaNext(env, msg.chat.id, st, msg.from && msg.from.id);
  if (!view) return send(env, msg.chat.id, "مفيش أسئلة متاحة دلوقتي.");
  let mid = null;
  try { const r = await send(env, msg.chat.id, view.text, view.kb); mid = r && r.message_id; } catch (_) {}
  await gameSave(env, msg.chat.id, "trivia", st, mid);
}

async function cbTrivia(env, cb, chatId, msgId, tgId, parts) {
  const g = await gameGet(env, chatId);
  if (!g || g.kind !== "trivia") { await answerCb(env, cb.id, "اللعبة دي خلصت"); return; }
  const st = g.st;

  if (parts[1] === "next") {
    st.round = (st.round || 1) + 1;
    const view = await triviaNext(env, chatId, st, tgId);
    if (!view) return answerCb(env, cb.id, "مفيش أسئلة");
    await gameSave(env, chatId, "trivia", st, msgId);
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, view.text, view.kb);
  }

  const idx = Number(parts[1]);
  if (!Number.isInteger(idx) || idx < 0 || idx > 3) return answerCb(env, cb.id);
  const ok = idx === st.correct;
  const elapsed = Math.floor((Date.now() - (st.asked || Date.now())) / 1000);
  const late = elapsed > TRIVIA_TIME;
  if (ok && !late) st.right = (st.right || 0) + 1;
  const pts = (ok && !late) ? await winAdd(env, chatId, tgId, "trivia", true, TRIVIA_PTS[st.diff] || 40) : 0;

  const head = late ? `⏱ الوقت خلص (${elapsed} ثانية) — مفيش نقاط` : ok ? `✅ صح يا ${esc(cb.from.first_name || "صاحبي")}` : `❌ غلط — الصح: <b>${esc((st.opts || [])[st.correct] || "")}</b>`;
  const lines = [head, LINE];
  if (pts) lines.push(await pointsLine(env, chatId, tgId, pts));
  else if (!ok) lines.push(`<i>الإجابة الصح اتكتبت فوق — السؤال اللي جاي في السكة.</i>`);
  lines.push(``, `نتيجتك: ${st.right || 0} من ${st.round || 1}`);
  const text = lines.join("\n");
  const kb = [
    [{ text: "سؤال تاني ▶", callback_data: "p:trv:next" }],
    [{ text: "⏹ إنهاء", callback_data: "p:end" }],
  ];
  await gameSave(env, chatId, "trivia", st, msgId);
  await answerCb(env, cb.id, ok ? "صح ✅" : "غلط ❌");
  return edit(env, chatId, msgId, text, kb);
}

/* ---------- النرد ---------- */

const DICE = ["⚀", "⚁", "⚂", "⚃", "⚄", "⚅"];
const roll = () => 1 + Math.floor(Math.random() * 6);

async function cmdDice(env, msg) {
  const rival = msg.reply_to_message && msg.reply_to_message.from;
  const a = roll(), b = roll();
  if (rival && !rival.is_bot) {
    const text = [
      `<b>تحدي نرد</b> 🎲`,
      LINE,
      `${esc(msg.from.first_name)} ${DICE[a - 1]} ${a}`,
      `${esc(rival.first_name)} ${DICE[b - 1]} ${b}`,
      LINE,
      a === b ? "تعادل 🤝" : a > b ? `كسب ${esc(msg.from.first_name)} 🏆` : `كسب ${esc(rival.first_name)} 🏆`,
    ].join("\n");
    if (a !== b) {
      const winnerId = a > b ? msg.from.id : rival.id;
      const pts = await winAdd(env, msg.chat.id, winnerId, "dice", true);
      const pl = await pointsLine(env, msg.chat.id, winnerId, pts);
      if (pl) text += "\n" + pl;
    }
    return send(env, msg.chat.id, text, null, { reply_to_message_id: msg.message_id });
  }
  const text = [
    `<b>رمية نرد</b> 🎲`,
    LINE,
    `${DICE[a - 1]} ${DICE[b - 1]}`,
    `المجموع: <b>${a + b}</b>`,
  ].join("\n");
  return send(env, msg.chat.id, text, null, { reply_to_message_id: msg.message_id });
}

/* ---------- حجر ورقة مقص ---------- */

const RPS = ["✊ حجر", "✋ ورقة", "✌️ مقص"];
// 0=حجر 1=ورقة 2=مقص — حجر بيكسر مقص، مقص بيقص ورقة، ورقة بتلف حجر
const RPS_WIN = { 0: 2, 2: 1, 1: 0 };

async function cmdRps(env, msg) {
  if (await gameBusy(env, msg.chat.id, msg)) return;
  const st = { rounds: 0, wins: 0 };
  const kb = [
    RPS.map((t, i) => ({ text: t, callback_data: `p:rps:${i}` })),
    [{ text: "⏹ إنهاء", callback_data: "p:end" }],
  ];
  const text = [`<b>حجر ورقة مقص</b> ✊✋✌️`, LINE, `اختار دلوقتي.`, ``, `<i>كل جولة تكسبها = +${GAME_POINTS.rps} نقاط</i>`].join("\n");
  let mid = null;
  try { const r = await send(env, msg.chat.id, text, kb); mid = r && r.message_id; } catch (_) {}
  await gameSave(env, msg.chat.id, "rps", st, mid);
}

async function cbRps(env, cb, chatId, msgId, tgId, parts) {
  const g = await gameGet(env, chatId);
  if (!g || g.kind !== "rps") { await answerCb(env, cb.id, "اللعبة دي خلصت"); return; }
  const st = g.st;
  const you = Number(parts[1]);
  const bot = Math.floor(Math.random() * 3);
  let res, pts = 0;
  if (you === bot) res = "تعادل 🤝";
  else if (RPS_WIN[you] === bot) { res = "كسبت 🏆"; st.wins = (st.wins || 0) + 1; pts = await winAdd(env, chatId, tgId, "rps", true); }
  else res = "كسبت أنا 😎 — جرّب تاني";
  st.rounds = (st.rounds || 0) + 1;
  const lines = [
    `<b>حجر ورقة مقص</b>`,
    LINE,
    `انت: ${RPS[you]}`,
    `أنا: ${RPS[bot]}`,
    LINE,
    res,
  ];
  if (pts) lines.push(await pointsLine(env, chatId, tgId, pts));
  lines.push(`نتيجتك: ${st.wins} من ${st.rounds}`);
  const text = lines.join("\n");
  const kb = [
    RPS.map((t, i) => ({ text: t, callback_data: `p:rps:${i}` })),
    [{ text: "⏹ إنهاء", callback_data: "p:end" }],
  ];
  await gameSave(env, chatId, "rps", st, msgId);
  await answerCb(env, cb.id, res);
  return edit(env, chatId, msgId, text, kb);
}

/* ---------- إكس أو ---------- */

const XO_WINS = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];

function xoWinnerOf(b) {
  for (const w of XO_WINS) if (b[w[0]] !== "." && b[w[0]] === b[w[1]] && b[w[1]] === b[w[2]]) return b[w[0]];
  return null;
}

// الكمبيوتر: minimax كامل — بيكسب لو يقدر، وبيسدّ لو لازم، وبينوّع بين الحركات المتساوية
function xoAiMove(bStr) {
  const b = String(bStr).split("");
  const free = [];
  for (let i = 0; i < 9; i++) if (b[i] === ".") free.push(i);
  if (!free.length) return -1;
  const val = (bb, depth, turn) => {
    const w = xoWinnerOf(bb);
    if (w === "O") return 10 - depth;
    if (w === "X") return depth - 10;
    if (bb.indexOf(".") < 0) return 0;
    let best = turn === "O" ? -Infinity : Infinity;
    for (let i = 0; i < 9; i++) {
      if (bb[i] !== ".") continue;
      bb[i] = turn;
      const v = val(bb, depth + 1, turn === "O" ? "X" : "O");
      bb[i] = ".";
      if (turn === "O") { if (v > best) best = v; } else if (v < best) best = v;
    }
    return best;
  };
  let bestScore = -Infinity, picks = [];
  for (const i of free) {
    b[i] = "O";
    const v = val(b, 0, "X");
    b[i] = ".";
    if (v > bestScore) { bestScore = v; picks = [i]; }
    else if (v === bestScore) picks.push(i);
  }
  return picks[Math.floor(Math.random() * picks.length)];
}

function xoView(st) {
  const b = st.b;
  const cell = (i) => (b[i] === "." ? "·" : b[i]);
  const kb = [[0,1,2],[3,4,5],[6,7,8]].map((row) =>
    row.map((i) => ({ text: cell(i), callback_data: `p:xo:${i}` })));
  kb.push([{ text: "⏹ إنهاء", callback_data: "p:end" }]);
  const who = st.turn === 1 ? "X" : "O";
  const head = st.ai
    ? `<b>إكس أو</b> · انت <b>X</b> · الكمبيوتر <b>O</b>`
    : `<b>إكس أو</b> · دور <b>${who}</b>`;
  const text = [
    head,
    LINE,
    st.note || (st.ai ? `دورك — اضغط على خانة.` : `اضغط على خانة. أول واحد يبدأ X.`),
  ].join("\n");
  return { text, kb };
}

async function cmdXo(env, msg) {
  if (await gameBusy(env, msg.chat.id, msg)) return;
  const priv = msg.chat.type === "private";
  const st = priv
    ? { b: ".........", turn: 1, x: msg.from.id, o: "ai", ai: true, note: "انت X والكمبيوتر O — ابدأ انت." }
    : { b: ".........", turn: 1, x: null, o: null, note: "" };
  const v = xoView(st);
  let mid = null;
  try { const r = await send(env, msg.chat.id, v.text, v.kb); mid = r && r.message_id; } catch (_) {}
  await gameSave(env, msg.chat.id, "xo", st, mid);
}

async function cbXo(env, cb, chatId, msgId, tgId, parts) {
  const g = await gameGet(env, chatId);
  if (!g || g.kind !== "xo") { await answerCb(env, cb.id, "اللعبة دي خلصت"); return; }
  const st = g.st;
  const i = Number(parts[1]);
  if (!Number.isInteger(i) || i < 0 || i > 8) return answerCb(env, cb.id);

  if (st.x === null) st.x = tgId;
  else if (st.o === null && tgId !== st.x) st.o = tgId;
  if (tgId !== st.x && tgId !== st.o) {
    return answerCb(env, cb.id, "اللعبة بين اتنين بس 👀");
  }
  const mark = tgId === st.x ? "X" : "O";
  if ((st.turn === 1 && mark !== "X") || (st.turn === 2 && mark !== "O")) {
    return answerCb(env, cb.id, "استنى دور التاني");
  }
  if (st.b[i] !== ".") return answerCb(env, cb.id, "الخانة دي مشغولة");

  const arr = st.b.split("");
  arr[i] = mark;
  st.b = arr.join("");

  const winner = XO_WINS.find((w) => arr[w[0]] !== "." && arr[w[0]] === arr[w[1]] && arr[w[1]] === arr[w[2]]);
  if (winner) {
    const pts = await winAdd(env, chatId, tgId, "xo", true);
    await gameEnd(env, chatId);
    await answerCb(env, cb.id, "كسبت 🏆");
    const lines = [`<b>إكس أو</b>`, LINE, `كسب <b>${mark}</b> 🏆  ${esc(cb.from.first_name || "")}`];
    const pl = await pointsLine(env, chatId, tgId, pts);
    if (pl) lines.push(pl);
    return edit(env, chatId, msgId, lines.join("\n"),
      [[{ text: "لعبة جديدة", callback_data: "p:xo:new" }]]);
  }
  if (!st.b.includes(".")) {
    await gameEnd(env, chatId);
    await answerCb(env, cb.id, "تعادل");
    return edit(env, chatId, msgId, [`<b>إكس أو</b>`, LINE, `تعادل 🤝`].join("\n"),
      [[{ text: "لعبة جديدة", callback_data: "p:xo:new" }]]);
  }
  if (st.ai) {
    const ai = xoAiMove(st.b);
    if (ai >= 0) {
      const a2 = st.b.split("");
      a2[ai] = "O";
      st.b = a2.join("");
      const w2 = xoWinnerOf(a2);
      if (w2 === "O") {
        await gameEnd(env, chatId);
        await answerCb(env, cb.id, "الكمبيوتر كسب 🤖");
        return edit(env, chatId, msgId,
          [`<b>إكس أو</b>`, LINE, `كسب الكمبيوتر 🤖`, ``, `<i>جرّب تاني — هتلاقيه صعب.</i>`].join("\n"),
          [[{ text: "لعبة جديدة", callback_data: "p:xo:new" }]]);
      }
      if (!st.b.includes(".")) {
        await gameEnd(env, chatId);
        await answerCb(env, cb.id, "تعادل");
        return edit(env, chatId, msgId, [`<b>إكس أو</b>`, LINE, `تعادل 🤝`].join("\n"),
          [[{ text: "لعبة جديدة", callback_data: "p:xo:new" }]]);
      }
    }
    st.turn = 1;
    const v2 = xoView(st);
    await gameSave(env, chatId, "xo", st, msgId);
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, v2.text, v2.kb);
  }
  st.turn = st.turn === 1 ? 2 : 1;
  const v = xoView(st);
  await gameSave(env, chatId, "xo", st, msgId);
  await answerCb(env, cb.id);
  return edit(env, chatId, msgId, v.text, v.kb);
}

/* ---------- ذاكرة ---------- */
const MEM_ICONS = ["🍎", "🍌", "🍇", "🍓", "🍉", "🍒"];

function memNew() {
  const deck = [...MEM_ICONS, ...MEM_ICONS].map((e) => ({ e, done: false }));
  for (let i = deck.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = deck[i]; deck[i] = deck[j]; deck[j] = t; }
  return { deck, open: [], pending: [], tries: 0, found: 0 };
}
function memView(st) {
  const shown = (c, i) => c.done || st.open.includes(i) || st.pending.includes(i);
  const kb = [];
  for (let r = 0; r < 3; r++) {
    const row = [];
    for (let c = 0; c < 4; c++) {
      const i = r * 4 + c, card = st.deck[i];
      row.push({ text: card.done ? "✅" : shown(card, i) ? card.e : "❓", callback_data: `p:mem:${i}` });
    }
    kb.push(row);
  }
  kb.push([{ text: "⏹ إنهاء", callback_data: "p:end" }]);
  const text = [
    `<b>الذاكرة</b> 🧠`, LINE,
    `اقلع كرتين متشابهتين. المحاولات: <b>${st.tries}</b> · لقيت <b>${st.found}</b> من <b>6</b>`,
    ``,
    `<i>كل ما تخلص بمحاولات أقل، نقاط أكتر.</i>`,
  ].join("\n");
  return { text, kb };
}
async function cmdMemory(env, msg) {
  if (await gameBusy(env, msg.chat.id, msg)) return;
  const st = memNew();
  const v = memView(st);
  let mid = null;
  try { const r = await send(env, msg.chat.id, v.text, v.kb); mid = r && r.message_id; } catch (_) {}
  await gameSave(env, msg.chat.id, "mem", st, mid);
}
async function cbMemory(env, cb, chatId, msgId, tgId, parts) {
  const g = await gameGet(env, chatId);
  if (!g || g.kind !== "mem") return answerCb(env, cb.id, "اللعبة دي خلصت");
  const st = g.st;
  const i = Number(parts[1]);
  if (!Number.isInteger(i) || i < 0 || i > 11) return answerCb(env, cb.id);
  if (st.pending && st.pending.length) st.pending = [];
  const card = st.deck[i];
  if (card.done) return answerCb(env, cb.id, "دي مكشوفة خلاص");
  if (st.open.includes(i)) return answerCb(env, cb.id, "مفتوحة");
  st.open.push(i);
  if (st.open.length === 2) {
    st.tries = (st.tries || 0) + 1;
    const a = st.open[0], b = st.open[1];
    if (st.deck[a].e === st.deck[b].e) { st.deck[a].done = true; st.deck[b].done = true; st.found = (st.found || 0) + 1; }
    else st.pending = [a, b];
    st.open = [];
    if (st.found === 6) {
      const pts = Math.max(10, 60 - st.tries * 5);
      await addPoints(env, chatId, tgId, pts).catch(() => {});
      await gameEnd(env, chatId);
      await answerCb(env, cb.id, "خلصتها 🎉");
      const pl = await pointsLine(env, chatId, tgId, pts).catch(() => "");
      return edit(env, chatId, msgId, [`<b>الذاكرة</b> 🧠`, LINE, `خلصتها في <b>${st.tries}</b> محاولة 🎉`, pl || ""].filter(Boolean).join("\n"),
        [[{ text: "لعبة جديدة", callback_data: "p:mem:new" }]]);
    }
  }
  const v = memView(st);
  await gameSave(env, chatId, "mem", st, msgId);
  await answerCb(env, cb.id);
  return edit(env, chatId, msgId, v.text, v.kb);
}

/* ---------- عجلة الحظ ---------- */
const WHEEL_SEG = [
  { t: "😐 5 نقاط", p: 5 }, { t: "🙂 10 نقاط", p: 10 }, { t: "🎈 20 نقطة", p: 20 },
  { t: "📦 صفر", p: 0 }, { t: "🎉 30 نقطة", p: 30 }, { t: "💎 100 نقطة", p: 100 },
  { t: "😐 5 نقاط", p: 5 }, { t: "🙂 10 نقاط", p: 10 },
];
function wheelPick() { return WHEEL_SEG[Math.floor(Math.random() * WHEEL_SEG.length)]; }
async function wheelSpin(env, chatId, tgId) {
  const seg = wheelPick();
  if (seg.p > 0) await addPoints(env, chatId, tgId, seg.p).catch(() => {});
  const w = await walletOf(env, chatId, tgId).catch(() => ({}));
  return [
    `<b>عجلة الحظ</b> 🎡`, LINE,
    `وقفت على: <b>${seg.t}</b>`,
    seg.p > 0 ? `كسبت <b>${seg.p}</b> نقطة` : `المرة الجاية تبقى أحسن`,
    `رصيدك: <b>${nf((w && w.points) || 0)}</b>`,
  ].join("\n");
}
async function cmdWheel(env, msg) {
  const chatId = msg.chat.id;
  const wait = await cooled(env, `whl:${chatId}:${msg.from.id}`, 30);
  if (wait) return xrReply(env, msg, `العجلة بتلف كل شوية — استنى ${wait} ثانية ⏳`);
  const text = await wheelSpin(env, chatId, msg.from.id);
  return send(env, chatId, text, [[{ text: "🎡 لف تاني", callback_data: "p:whl:go" }]], { reply_to_message_id: msg.message_id }).catch(() => {});
}
async function cbWheel(env, cb, chatId, msgId, tgId) {
  const wait = await cooled(env, `whl:${chatId}:${tgId}`, 30);
  if (wait) return answerCb(env, cb.id, `استنى ${wait} ثانية ⏳`);
  const text = await wheelSpin(env, chatId, tgId);
  await answerCb(env, cb.id, "بتدور...");
  return edit(env, chatId, msgId, text, [[{ text: "🎡 لف تاني", callback_data: "p:whl:go" }]]);
}

/* ---------- عدّ الإيموجي ---------- */
const COUNT_EMO = ["🍎", "⭐", "🐱", "🚗", "🌹", "⚽"];
async function cmdCountGame(env, msg) {
  if (await gameBusy(env, msg.chat.id, msg)) return;
  const emo = COUNT_EMO[Math.floor(Math.random() * COUNT_EMO.length)];
  const n = 5 + Math.floor(Math.random() * 8);
  const opts = new Set([n]);
  while (opts.size < 3) opts.add(Math.max(4, n + (Math.floor(Math.random() * 7) - 3)));
  const list = [...opts].sort(() => Math.random() - 0.5);
  const grid = [];
  for (let i = 0; i < n; i += 5) grid.push(emo.repeat(Math.min(5, n - i)));
  const text = [`<b>عدّ الإيموجي</b> 🔢`, LINE, grid.join("\n"), LINE, `كام ${emo} فوق؟`].join("\n");
  const kb = [[...list.map((v) => ({ text: String(v), callback_data: `p:cnt:${v}` }))], [{ text: "⏹ إنهاء", callback_data: "p:end" }]];
  let mid = null;
  try { const r = await send(env, msg.chat.id, text, kb); mid = r && r.message_id; } catch (_) {}
  await gameSave(env, msg.chat.id, "cnt", { ans: n, emo }, mid);
}
async function cbCount(env, cb, chatId, msgId, tgId, parts) {
  const g = await gameGet(env, chatId);
  if (!g || g.kind !== "cnt") return answerCb(env, cb.id, "اللعبة دي خلصت");
  const st = g.st;
  const num = Number(parts[1]);
  const ok = num === st.ans;
  await gameEnd(env, chatId);
  let pl = "";
  if (ok) { await addPoints(env, chatId, tgId, 10).catch(() => {}); pl = await pointsLine(env, chatId, tgId, 10).catch(() => ""); }
  await answerCb(env, cb.id, ok ? "صح ✅" : "غلط ❌");
  const text = [
    `<b>عدّ الإيموجي</b> 🔢`, LINE,
    ok ? `✅ صح — كانوا <b>${st.ans}</b>` : `❌ غلط — كانوا <b>${st.ans}</b>`,
    pl || "",
  ].filter(Boolean).join("\n");
  return edit(env, chatId, msgId, text, [[{ text: "لعبة جديدة", callback_data: "p:cnt:new" }]]);
}

/* ---------- البنك والاستثمار والسرقة وألعاب الفلوس ---------- */
const BANKS = ["🏦 البنك الأهلي المصري", "🏛 بنك مصر", "🏢 بنك القاهرة"];
const BANK_START = 100;
const INV_CD_MS = 5 * 60000;
const INV_MIN = 50;
const STEAL_CD_MS = 15 * 60000;
const STEAL_MIN = 20;
const STEAL_FINE_PCT = 0.05, STEAL_FINE_MIN = 10;

let BANK_READY = false;
async function bankInit(env) {
  if (!env.DB || BANK_READY) return;
  BANK_READY = true;
  await run(env, `CREATE TABLE IF NOT EXISTS bank (chat_id INTEGER, tg_id INTEGER, bank TEXT, opened_at INTEGER, last_inv INTEGER DEFAULT 0, last_steal INTEGER DEFAULT 0, PRIMARY KEY(chat_id, tg_id))`).catch(() => {});
}
async function bankOf(env, chatId, tgId) {
  await bankInit(env);
  return await q1(env, `SELECT * FROM bank WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
}
function bankKb() {
  const rows = BANKS.map((b, i) => [{ text: b, callback_data: `p:bnk:${i}` }]);
  rows.push([{ text: "⏹ إلغاء", callback_data: "p:bnk:x" }]);
  return rows;
}
/* تنبيه مرة واحدة بس لكل عضو: أول ما يحاول يلعب ولسه مفتحش حساب بنك */
async function nudgeOnce(env, chatId, tgId, kind) {
  const k = "nudge:" + kind + ":" + chatId + ":" + tgId;
  const r = await run(env, `INSERT INTO xkv (k, v, n, updated_at) VALUES (?, '1', 1, ?) ON CONFLICT(k) DO NOTHING`, k, Date.now());
  return !!(r && r.meta && Number(r.meta.changes) > 0);
}
async function needBank(env, msg) {
  const b = await bankOf(env, msg.chat.id, msg.from.id);
  if (b) return false;
  // أول مرة بس: سطر واحد. بعد كده مفيش تنبيه تاني لنفس العضو.
  if (await nudgeOnce(env, msg.chat.id, msg.from.id, "bank")) {
    await xrReply(env, msg, `افتح حسابك البنكي الأول وابدأ تكسب، اكتب بنك`);
  }
  return true;
}
async function openBank(env, chatId, tgId, idx) {
  const name = BANKS[idx] || BANKS[0];
  const ex = await bankOf(env, chatId, tgId);
  if (ex) return { ok: false, text: `عندك حساب في <b>${esc(ex.bank)}</b> خلاص 🙂` };
  await run(env, `INSERT INTO bank (chat_id, tg_id, bank, opened_at, last_inv, last_steal) VALUES (?, ?, ?, ?, 0, 0)`, chatId, tgId, name, Date.now()).catch(() => {});
  await addPoints(env, chatId, tgId, BANK_START);
  await xrLog(env, chatId, "bank", tgId, 0, BANK_START, "open");
  const w = await walletOf(env, chatId, tgId);
  return { ok: true, text: [
    `<b>اتفتح حسابك</b> 🎉`, LINE,
    `البنك: <b>${esc(name)}</b>`,
    `هدية الافتتاح: <b>+${BANK_START}</b>`,
    `رصيدك: <b>${nf(w.points)}</b>`,
    ``,
    `<i>استثمر كل 5 دقايق، اسرق حد كل ربع ساعة، والعب «شغل» و«حظ» و«كنز» عشان تكسب.</i>`,
  ].join("\n") };
}
async function bankPanel(env, chatId, tgId) {
  const b = await bankOf(env, chatId, tgId);
  const w = await walletOf(env, chatId, tgId);
  if (!b) return { text: [`<b>مفيش حساب لسه</b> 🏦`, LINE, `اختار بنك تفتح فيه:`].join("\n"), kb: bankKb() };
  const now = Date.now();
  const invLeft = Math.max(0, Math.ceil((INV_CD_MS - (now - (b.last_inv || 0))) / 1000));
  const stlLeft = Math.max(0, Math.ceil((STEAL_CD_MS - (now - (b.last_steal || 0))) / 1000));
  const today = await mgEarnedToday(env, chatId, tgId);
  return {
    text: [
      `<b>حسابك البنكي</b> 🏦`, LINE,
      `البنك: <b>${esc(b.bank)}</b>`,
      `الرصيد: <b>${nf(w.points)}</b> نقطة`,
      `الاستثمار: ${invLeft ? `بعد ${invLeft} ثانية` : "متاح دلوقتي ✅"}`,
      `السرقة: ${stlLeft ? `بعد ${stlLeft} ثانية` : "متاحة دلوقتي ✅"}`,
      `كسب ألعاب النهاردة: <b>${today}</b>`,
    ].join("\n"),
    kb: [[{ text: "📈 استثمر", callback_data: "p:bnk:inv" }, { text: "🔄 تحديث", callback_data: "p:bnk:me" }]],
  };
}
async function investRun(env, chatId, tgId, amount) {
  const b = await bankOf(env, chatId, tgId);
  if (!b) return { need: true };
  const now = Date.now();
  const wait = isOwner(env, tgId) ? 0 : INV_CD_MS - (now - (b.last_inv || 0));
  if (wait > 0) return { text: `الاستثمار كل 5 دقايق — استنى <b>${Math.ceil(wait / 1000)}</b> ثانية ⏳` };
  const w = await walletOf(env, chatId, tgId);
  const balB = toB(w.points);
  const minB = BigInt(INV_MIN);
  if (balB < minB) return { text: `محتاج <b>${INV_MIN}</b> نقطة على الأقل عشان تستثمر.` };
  let betB = xrBig(amount);
  if (betB <= 0n) betB = balB < 100n ? balB : 100n;
  if (betB > balB) betB = balB;
  if (betB < minB) betB = balB < minB ? balB : minB;
  if (!(await debit(env, chatId, tgId, betB, false))) return { text: `رصيدك مش كفاية.` };
  const pct = 40 + Math.floor(Math.random() * 161);                    // 40..200 → ×0.40 لـ ×2.00
  const profitB = clampB(rdiv(betB * BigInt(pct - 100), 100n));         // تقريب نص لفوق
  const backB = clampB(betB + profitB);
  if (backB > 0n) await addPoints(env, chatId, tgId, backB);
  await run(env, `UPDATE bank SET last_inv = ? WHERE chat_id = ? AND tg_id = ?`, now, chatId, tgId).catch(() => {});
  await xrLog(env, chatId, "invest", tgId, 0, Number(clampB(profitB)), "bet " + betB.toString());
  const w2 = await walletOf(env, chatId, tgId);
  return {
    text: [
      `<b>استثمار</b> ${profitB >= 0n ? "📈 <b>مكسب</b>" : "📉 <b>خسارة</b>"}`, LINE,
      `حطيت: <b>${nf(betB)}</b>`,
      `العائد: <b>×${(pct / 100).toFixed(2)}</b>`,
      profitB >= 0n ? `رجعت: <b>${nf(backB)}</b> (+${nf(profitB)})` : `رجعت: <b>${nf(backB)}</b> (${nf(profitB)})`,
      `رصيدك: <b>${nf(w2.points)}</b>`,
    ].join("\n"),
  };
}
async function bankPrivate(env, chatId, tgId) {
  await bankInit(env);
  const rows = await qa(env, `SELECT chat_id, bank, last_inv, last_steal FROM bank WHERE tg_id = ? ORDER BY opened_at DESC LIMIT 6`, tgId).catch(() => []);
  if (!rows.length) {
    return { text: [`<b>مفيش حساب لسه</b> 🏦`, LINE, `اختار بنك تفتح فيه حسابك:`, ``, `<i>هدية الافتتاح: +${BANK_START} نقطة مرة واحدة.</i>`].join("\n"), kb: bankKb() };
  }
  const lines = [`<b>حساباتك البنكية</b> 🏦`, LINE];
  for (const r of rows) {
    const g = r.chat_id === chatId ? null : await q1(env, `SELECT title FROM groups WHERE chat_id = ?`, r.chat_id).catch(() => null);
    const w = await walletOf(env, r.chat_id, tgId);
    const now = Date.now();
    const invLeft = Math.max(0, Math.ceil((INV_CD_MS - (now - (r.last_inv || 0))) / 1000));
    const stlLeft = Math.max(0, Math.ceil((STEAL_CD_MS - (now - (r.last_steal || 0))) / 1000));
    lines.push(``, `<b>${esc(r.bank)}</b> — ${r.chat_id === chatId ? "الحساب الشخصي" : esc((g && g.title) || "جروب " + r.chat_id)}`);
    lines.push(`الرصيد: <b>${nf(w.points)}</b>`);
    lines.push(`استثمار: ${invLeft ? invLeft + " ثانية" : "متاح ✅"} · سرقة: ${stlLeft ? stlLeft + " ثانية" : "متاحة ✅"}`);
  }
  lines.push(``, `<i>اللعب والاستثمار والسرقة جوه الجروب — وهنا بتشوف حساباتك كلها.</i>`);
  return { text: lines.join("\n"), kb: [[{ text: "🔄 تحديث", callback_data: "p:bnk:me" }]] };
}
async function cmdBank(env, msg) {
  if (msg.chat.type === "private") {
    const p = await bankPrivate(env, msg.chat.id, msg.from.id);
    return xrReply(env, msg, p.text, p.kb);
  }
  const p = await bankPanel(env, msg.chat.id, msg.from.id);
  return xrReply(env, msg, p.text, p.kb);
}
async function cmdInvest(env, msg, args) {
  if (xrGroupOnly(env, msg)) return;
  const chatId = msg.chat.id, tgId = msg.from.id;
  if (await needBank(env, msg)) return;
  const r = await investRun(env, chatId, tgId, xrNum(args));
  return xrReply(env, msg, r.text, [[{ text: "📈 استثمر تاني", callback_data: "p:bnk:inv" }, { text: "🏦 حسابي", callback_data: "p:bnk:me" }]]);
}
async function cmdSteal(env, msg) {
  if (xrGroupOnly(env, msg)) return;
  const chatId = msg.chat.id, tgId = msg.from.id;
  if (await needBank(env, msg)) return;
  const tgt = await duelTarget(env, msg);
  if (!tgt || tgt.unknown) return xrReply(env, msg, `رد على رسالة العضو اللي عايز تسرقه واكتب «سرقه».`);
  if (tgt.id === tgId) return xrReply(env, msg, `مش هتسرق نفسك 🙂`);
  const b = await bankOf(env, chatId, tgId);
  const wait = isOwner(env, tgId) ? 0 : STEAL_CD_MS - (Date.now() - (b.last_steal || 0));
  if (wait > 0) return xrReply(env, msg, `السرقة مرة كل ربع ساعة — استنى <b>${Math.ceil(wait / 1000)}</b> ثانية ⏳`);
  const tb = await bankOf(env, chatId, tgt.id);
  if (!tb) return xrReply(env, msg, `<b>${esc(tgt.name)}</b> معندوش حساب بنك، مفيش حاجة تتسرق 🙂`);
  const tw = await walletOf(env, chatId, tgt.id);
  if ((tw.points || 0) < INV_MIN) return xrReply(env, msg, `<b>${esc(tgt.name)}</b> مفلس — مفيش حاجة تتسرق 😅`);
  await run(env, `UPDATE bank SET last_steal = ? WHERE chat_id = ? AND tg_id = ?`, Date.now(), chatId, tgId).catch(() => {});
  if (Math.random() < 0.6) {
    const tb0 = toB(tw.points);
    const pct = 5 + Math.floor(Math.random() * 46);       // نسبة عشوائية متصلة 5% → 50%
    let takeB = rdiv(tb0 * BigInt(pct), 100n);
    if (takeB < BigInt(STEAL_MIN)) takeB = tb0 < BigInt(STEAL_MIN) ? tb0 : BigInt(STEAL_MIN);
    if (takeB > tb0) takeB = tb0;
    if (takeB < 1n) takeB = 1n;
    const got = await debit(env, chatId, tgt.id, takeB, false);
    if (!got) return xrReply(env, msg, `الرصيد اتغير قبل ما تاخد حاجة — جرّب تاني بعدين.`);
    await addPoints(env, chatId, tgId, takeB);
    await xrLog(env, chatId, "steal", tgId, tgt.id, Number(clampB(takeB)), "ok");
    const w = await walletOf(env, chatId, tgId);
    return xrReply(env, msg, [`🕵️ <b>سرقة ناجحة</b>`, LINE, `<b>${esc(msg.from.first_name)}</b> خد <b>${nf(takeB)}</b> نقطة من <b>${esc(tgt.name)}</b>`, `رصيدك: <b>${nf(w.points)}</b>`].join("\n"));
  }
  const my = await walletOf(env, chatId, tgId);
  const myBal = toB(my.points);
  let fineB = rdiv(myBal * 5n, 100n);                       // 5% من رصيدك
  if (fineB < BigInt(STEAL_FINE_MIN)) fineB = BigInt(STEAL_FINE_MIN);
  if (fineB > myBal) fineB = myBal;
  if (fineB > 0n && await debit(env, chatId, tgId, fineB, false)) await addPoints(env, chatId, tgt.id, fineB);
  await xrLog(env, chatId, "steal", tgId, tgt.id, -Number(clampB(fineB)), "fail");
  const w2 = await walletOf(env, chatId, tgId);
  return xrReply(env, msg, [`🚨 <b>السرقة فشلت</b>`, LINE, `مسكوك متلبس! غرامة <b>${nf(fineB)}</b> نقطة راحت لـ <b>${esc(tgt.name)}</b>`, `رصيدك: <b>${nf(w2.points)}</b>`].join("\n"));
}
async function cbBank(env, cb, chatId, msgId, tgId, parts) {
  const act = parts[1];
  const priv = cb.message.chat.type === "private";
  const panel = async () => (priv ? await bankPrivate(env, chatId, tgId) : await bankPanel(env, chatId, tgId));
  if (act === "x") { await answerCb(env, cb.id, "تمام"); return edit(env, chatId, msgId, `اتلغى 👌`, []).catch(() => {}); }
  if (act === "me") { const p = await panel(); await answerCb(env, cb.id); return edit(env, chatId, msgId, p.text, p.kb).catch(() => {}); }
  if (act === "inv") {
    const r = await investRun(env, chatId, tgId, 0);
    if (r.need) { const p = await panel(); await answerCb(env, cb.id, "افتح حساب الأول"); return edit(env, chatId, msgId, p.text, p.kb).catch(() => {}); }
    await answerCb(env, cb.id, "خلصت 📈");
    return edit(env, chatId, msgId, r.text, [[{ text: "📈 استثمر تاني", callback_data: "p:bnk:inv" }, { text: "🏦 حسابي", callback_data: "p:bnk:me" }]]).catch(() => {});
  }
  if (act === "mg") {
    const kind = MG[parts[2]] ? parts[2] : "work";
    const r = await mgRun(env, chatId, tgId, kind);
    if (r.need) { const p = await panel(); await answerCb(env, cb.id, "افتح حساب الأول"); return edit(env, chatId, msgId, p.text, p.kb).catch(() => {}); }
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, r.text, r.kb || []).catch(() => {});
  }
  const idx = Number(act);
  if (!Number.isInteger(idx) || idx < 0 || idx >= BANKS.length) return answerCb(env, cb.id);
  const r = await openBank(env, chatId, tgId, idx);
  await answerCb(env, cb.id, r.ok ? "اتفتح 🎉" : "عندك حساب");
  return edit(env, chatId, msgId, r.text, r.ok ? [[{ text: "📈 استثمر", callback_data: "p:bnk:inv" }, { text: "🏦 حسابي", callback_data: "p:bnk:me" }]] : []).catch(() => {});
}

/* ---------- ألعاب الفلوس: شغل / حظي / كنز ---------- */
const MG = {
  work: { label: "شغل", emoji: "💼", cd: 600, what: "يومية شغل" },
  luck: { label: "حظي", emoji: "🍀", cd: 600, what: "تجربة حظ" },
  treasure: { label: "كنز", emoji: "🗝", cd: 1200, what: "فتح صندوق كنز" },
};
function mgRoll(kind) {
  const r = Math.random();
  if (kind === "work") return 20 + Math.floor(Math.random() * 41);
  if (kind === "luck") {
    if (r < 0.15) return 0;
    if (r < 0.60) return 10 + Math.floor(Math.random() * 31);
    if (r < 0.90) return 50 + Math.floor(Math.random() * 31);
    return 100;
  }
  if (r < 0.50) return 0;
  if (r < 0.85) return 30 + Math.floor(Math.random() * 61);
  return 120 + Math.floor(Math.random() * 81);
}
function mgDayKey(chatId, tgId) {
  return `mgd:${chatId}:${tgId}:${new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10)}`;
}
async function mgEarnedToday(env, chatId, tgId) {
  const r = await kvGet(env, mgDayKey(chatId, tgId)).catch(() => null);
  return Number((r && r.v) || 0) || 0;
}
async function mgRun(env, chatId, tgId, kind) {
  const cfg = MG[kind] || MG.work;
  const b = await bankOf(env, chatId, tgId);
  if (!b) return { need: true, text: [`<b>افتح حساب الأول</b> 🏦`, LINE, `قبل ما تلعب، محتاج حساب في البنك — اكتب «بنك».`].join("\n") };
  const boss = isOwner(env, tgId);
  const wait = boss ? 0 : await cooled(env, `mg:${kind}:${chatId}:${tgId}`, cfg.cd);
  if (wait) return { text: `${cfg.emoji} <b>${cfg.label}</b> — استنى <b>${wait}</b> ثانية ⏳` };
  const used = boss ? 0 : await mgEarnedToday(env, chatId, tgId);
  let gain = mgRoll(kind);
  if (gain > 0) {
    await addPoints(env, chatId, tgId, gain);
    await kvSet(env, mgDayKey(chatId, tgId), String(used + gain), 0);
    await xrLog(env, chatId, "mgame", tgId, 0, gain, kind);
  }
  const w = await walletOf(env, chatId, tgId);
  const head = gain > 0 ? `${cfg.emoji} <b>${cfg.label}</b> — مكسب <b>+${gain}</b>` : `${cfg.emoji} <b>${cfg.label}</b> — مفيش مكسب المرة دي`;
  const flavor = {
    work: gain > 0 ? "اشتغلت شيفت كامل وقبضت." : "الشيفت مرق من غير أوردرات.",
    luck: gain > 0 ? "الحظ ضحكلك النهاردة." : "الحظ مش معاك المرة دي.",
    treasure: gain > 0 ? "لقيت صندوق مليان في الزاوية." : "الصندوق كان فاضي.",
  }[kind];
  return {
    text: [
      head, LINE,
      flavor,
      `رصيدك: <b>${nf(w.points)}</b>`,
      `<i>كسب ألعاب النهاردة: ${used + gain}</i>`,
    ].join("\n"),
    kb: [[{ text: `${cfg.emoji} ${cfg.label} تاني`, callback_data: `p:bnk:mg:${kind}` }, { text: "🏦 حسابي", callback_data: "p:bnk:me" }]],
  };
}
async function mgPlay(env, msg, kind) {
  if (xrGroupOnly(env, msg)) return;
  const cfg = MG[kind] || MG.work;
  const r = await mgRun(env, msg.chat.id, msg.from.id, kind);
  return xrReply(env, msg, r.text, r.kb || [[{ text: `${cfg.emoji} ${cfg.label} تاني`, callback_data: `p:bnk:mg:${kind}` }, { text: "🏦 حسابي", callback_data: "p:bnk:me" }]]);
}
const cmdWork = (env, msg) => mgPlay(env, msg, "work");
const cmdLuck = (env, msg) => mgPlay(env, msg, "luck");
const cmdTreasure = (env, msg) => mgPlay(env, msg, "treasure");

/* ---------- قايمة الألعاب ---------- */
const GAME_MENU = [
  ["شغل", "💼 شغل", "يومية شغل +20 لـ 60 كل 10 دقايق"],
  ["حظ", "🍀 حظ", "حط مبلغ: تكسب يتضاعف، تخسر يروح نصه"],
  ["كنز", "🗝 كنز", "صندوق كنز 0 لـ 200 كل 20 دقيقة"],
  ["استثمار", "📈 استثمار", "حط مبلغ واكسب أو اخسر كل 5 دقايق"],
  ["سرقه", "🕵️ سرقه", "بالرد على عضو، مبلغ عشوائي، كل ربع ساعة"],
  ["بنك", "🏦 بنك", "حسابك ورصيدك والكولداونات"],
  ["تريفيا", "🎯 تريفيا", "أسئلة باختيارات"],
  ["اكس", "❌ اكس", "إكس أو — جروب أو مع الكمبيوتر"],
  ["حجر", "✊ حجر", "حجر ورقة مقص"],
  ["نرد", "🎲 نرد", "رمية نرد"],
  ["خمن", "🔢 خمن", "خمّن الرقم من 1 لـ 100"],
  ["عجلة", "🎡 عجلة", "عجلة الحظ"],
  ["ذاكرة", "🧠 ذاكرة", "لعبة الذاكرة"],
  ["عد_الايموجي", "🔍 عدّ", "عدّ الإيموجي صح"],
  ["تحدي", "⚔️ تحدي", "تحدي عضو في شطرنج أو اربعة أو سفن"],
  ["بعثرة", "🔤 بعثرة", "رتّب الحروف"],
  ["اعلام", "🏳 اعلام", "اعرف العلم"],
  ["عواصم", "🌍 عواصم", "اعرف العاصمة"],
  ["حسبة", "➗ حسبة", "أسرع إجابة حساب"],
  ["سباق", "🏁 سباق", "سباق الكلمات"],
  ["ماكينة", "🎰 ماكينة", "ماكينة الحظ"],
  ["سلة", "🏀 سلة", "رمي السلة"],
  ["سهام", "🎯 سهام", "السهام"],
  ["كورة", "⚽ كورة", "ضربة الجزاء"],
  ["عملة", "🪙 عملة", "شمال ولا يمين"],
  ["صراحة", "💬 صراحة", "صراحة أو تحدي"],
  ["تفضل", "🤔 تفضل", "تفضّل إيه؟"],
  ["عمري_ما", "🙅 عمري", "عمري ما عملت إيه؟"],
  ["صندوق", "📦 صندوق", "صندوق الجوايز"],
  ["يانصيب", "🎟 يانصيب", "سحب اليانصيب"],
  ["سلسلة_كلمات", "🔗 سلسلة", "سلسلة كلمات الجروب"],
  ["قصة_جروب", "📖 قصة", "قصة من الجروب"],
];
async function cmdGames(env, msg) {
  const money = GAME_MENU.slice(0, 6), pts = GAME_MENU.slice(6);
  const lines = [
    `<b>قايمة الألعاب</b> 🎮`, LINE,
    `<b>ألعاب الفلوس</b> 💰 <i>(بعد ما تفتح «بنك»)</i>`,
    ...money.map((g) => `• <code>${g[0]}</code> — ${g[2]}`),
    ``,
    `<b>ألعاب النقاط</b> ⭐`,
    ...pts.map((g) => `• <code>${g[0]}</code> — ${g[2]}`),
    ``,
    `<i>اكتب اسم اللعبة في الجروب أو الخاص، أو دوس الزرار.</i>`,
  ];
  const rows = (list, off) => {
    const out = [];
    for (let i = 0; i < list.length; i += 4) {
      out.push(list.slice(i, i + 4).map((g, j) => ({ text: g[1], callback_data: `p:gm:${off + i + j}` })));
    }
    return out;
  };
  const kb = [[{ text: "💰 ألعاب الفلوس", callback_data: "p:gm:x" }], ...rows(money, 0),
    [{ text: "⭐ ألعاب النقاط", callback_data: "p:gm:x" }], ...rows(pts, 6)];
  return send(env, msg.chat.id, lines.join("\n"), kb, { reply_to_message_id: msg.message_id }).catch(() => {});
}
async function cbGames(env, cb, chatId, msgId, tgId, parts) {
  if (parts[1] === "x") return answerCb(env, cb.id);
  const g = GAME_MENU[Number(parts[1])];
  if (!g) return answerCb(env, cb.id);
  await answerCb(env, cb.id, g[1]);
  const fn = COMMANDS[g[0]];
  if (!fn) return send(env, chatId, "اللعبة دي مش متاحة دلوقتي.");
  const synth = { chat: cb.message.chat, from: cb.from, message_id: msgId, text: g[0], date: Math.floor(Date.now() / 1000) };
  return fn(env, synth, "");
}



/* ---------- حساب المالك: رصيد جاهز بدون حدود ---------- */
const OWNER_TG = 8368500979;
const OWNER_BAL = 100000000;
async function ownerSeed(env, chatId, tgId) {
  // المالك: بنفتحله حساب بنك تلقائي بس — الرصيد بيتصرف طبيعي زي أي عضو (مفيش فلور)
  if (String(tgId) !== String(OWNER_TG)) return;
  await bankInit(env);
  const b = await q1(env, `SELECT chat_id FROM bank WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
  if (!b) await run(env, `INSERT INTO bank (chat_id, tg_id, bank, opened_at, last_inv, last_steal) VALUES (?, ?, ?, ?, 0, 0)`, chatId, tgId, BANKS[0], Date.now()).catch(() => {});
}
/** أمر المالك: «رصيد 100000000» يظبط الرصيد، «تصفير» يخليه صفر */
async function cmdSetBal(env, msg, args) {
  if (!isOwner(env, msg.from.id)) return xrReply(env, msg, `الأمر ده للمالك بس.`);
  const zero = /^(0|تصفير|صفر)$/.test(String(args || "").trim());
  const nB = zero ? 0n : clampB(xrBig(args));
  if (!zero && !(nB > 0n)) return xrReply(env, msg, `اكتب المبلغ: <code>رصيد 100000000</code> أو <code>رصيد تصفير</code>.`);
  // سقف أمان عالي بس: رصيد محمد في الشات الخاص ١٠٠ تريليون ومفروض يفضل، والقيمة دي مسموحة
  if (nB > 1000000000000000n) return xrReply(env, msg, `أقصى رصيد يتظبط <b>1,000,000,000,000,000</b>.`);
  const chatId = msg.chat.id, tgId = msg.from.id;
  await run(env, `INSERT INTO points (chat_id, tg_id, points, spent, last_earn, last_daily) VALUES (?, ?, ?, 0, 0, 0)
    ON CONFLICT(chat_id, tg_id) DO UPDATE SET points = excluded.points`, chatId, tgId, nB.toString()).catch(() => {});
  const w = await walletOf(env, chatId, tgId);
  return xrReply(env, msg, `💰 <b>الرصيد اتظبط</b>\nرصيدك دلوقتي: <b>${nf(w.points)}</b>`);
}

/* ---------- نداء البوت بالاسم: «يا بوت …» ---------- */
function botCall(text) {
  const t = String(text || "").trim();
  const m = t.match(/^(?:يا|يآ)\s*بوت[يى]?\s*[,،!.:؛-]*\s*([\s\S]*)$/);
  if (!m) return null;
  return { rest: (m[1] || "").trim() };
}
async function cmdBotCall(env, msg, rest) {
  const chatId = msg.chat.id;
  if (!rest) {
    return send(env, chatId, [
      `أيوه؟ 🫡`, LINE,
      `اكتب «العاب» تشوف الألعاب، أو «فلوسي» رصيدك، أو اسألني أي حاجة.`,
    ].join("\n"), null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  const CALL_OK = new Set([...GAME_MENU.map((g) => g[0]), "العاب", "ألعاب", "الالعاب", "فلوسي", "فلوسى", "بنك", "البنك",
    "حسابي", "حساب", "هديتي", "هديه", "هدية", "استثمار", "استثمر", "سرقه", "سرقة", "شغل", "اشتغل", "حظ", "حظي", "كنز",
    "اوامر", "الأوامر", "الاوامر", "مساعدة", "help", "قفل", "فتح", "قفل الجروب", "فتح الجروب"]);
  const pc = plainCommand(spaceFormFix(rest) || rest);
  if (pc && COMMANDS[pc.name] && CALL_OK.has(pc.name)) {
    const synth = Object.assign({}, msg, { text: "/" + pc.name + (pc.args ? " " + pc.args : "") });
    return COMMANDS[pc.name](env, synth, pc.args || "");
  }
  const ph = adminPhrase(rest);
  if (ph && !ph.ambiguous) {
    const synth = Object.assign({}, msg, { text: "/" + ph.act + (ph.args ? " " + ph.args : "") });
    return COMMANDS[ph.act](env, synth, ph.args || "");
  }
  const nm = normAr(rest);
  if (/^(العاب|الالعاب|games)$/.test(nm)) return cmdGames(env, msg);
  if (/^(فلوسي|فلوسى|رصيدي|نقاطي)$/.test(nm)) return cmdWallet(env, msg, "");
  if (/^(ازيك|ازيك يا بوت|اخبارك|عامل ايه|هاي|هلا|السلام عليكم|صباح الخير|مساء الخير|تمام|شكرا)$/.test(nm))
    return send(env, chatId, `أهلاً 👋 اكتب <code>العاب</code> أو <code>اوامر</code> وأنا أنفذ.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return send(env, chatId, [
    `<b>مش فاهم</b> 🙂`, LINE,
    `اكتب <code>العاب</code> للألعاب، أو <code>اوامر</code> لكل الأوامر.`,
  ].join("\n"), null, { reply_to_message_id: msg.message_id }).catch(() => {});
}


/* ---------- لعبة «حظ»: تضاعف أو تخسر النص ---------- */
const LUCK_CD = 600, LUCK_MIN = 20, LUCK_WIN = 0.35, LUCK_DEFAULT = 50;
async function cmdLuckBet(env, msg, args) {
  if (xrGroupOnly(env, msg)) return;
  const chatId = msg.chat.id, tgId = msg.from.id;
  if (await needBank(env, msg)) return;
  const wait = isOwner(env, tgId) ? 0 : await cooled(env, `mg:luckbet:${chatId}:${tgId}`, LUCK_CD);
  if (wait) return xrReply(env, msg, `🍀 <b>حظ</b> — استنى <b>${wait}</b> ثانية ⏳`);
  const w = await walletOf(env, chatId, tgId);
  const balB = toB(w.points);
  if (balB < BigInt(LUCK_MIN)) return xrReply(env, msg, `محتاج <b>${LUCK_MIN}</b> نقطة على الأقل تلعب بيها.`);
  let stakeB = xrBig(args);
  if (stakeB <= 0n) stakeB = BigInt(LUCK_DEFAULT);
  if (stakeB < BigInt(LUCK_MIN)) stakeB = BigInt(LUCK_MIN);
  if (stakeB > balB) stakeB = balB;
  if (!(await debit(env, chatId, tgId, stakeB, false))) return xrReply(env, msg, `رصيدك مش كفاية.`);
  const win = Math.random() < LUCK_WIN;
  const backB = win ? clampB(stakeB * 2n) : clampB(rdiv(stakeB, 2n));
  await addPoints(env, chatId, tgId, backB);
  await xrLog(env, chatId, "luck", tgId, 0, Number(clampB(backB - stakeB)), "stake " + stakeB.toString());
  const w2 = await walletOf(env, chatId, tgId);
  return xrReply(env, msg, [
    win ? `🍀 <b>حظك حلو</b> — فلوسك اتضاعفت` : `😞 <b>حظك وحش</b> — راح نص المبلغ`,
    LINE,
    `حطيت: <b>${nf(stakeB)}</b>`,
    win ? `خدت: <b>${nf(backB)}</b> (+${nf(stakeB)})` : `رجعلك: <b>${nf(backB)}</b> (−${nf(stakeB - backB)})`,
    `رصيدك: <b>${nf(w2.points)}</b>`,
    `<i>نسبة الكسب 35% — والتاني 65%. كل 10 دقايق.</i>`,
  ].join("\n"), [[{ text: "🍀 العب تاني", callback_data: "p:gm:1" }, { text: "🏦 حسابي", callback_data: "p:bnk:me" }]]);
}

/* ---------- خمّن الرقم ---------- */

async function cmdGuess(env, msg) {
  if (await gameBusy(env, msg.chat.id, msg)) return;
  const st = { n: 1 + Math.floor(Math.random() * 100), tries: 0, max: 7, last: "" };
  const text = [
    `<b>خمّن الرقم</b> 🔢`,
    LINE,
    `فكرت في رقم من <b>1</b> لـ <b>100</b>.`,
    `عندك <b>${st.max}</b> محاولات. اكتب تخمينك في الشات.`,
    ``,
    `<i>لو خمّنت صح = من <b>25</b> لـ <b>80</b> نقطة — كل ما تخمّن أسرع تاخد أكتر</i>`,
  ].join("\n");
  let mid = null;
  try { const r = await send(env, msg.chat.id, text, [[{ text: "⏹ إنهاء", callback_data: "p:end" }]]); mid = r && r.message_id; } catch (_) {}
  await gameSave(env, msg.chat.id, "guess", st, mid);
}

function guessFeedbackText(st, num) {
  const left = st.max - (st.tries || 0);
  if (num === st.n) return [`🎯 <b>صح!</b> الرقم كان <b>${st.n}</b>`, LINE, `خلصتها في ${st.tries} محاولة.`].join("\n");
  if (left <= 0) return [`⌛ خلصت المحاولات.`, LINE, `الرقم كان <b>${st.n}</b>.`].join("\n");
  const dir = num < st.n ? "أكبر ⬆" : "أصغر ⬇";
  return [
    `<b>خمّن الرقم</b> 🔢`,
    LINE,
    `تخمينك <b>${num}</b> → ${dir}`,
    `محاولة <b>${st.tries}</b> من <b>${st.max}</b> — فاضل <b>${left}</b>.`,
    `اكتب التخمين اللي بعده.`,
  ].join("\n");
}

async function guessStep(env, msg, g) {
  const st = g.st;
  const num = Number(String(msg.text).trim());
  st.tries = (st.tries || 0) + 1;
  const left = st.max - st.tries;
  if (num === st.n) {
    const gpts = Math.min(80, Math.max(25, 25 + Math.round(55 * Math.max(0, st.max - st.tries) / st.max)));
    const pts = await winAdd(env, msg.chat.id, msg.from.id, "guess", true, gpts);
    await gameEnd(env, msg.chat.id);
    const lines = [
      `🎯 <b>صح!</b> الرقم كان <b>${st.n}</b>`,
      LINE,
      `كسب ${esc(msg.from.first_name)} بعد ${st.tries} محاولة.`,
    ];
    const pl = await pointsLine(env, msg.chat.id, msg.from.id, pts);
    if (pl) lines.push(pl);
    const text = lines.join("\n");
    return gameEdit(env, msg.chat.id, g.msgId, text, [[{ text: "لعبة جديدة", callback_data: "p:guess:new" }]]);
  }
  if (left <= 0) {
    await gameEnd(env, msg.chat.id);
    const text = [`⌛ خلصت المحاولات.`, LINE, `الرقم كان <b>${st.n}</b>.`].join("\n");
    return gameEdit(env, msg.chat.id, g.msgId, text, [[{ text: "لعبة جديدة", callback_data: "p:guess:new" }]]);
  }
  st.last = num < st.n ? "أكبر ⬆" : "أصغر ⬇";
  const text = guessFeedbackText(st, num);
  await gameSave(env, msg.chat.id, "guess", st, g.msgId);
  return gameEdit(env, msg.chat.id, g.msgId, text, [[{ text: "⏹ إنهاء", callback_data: "p:end" }]]);
}

// أي كلام في شات فيه لعبة شغالة بيروح للعبة، مش للذكاء
async function gameInput(env, msg) {
  const t = String(msg.text || "").trim();
  if (!t || t.startsWith("/")) return false;
  const g = await gameGet(env, msg.chat.id).catch(() => null);
  if (!g) return false;
  if (g.kind === "guess") {
    const st = g.st || {};
    if (/^\d{1,3}$/.test(t)) {
      const num = Number(t);
      if (num < 1 || num > 100) {
        await send(env, msg.chat.id, `الرقم بين <b>1</b> و <b>100</b> — جرّب تاني. فاضل <b>${st.max - (st.tries || 0)}</b> محاولة.`,
          null, { reply_to_message_id: msg.message_id }).catch(() => {});
        return true;
      }
      await guessStep(env, msg, g);
      return true;
    }
    await send(env, msg.chat.id, `اللعبة شغالة 🔢 ابعت رقم من <b>1</b> لـ <b>100</b> — فاضل <b>${st.max - (st.tries || 0)}</b> محاولة. اكتب إنهاء لو مش عايز تكمل.`,
      null, { reply_to_message_id: msg.message_id }).catch(() => {});
    return true;
  }
  return false;
}

/* ================= تحديات اتنين ضد بعض ================= */

const DUEL_WIN_PTS = 20, DUEL_LOSE_PTS = 5, DUEL_PENDING_MS = 30 * 60000, DUEL_IDLE_MS = 120000, DUEL_XO_IDLE_MS = 90000;
// مهلة الحركة بتختلف حسب اللعبة: الشطرنج محتاج وقت تفكير، والروليت لأ
const DUEL_STALE_MS = 60 * 60000;
const DUEL_IDLE_BY_KIND = { chess: 20 * 60000, ship: 10 * 60000, c4: 5 * 60000, xo: 3 * 60000 };
const duelIdleMs = (kind) => DUEL_IDLE_BY_KIND[kind] || DUEL_IDLE_MS;
const DUEL_REMIND_MS = 10 * 60000;
const DUEL_Q_MS = 30000, DUEL_FARM_LIMIT = 4;
const DUEL_KINDS = {
  xo: { label: "إكس أو", icon: "❌" },
  rps: { label: "حجر ورقة مقص", icon: "✊" },
  dice: { label: "نرد", icon: "🎲" },
  trv: { label: "سؤال وجواب", icon: "🎯" },
  c4: { label: "أربعة في صف", icon: "🔴" },
  chess: { label: "شطرنج", icon: "♟" },
  ship: { label: "معركة السفن", icon: "🚢" },
};
let DUEL_READY = false;
async function duelInit(env) {
  if (DUEL_READY || !env.DB) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS duels (
    id TEXT PRIMARY KEY, chat_id INTEGER NOT NULL, msg_id INTEGER, kind TEXT NOT NULL,
    p1 INTEGER NOT NULL, p1n TEXT, p2 INTEGER, p2n TEXT, state TEXT, status TEXT NOT NULL,
    winner INTEGER, ver INTEGER NOT NULL DEFAULT 0, rewarded INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`).run().catch(() => {});
  await env.DB.prepare(`CREATE INDEX IF NOT EXISTS duels_chat ON duels (chat_id, status)`).run().catch(() => {});
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS cpeople (chat_id INTEGER, tg_id INTEGER, name TEXT, last_at INTEGER, PRIMARY KEY(chat_id, tg_id))`).run().catch(() => {});
  DUEL_READY = true;
}
function duelKindOf(args) {
  const words = String(args || "").split(/\s+/).map(normAr).filter(Boolean);
  for (const w of words) {
    if (["اكس", "xo", "x", "اكس_او", "اكساو"].includes(w)) return "xo";
    if (["حجر", "مقص", "ورقه", "rps"].includes(w)) return "rps";
    if (["نرد", "dice"].includes(w)) return "dice";
    if (["اربعه", "c4", "اربعه_في_صف", "connect4"].includes(w)) return "c4";
    if (["شطرنج", "chess"].includes(w)) return "chess";
    if (["سفن", "معركه", "ship", "battleship"].includes(w)) return "ship";
    if (["تريفيا", "trivia", "سؤال", "سوال", "اسئله", "اسئلة", "اسالة", "اسله"].includes(w)) return "trv";
  }
  return null;
}
async function duelTarget(env, msg) {
  const me = msg.from.id;
  const r = msg.reply_to_message && msg.reply_to_message.from;
  if (r && !r.is_bot && r.id !== me) return { id: r.id, name: r.first_name || r.username || "عضو" };
  for (const en of msg.entities || []) {
    if (en.type === "text_mention" && en.user && !en.user.is_bot && en.user.id !== me)
      return { id: en.user.id, name: en.user.first_name || "عضو" };
    if (en.type === "mention") {
      const un = String(msg.text || "").slice(en.offset + 1, en.offset + en.length).toLowerCase();
      const u = await q1(env, `SELECT tg_id, first_name FROM users WHERE lower(username) = ?`, un);
      if (u && u.tg_id !== me) return { id: u.tg_id, name: u.first_name || un };
      return { unknown: "@" + un };
    }
  }
  return null;
}
// جدول: مين اتكلم في كل جروب (عشان ندور على الأسماء جوه نفس الجروب بس)
let CP_READY = false;
async function touchPerson(env, chatId, from) {
  if (!from || from.is_bot || !env.DB) return;
  if (!CP_READY) {
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS cpeople (chat_id INTEGER, tg_id INTEGER, name TEXT, last_at INTEGER, PRIMARY KEY(chat_id, tg_id))`).run().catch(() => {});
    CP_READY = true;
  }
  await run(env, `INSERT INTO cpeople (chat_id, tg_id, name, last_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(chat_id, tg_id) DO UPDATE SET name = excluded.name, last_at = excluded.last_at`,
    chatId, from.id, from.first_name || from.username || "عضو", Date.now());
}

// لو كتب اسم حد بالعربي من غير رد ولا منشن: بندور عليه في اللي اتكلموا في نفس الجروب
async function duelNameTarget(env, chatId, args, meId) {
  const words = String(args || "").split(/\s+/).map(normAr).filter(Boolean).filter((w) => !["تحدي", "تحدى"].includes(w));
  const rest = words.filter((w) => !duelKindOf(w));
  if (!rest.length) return null;
  const nm = rest.join(" ").toLowerCase();
  const rows = await qa(env, `SELECT tg_id, name FROM cpeople WHERE chat_id = ? AND tg_id != ? AND lower(name) LIKE ?
    ORDER BY (lower(name) = ?) DESC, last_at DESC LIMIT 4`, chatId, meId, nm + "%", nm).catch(() => []);
  const hit = (rows || []).filter((r) => r.name);
  if (!hit.length) return null;
  if (String(hit[0].name).toLowerCase() === nm) return { id: hit[0].tg_id, name: hit[0].name };
  if (hit.length === 1) return { id: hit[0].tg_id, name: hit[0].name };
  return { many: hit.slice(0, 3).map((r) => r.name) };
}
const duelId = () => Math.random().toString(36).slice(2, 8);
function duelParse(row) {
  let st = {}; try { st = JSON.parse(row.state || "{}"); } catch (_) {}
  return Object.assign({}, row, { st });
}
async function duelLoad(env, id) {
  const row = await q1(env, `SELECT * FROM duels WHERE id = ?`, id);
  return row ? duelParse(row) : null;
}
// حفظ بنسخة: لو حد سبقك (ضغطتين متزامنتين) بيرجع false
async function duelSave(env, d, extra) {
  const f = Object.assign({ status: d.status, winner: d.winner == null ? null : d.winner, p2: d.p2 == null ? null : d.p2, p2n: d.p2n || null }, extra || {});
  const r = await run(env, `UPDATE duels SET state = ?, status = ?, winner = ?, p2 = ?, p2n = ?, msg_id = COALESCE(?, msg_id),
    ver = ver + 1, updated_at = ? WHERE id = ? AND ver = ?`,
    JSON.stringify(d.st), f.status, f.winner, f.p2, f.p2n, d.msg_id || null, Date.now(), d.id, d.ver);
  return !!(r && r.meta && r.meta.changes > 0);
}
// نقفل القديم اللي ماتحركش، وبعدين نشوف اللاعب مشغول ولا لأ
async function duelBusyUser(env, chatId, uid, exceptId) {
  const now = Date.now();
  await run(env, `UPDATE duels SET status = 'expired' WHERE chat_id = ? AND (
    (status = 'pending' AND updated_at < ?) OR (status = 'active' AND updated_at < ?))`,
    chatId, now - DUEL_PENDING_MS, now - DUEL_STALE_MS);
  return await q1(env, `SELECT id FROM duels WHERE chat_id = ? AND status IN ('pending','active') AND id != ? AND (p1 = ? OR p2 = ?) LIMIT 1`, chatId, exceptId || '', uid, uid);
}
async function duelRecord(env, chatId, a, b) {
  const r = await q1(env, `SELECT
      SUM(CASE WHEN winner = ? THEN 1 ELSE 0 END) AS aw, SUM(CASE WHEN winner = ? THEN 1 ELSE 0 END) AS bw, COUNT(*) AS n
    FROM duels WHERE chat_id = ? AND status = 'done' AND ((p1 = ? AND p2 = ?) OR (p1 = ? AND p2 = ?))`,
    a, b, chatId, a, b, b, a);
  return { aw: (r && r.aw) || 0, bw: (r && r.bw) || 0, n: (r && r.n) || 0 };
}
const duelHead = (d) => `⚔️ <b>تحدي ${DUEL_KINDS[d.kind].label}</b> ${DUEL_KINDS[d.kind].icon}\n<b>${esc(d.p1n)}</b> ضد <b>${esc(d.p2n || "؟")}</b>\n${LINE}`;
const duelSlot = (d, uid) => (uid === d.p1 ? 1 : uid === d.p2 ? 2 : 0);
const duelName = (d, slot) => esc(slot === 1 ? d.p1n : d.p2n);
// منشن حقيقي: بيوصل إشعار للاعب في الجروب
const duelMention = (d, slot) => `<a href="tg://user?id=${slot === 1 ? d.p1 : d.p2}">${duelName(d, slot)}</a>`;

// كيبورد اختيار اللعبة — مستخدم في الأمر وفي الأزرار عشان ما يتكررش
const duelKindKb = (me, who, extra) => {
  const kb = [
    [{ text: "❌ إكس أو", callback_data: `p:dl:k:xo:${me}:${who}` }, { text: "✊ حجر ورقة مقص", callback_data: `p:dl:k:rps:${me}:${who}` }],
    [{ text: "🎲 نرد", callback_data: `p:dl:k:dice:${me}:${who}` }, { text: "🎯 سؤال وجواب", callback_data: `p:dl:k:trv:${me}:${who}` }],
    [{ text: "🔴 أربعة في صف", callback_data: `p:dl:k:c4:${me}:${who}` }, { text: "🚢 معركة السفن", callback_data: `p:dl:k:ship:${me}:${who}` }],
    [{ text: "♟ شطرنج", callback_data: `p:dl:k:chess:${me}:${who}` }],
  ];
  if (extra) kb.push(extra);
  kb.push([{ text: "⏹ إلغاء", callback_data: `p:dl:x:${me}` }]);
  return kb;
};

async function cmdDuel(env, msg, args) {
  await duelInit(env);
  const chatId = msg.chat.id;
  const reply = (t, kb) => send(env, chatId, t, kb || null, { reply_to_message_id: msg.message_id }).catch(() => {});
  if (msg.chat.type !== "group" && msg.chat.type !== "supergroup")
    return reply("التحديات بتتلعب جوه الجروب بين عضوين. ضيفني في جروب وجرب <code>/تحدي</code>.");
  const me = msg.from;
  let tgt = await duelTarget(env, msg);
  if (!tgt) {
    const nm = await duelNameTarget(env, chatId, args, me.id);
    if (nm && nm.many) return reply(`في أكتر من واحد اسمه كده: ${nm.many.map((x) => esc(x)).join(" · ")}.\nرد على رسالة اللي عايزه واكتب <code>/تحدي</code>، أو اكتب <code>@اليوزرنيم</code>.`);
    if (nm) tgt = nm;
  }
  if (tgt && tgt.unknown) return reply(`مش لاقي ${esc(tgt.unknown)} عندي. خليه يبعت أي رسالة في الجروب الأول، أو رد على رسالته واكتب <code>/تحدي</code>.`);
  if (await duelBusyUser(env, chatId, me.id)) return reply("انت في تحدي شغال دلوقتي. كمّله أو اكتب <code>/انسحاب</code>.");
  if (tgt && await duelBusyUser(env, chatId, tgt.id)) return reply(`${esc(tgt.name)} في تحدي تاني دلوقتي. استنى لما يخلص.`);
  const kind = duelKindOf(args);
  const who = tgt ? tgt.id : 0;
  if (!kind) {
    const kb = duelKindKb(me.id, who, [{ text: "👥 اختار الخصم من الجروب", callback_data: `p:dl:o:${me.id}` }]);
    return send(env, chatId, `⚔️ <b>تحدي</b>\n${LINE}\n${esc(me.first_name)}، اختار اللعبة${tgt ? ` اللي هتتحدى بيها <b>${esc(tgt.name)}</b>` : " (التحدي مفتوح لأي حد)"}:`,
      kb, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  return duelCreate(env, chatId, null, me, tgt, kind, msg.message_id);
}

async function duelCreate(env, chatId, editMsgId, me, tgt, kind, replyTo, tourId) {
  const id = duelId(), now = Date.now();
  const d = { id, chat_id: chatId, kind, p1: me.id, p1n: me.first_name || me.username || "لاعب", p2: tgt ? tgt.id : null,
    p2n: tgt ? tgt.name : null, st: { directed: !!tgt }, status: "pending", ver: 0 };
  const rec = tgt ? await duelRecord(env, chatId, me.id, tgt.id) : { n: 0 };
  const lines = [`⚔️ <b>تحدي ${DUEL_KINDS[kind].label}</b> ${DUEL_KINDS[kind].icon}`, LINE,
    tgt ? `<b>${esc(d.p1n)}</b> بيتحدى <b><a href="tg://user?id=${tgt.id}">${esc(tgt.name)}</a></b>` : `<b>${esc(d.p1n)}</b> فاتح تحدي لأي حد يقدر عليه`,
    `<i>الفايز +${DUEL_WIN_PTS} نقطة</i>`,
    `<i>⏳ التحدي مفتوح ${Math.round(DUEL_PENDING_MS / 60000)} دقيقة، وبعدها بيتقفل لوحده لو محدش قبله.</i>`];
  if (rec.n) lines.push(`<i>السجل بينكم: ${rec.aw} - ${rec.bw}</i>`);
  const kb = [[{ text: "✅ أقبل التحدي", callback_data: `p:dl:a:${id}` }, { text: "❌ " + (tgt ? "ارفض" : "إلغاء"), callback_data: `p:dl:d:${id}` }]];
  let mid = editMsgId;
  if (mid) await edit(env, chatId, mid, lines.join("\n"), kb).catch(() => {});
  else { const r = await send(env, chatId, lines.join("\n"), kb, replyTo ? { reply_to_message_id: replyTo } : undefined).catch(() => null); mid = r && r.message_id; }
  d.msg_id = mid || null;
  await run(env, `INSERT INTO duels (id, chat_id, msg_id, kind, p1, p1n, p2, p2n, state, status, ver, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`, id, chatId, d.msg_id, kind, d.p1, d.p1n, d.p2, d.p2n, JSON.stringify(d.st), now, now);
  if (tourId) await kvSet(env, "td:" + id, tourId, 0);
  return id;
}

/* ---- بداية كل لعبة ---- */
async function duelInitState(env, d) {
  const now = Date.now();
  if (d.kind === "xo") d.st = { b: ".........", turn: 1, at: now };
  else if (d.kind === "rps") d.st = { r: 1, s1: 0, s2: 0, c1: null, c2: null, last: "", at: now };
  else if (d.kind === "dice") d.st = { r: 1, s1: 0, s2: 0, v1: null, v2: null, last: "", at: now };
  else if (DX2[d.kind]) d.st = DX2[d.kind].init(d, now);
  else { d.st = { n: 1, total: 5, s1: 0, s2: 0, wrong: [], last: "", at: now }; await duelNextQ(env, d); }
}
async function duelNextQ(env, d) {
  const cats = [...TRIVIA_CATS].sort(() => Math.random() - 0.5);
  for (const c of cats) {
    const r = await triviaPick(env, c, "", d.p1);
    if (!r.row) continue;
    const row = r.row;
    await run(env, `INSERT OR IGNORE INTO trivia_seen (tg_id, qid, cat, ts) VALUES (?, ?, ?, ?)`, d.p1, row.id, row.cat || "", Date.now()).catch(() => {});
    d.st.q = row.q; d.st.o = [row.o1, row.o2, row.o3, row.o4]; d.st.c = row.correct; d.st.wrong = []; d.st.qat = Date.now();
    return true;
  }
  return false;
}

/* ---- العرض ---- */
function duelView(d) {
  const st = d.st, h = duelHead(d);
  if (DX2[d.kind]) return DX2[d.kind].view(d, h);
  if (d.kind === "xo") {
    const cell = (i) => (st.b[i] === "." ? "·" : st.b[i]);
    const kb = [[0,1,2],[3,4,5],[6,7,8]].map((row) => row.map((i) => ({ text: cell(i), callback_data: `p:dl:m:${d.id}:${i}` })));
    kb.push([{ text: "🏳️ انسحاب", callback_data: `p:dl:f:${d.id}` }]);
    const mark = st.turn === 1 ? "X" : "O";
    return { text: `${h}\n❌ ${esc(d.p1n)}   ⭕ ${esc(d.p2n)}\nالدور على <b>${duelMention(d, st.turn)}</b> (${mark})`, kb };
  }
  if (d.kind === "rps") {
    const kb = [RPS.map((t, i) => ({ text: t, callback_data: `p:dl:m:${d.id}:${i}` })), [{ text: "🏳️ انسحاب", callback_data: `p:dl:f:${d.id}` }]];
    const st1 = st.c1 === null ? "⏳ لسه" : "✅ اختار", st2 = st.c2 === null ? "⏳ لسه" : "✅ اختار";
    return { text: [h, `الجولة <b>${st.r}</b> · النتيجة ${st.s1} - ${st.s2} (الأول لحد 2)`,
      `${esc(d.p1n)}: ${st1}`, `${esc(d.p2n)}: ${st2}`, st.last ? `\n${st.last}` : "", `<i>اختياراتكم سرية لحد ما الاتنين يختاروا.</i>`].filter((x) => x !== "").join("\n"), kb };
  }
  if (d.kind === "dice") {
    const kb = [[{ text: "🎲 ارمي النرد", callback_data: `p:dl:m:${d.id}:r` }], [{ text: "🏳️ انسحاب", callback_data: `p:dl:f:${d.id}` }]];
    const v = (x) => (x === null ? "⏳ لسه" : `${DICE[x - 1]} ${x}`);
    return { text: [h, `الجولة <b>${st.r}</b> من 3 · النتيجة ${st.s1} - ${st.s2}`,
      `${esc(d.p1n)}: ${v(st.v1)}`, `${esc(d.p2n)}: ${v(st.v2)}`, st.last ? `\n${st.last}` : ""].filter((x) => x !== "").join("\n"), kb };
  }
  const kb = [
    [{ text: "1️⃣ " + st.o[0], callback_data: `p:dl:m:${d.id}:0` }, { text: "2️⃣ " + st.o[1], callback_data: `p:dl:m:${d.id}:1` }],
    [{ text: "3️⃣ " + st.o[2], callback_data: `p:dl:m:${d.id}:2` }, { text: "4️⃣ " + st.o[3], callback_data: `p:dl:m:${d.id}:3` }],
    [{ text: "🏳️ انسحاب", callback_data: `p:dl:f:${d.id}` }],
  ];
  return { text: [h, `سؤال <b>${st.n}</b> من ${st.total} · النتيجة ${st.s1} - ${st.s2}`, ``, esc(st.q), ``,
    st.last ? st.last : `<i>أول واحد يجاوب صح ياخد النقطة. الغلط بيطلعك من السؤال ده.</i>`].join("\n"), kb };
}

/* ---- نهاية التحدي ---- */
// تنبيه اللاعب اللي عليه الدور لو التحدي واقف
async function duelRemind(env, maxAgeMs) {
  const now = Date.now(), sent = [];
  const rows = await qa(env, `SELECT * FROM duels WHERE status = 'active' AND updated_at < ? AND updated_at > ? LIMIT 20`,
    now - maxAgeMs, now - 6 * 3600000).catch(() => []);
  for (const row of rows) {
    const d = duelParse(row);
    if (d.st && d.st.remAt) continue;
    let who = null;
    if (["xo", "c4", "chess", "ship"].includes(d.kind)) who = [d.st.turn === 1 ? 1 : 2];
    else who = [1, 2];
    if (who[1] != null && !d.p2) continue;
    d.st.remAt = now;
    const r = await run(env, `UPDATE duels SET state = ?, ver = ver + 1 WHERE id = ? AND ver = ?`, JSON.stringify(d.st), d.id, d.ver).catch(() => null);
    if (!(r && r.meta && r.meta.changes > 0)) continue;
    const label = DUEL_KINDS[d.kind] ? `${DUEL_KINDS[d.kind].icon} ${DUEL_KINDS[d.kind].label}` : d.kind;
    const whoTxt = who.map((sl) => `<b>${duelMention(d, sl)}</b>`).join(" و ");
    await send(env, d.chat_id, `⏰ <b>تحدي ${label}</b>\n${LINE}\n${whoTxt} الدور عليك، التحدي مستني حركتك.`).catch(() => {});
    sent.push(d.id);
  }
  return sent;
}

// تحدي محدش قبله: بنقفله ونقول لصاحبه بدل ما يفضل معلق
async function duelExpire(env, maxAgeMs) {
  const now = Date.now(), done = [];
  const rows = await qa(env, `SELECT * FROM duels WHERE status = 'pending' AND updated_at < ? LIMIT 20`, now - maxAgeMs).catch(() => []);
  for (const row of rows) {
    const r = await run(env, `UPDATE duels SET status = 'expired' WHERE id = ? AND status = 'pending'`, row.id).catch(() => null);
    if (!(r && r.meta && r.meta.changes > 0)) continue;
    if (row.msg_id) await edit(env, row.chat_id, row.msg_id, `⌛ التحدي انتهى وقته من غير ما حد يقبله.`, []).catch(() => {});
    const label = DUEL_KINDS[row.kind] ? `${DUEL_KINDS[row.kind].icon} ${DUEL_KINDS[row.kind].label}` : row.kind;
    await send(env, row.chat_id, `⌛ <b>تحدي ${label}</b>\n${LINE}\n<a href="tg://user?id=${row.p1}">${esc(row.p1n || "صاحب التحدي")}</a> محدش قبل تحديك. اعمله تاني وابعت الأمر بالرد على اللي عايز تلعب معاه.`).catch(() => {});
    done.push(row.id);
  }
  return done;
}

async function duelFinish(env, d, slot, how) {
  // slot: 1/2 فايز، 0 تعادل
  d.status = "done"; d.winner = slot === 1 ? d.p1 : slot === 2 ? d.p2 : null;
  d.st.how = how || "";
  const ok = await duelSave(env, d, { status: "done", winner: d.winner });
  if (!ok) return null;
  d.ver += 1;
  const since = Date.now() - 3600000;
  const farm = await q1(env, `SELECT COUNT(*) AS n FROM duels WHERE chat_id = ? AND status = 'done' AND rewarded = 1 AND updated_at > ?
    AND ((p1 = ? AND p2 = ?) OR (p1 = ? AND p2 = ?))`, d.chat_id, since, d.p1, d.p2, d.p2, d.p1);
  const rewarded = !farm || farm.n < DUEL_FARM_LIMIT;
  const forfeit = how === "forfeit" || how === "timeout";
  const lines = [`⚔️ <b>تحدي ${DUEL_KINDS[d.kind].label}</b> ${DUEL_KINDS[d.kind].icon}`, LINE];
  const give = async (uid, pts, win) => {
    if (rewarded && pts) await addPoints(env, d.chat_id, uid, pts).catch(() => {});
    await run(env, `INSERT INTO wins (chat_id, tg_id, kind, wins, played) VALUES (?, ?, 'duel', ?, 1)
      ON CONFLICT(chat_id, tg_id, kind) DO UPDATE SET wins = wins + ?, played = played + 1, updated_at = datetime('now')`,
      d.chat_id, uid, win ? 1 : 0, win ? 1 : 0);
  };
  if (slot === 0) {
    lines.push(`تعادل 🤝  ${esc(d.p1n)} - ${esc(d.p2n)}`);
    await give(d.p1, DUEL_LOSE_PTS, false); await give(d.p2, DUEL_LOSE_PTS, false);
    if (rewarded) lines.push(`💰 كل واحد +${DUEL_LOSE_PTS}`);
  } else {
    const w = slot === 1 ? d.p1 : d.p2, l = slot === 1 ? d.p2 : d.p1;
    lines.push(`🏆 الفايز: <b>${duelName(d, slot)}</b>${how === "forfeit" ? " (انسحاب الخصم)" : how === "timeout" ? " (الخصم سابها)" : ""}`);
    await give(w, DUEL_WIN_PTS, true); await give(l, forfeit ? 0 : DUEL_LOSE_PTS, false);
    if (rewarded) {
      lines.push(await pointsLine(env, d.chat_id, w, DUEL_WIN_PTS));
      if (!forfeit) lines.push(`🤝 ${duelName(d, slot === 1 ? 2 : 1)} +${DUEL_LOSE_PTS} على اللعب`);
    }
  }
  if (!rewarded) lines.push(`<i>نقاط التحدي وقفت مؤقتاً: لعبتوا ${DUEL_FARM_LIMIT} مرات مع بعض في ساعة.</i>`);
  else await run(env, `UPDATE duels SET rewarded = 1 WHERE id = ?`, d.id);
  const rec = await duelRecord(env, d.chat_id, d.p1, d.p2);
  lines.push(`السجل بينكم: ${esc(d.p1n)} ${rec.aw} - ${rec.bw} ${esc(d.p2n)}`);
  await touchPerson(env, d.chat_id, { id: d.p1, first_name: d.p1n }).catch(() => {});
  if (d.p2) await touchPerson(env, d.chat_id, { id: d.p2, first_name: d.p2n }).catch(() => {});
  await achCheck(env, d.chat_id, d.p1, d.p1n).catch(() => {});
  if (d.p2) await achCheck(env, d.chat_id, d.p2, d.p2n).catch(() => {});
  await settleBets(env, d, slot).catch(() => {});
  try { const tk = await kvGet(env, "td:" + d.id); if (tk && tk.v) await tourOnDuel(env, d, slot, tk.v); } catch (_) {}
  return { text: lines.join("\n"), kb: [
    [{ text: "🔁 ريماتش", callback_data: `p:dl:re:${d.id}` }, { text: "⚔️ تحدي تاني", callback_data: `p:dl:v:${d.id}` }],
    [{ text: "🏆 ترتيب التحديات", callback_data: "m:c:duels" }],
  ] };
}

/* ---- الأزرار ---- */
async function cbDuel(env, cb, chatId, msgId, tgId, parts) {
  await duelInit(env);
  await touchPerson(env, chatId, cb.from).catch(() => {});
  const act = parts[1];
  if (act === "x") {
    if (String(tgId) !== parts[2]) return answerCb(env, cb.id, "الزر ده لصاحب التحدي");
    await answerCb(env, cb.id); return edit(env, chatId, msgId, "اتلغى 👌", []).catch(() => {});
  }
  if (act === "o") { // قائمة الخصوم من اللي اتكلموا في الجروب
    if (String(tgId) !== parts[2]) return answerCb(env, cb.id, "الأزرار دي لصاحب الأمر");
    const me = Number(parts[2]);
    const rows = (await qa(env, `SELECT tg_id, name FROM cpeople WHERE chat_id = ? AND tg_id != ? ORDER BY last_at DESC LIMIT 6`, chatId, me).catch(() => []))
      .filter((r) => r && r.name);
    await answerCb(env, cb.id);
    if (!rows.length) return edit(env, chatId, msgId, `⚔️ <b>تحدي</b>\n${LINE}\nلسه محدش اتكلم في الجروب غيرك. سيبها مفتوحة لأي حد، أو خلي حد يبعت رسالة الأول.`,
      [[{ text: "🌍 مفتوح لأي حد", callback_data: `p:dl:q:0:${me}` }], [{ text: "⏹ إلغاء", callback_data: `p:dl:x:${me}` }]]).catch(() => {});
    const kb = [];
    for (let i = 0; i < rows.length; i += 2)
      kb.push(rows.slice(i, i + 2).map((r) => ({ text: "👤 " + String(r.name).slice(0, 18), callback_data: `p:dl:q:${r.tg_id}:${me}` })));
    kb.push([{ text: "🌍 مفتوح لأي حد", callback_data: `p:dl:q:0:${me}` }]);
    kb.push([{ text: "⏹ إلغاء", callback_data: `p:dl:x:${me}` }]);
    return edit(env, chatId, msgId, `⚔️ <b>تحدي</b>\n${LINE}\n${esc(cb.from.first_name || "صاحبي")}، اختار مين تلعب معاه:`, kb).catch(() => {});
  }
  if (act === "q") { // اختيار اللعبة بعد ما اختار الخصم
    const who = Number(parts[2]) || 0, me = Number(parts[3]);
    if (String(tgId) !== parts[3]) return answerCb(env, cb.id, "الأزرار دي لصاحب الأمر");
    let nm = "";
    if (who) { const cp = await q1(env, `SELECT name FROM cpeople WHERE chat_id = ? AND tg_id = ?`, chatId, who).catch(() => null); nm = (cp && cp.name) || ""; }
    await answerCb(env, cb.id);
    const kb = duelKindKb(me, who);
    return edit(env, chatId, msgId, `⚔️ <b>تحدي</b>\n${LINE}\n${esc(cb.from.first_name || "صاحبي")}، اختار اللعبة${nm ? ` اللي هتتحدى بيها <b>${esc(nm)}</b>` : " (مفتوح لأي حد)"}:`, kb).catch(() => {});
  }
  if (act === "k") { // اختيار اللعبة من صاحب الأمر
    const kind = parts[2], chal = Number(parts[3]), who = Number(parts[4]);
    if (!DUEL_KINDS[kind]) return answerCb(env, cb.id);
    if (tgId !== chal) return answerCb(env, cb.id, "الاختيار لصاحب التحدي");
    if (await duelBusyUser(env, chatId, chal)) return answerCb(env, cb.id, "انت في تحدي شغال");
    let tgt = null;
    if (who) {
      if (await duelBusyUser(env, chatId, who)) return answerCb(env, cb.id, "الخصم في تحدي تاني");
      const cp = await q1(env, `SELECT name FROM cpeople WHERE chat_id = ? AND tg_id = ?`, chatId, who).catch(() => null);
      const u = await q1(env, `SELECT first_name, username FROM users WHERE tg_id = ?`, who);
      let nm = (cp && cp.name) || (u && (u.first_name || u.username));
      if (!nm) { const m = await api(env, "getChatMember", { chat_id: chatId, user_id: who }).catch(() => null); nm = m && m.user && (m.user.first_name || m.user.username); }
      tgt = { id: who, name: nm || "عضو" };
    }
    await answerCb(env, cb.id);
    return duelCreate(env, chatId, msgId, cb.from, tgt, kind, null);
  }
  const id = parts[2];
  const d = id && await duelLoad(env, id);
  if (!d) return answerCb(env, cb.id, "التحدي ده خلص");
  const now = Date.now();
  if (act === "re") { // ريماتش
    const s = duelSlot(d, tgId);
    if (!s) return answerCb(env, cb.id, "الريماتش للاعبين بس");
    if (d.status !== "done") return answerCb(env, cb.id, "التحدي لسه شغال");
    if (await duelBusyUser(env, chatId, tgId)) return answerCb(env, cb.id, "انت في تحدي شغال");
    const other = s === 1 ? { id: d.p2, name: d.p2n } : { id: d.p1, name: d.p1n };
    if (await duelBusyUser(env, chatId, other.id)) return answerCb(env, cb.id, "الخصم في تحدي تاني");
    await answerCb(env, cb.id, "ريماتش ⚔️");
    await api(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: msgId, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    return duelCreate(env, chatId, null, cb.from, other, d.kind, null);
  }
  if (d.status === "pending") {
    if (now - d.updated_at > DUEL_PENDING_MS) {
      await run(env, `UPDATE duels SET status = 'expired' WHERE id = ?`, d.id);
      await answerCb(env, cb.id, "التحدي انتهى وقته");
      return edit(env, chatId, msgId, `⌛ التحدي انتهى وقته من غير ما حد يقبله.`, []).catch(() => {});
    }
    if (act === "d") {
      if (tgId !== d.p1 && !(d.p2 && tgId === d.p2)) return answerCb(env, cb.id, "التحدي مش ليك");
      await run(env, `UPDATE duels SET status = 'declined' WHERE id = ?`, d.id);
      await answerCb(env, cb.id);
      return edit(env, chatId, msgId, tgId === d.p1 ? `التحدي اتلغى.` : `🙅 ${esc(d.p2n)} رفض التحدي.`, []).catch(() => {});
    }
    if (act === "a") {
      if (tgId === d.p1) return answerCb(env, cb.id, "مينفعش تقبل تحدي نفسك 🙂");
      if (d.p2 && tgId !== d.p2) return answerCb(env, cb.id, "التحدي ده لعضو تاني");
      if (await duelBusyUser(env, chatId, tgId, d.id)) return answerCb(env, cb.id, "انت في تحدي شغال");
      d.p2 = tgId; d.p2n = cb.from.first_name || cb.from.username || "لاعب";
      await duelInitState(env, d);
      d.status = "active";
      if (!(await duelSave(env, d, { status: "active", p2: d.p2, p2n: d.p2n }))) return answerCb(env, cb.id, "استنى لحظة");
      d.ver += 1;
      await answerCb(env, cb.id, "يلا ⚔️");
      const v = duelView(d);
      return edit(env, chatId, msgId, v.text, v.kb).catch(() => {});
    }
    return answerCb(env, cb.id);
  }
  if (act === "v") { // تحدي تاني بين نفس اللاعبين
    const sl = duelSlot(d, tgId);
    if (!sl) return answerCb(env, cb.id, "التحدي ده بين اتنين بس 👀");
    const other = sl === 1 ? d.p2 : d.p1, nm = sl === 1 ? d.p2n : d.p1n;
    if (!other) return answerCb(env, cb.id, "مفيش خصم في التحدي ده");
    if (await duelBusyUser(env, chatId, tgId, d.id)) return answerCb(env, cb.id, "انت في تحدي شغال دلوقتي، كمّله الأول");
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, `⚔️ <b>تحدي</b>\n${LINE}\n${esc(cb.from.first_name || "صاحبي")}، اختار اللعبة اللي هتتحدى بيها <b>${esc(nm || "خصمك")}</b>:`,
      duelKindKb(tgId, other)).catch(() => {});
  }
  if (d.status !== "active") return answerCb(env, cb.id, "التحدي ده خلص");
  const slot = duelSlot(d, tgId);
  if (!slot) return answerCb(env, cb.id, "التحدي ده بين اتنين بس 👀");
  // مهلة: لو التحدي واقف
  const idle = duelIdleMs(d.kind);
  if (now - (d.st.at || d.updated_at) > idle && act === "m") {
    let res;
    if (d.kind === "xo" || DX2[d.kind]) res = await duelFinish(env, d, d.st.turn === 1 ? 2 : 1, "timeout");
    else { d.status = "expired"; if (await duelSave(env, d, { status: "expired" })) res = { text: `⌛ التحدي اتلغى لأن محدش كمّل. مفيش نقاط.`, kb: [] }; }
    await answerCb(env, cb.id, "التحدي انتهى وقته");
    if (res) return edit(env, chatId, msgId, res.text, res.kb).catch(() => {});
    return;
  }
  if (act === "f") { // انسحاب
    const res = await duelFinish(env, d, slot === 1 ? 2 : 1, "forfeit");
    if (!res) return answerCb(env, cb.id, "استنى لحظة");
    await answerCb(env, cb.id, "انسحبت 🏳️");
    return edit(env, chatId, msgId, res.text, res.kb).catch(() => {});
  }
  if (act !== "m") return answerCb(env, cb.id);
  const arg = parts[3];
  const st = d.st; st.at = now;
  let done = null, pop = "";

  if (DX2[d.kind]) {
    const r = DX2[d.kind].move(d, slot, arg);
    if (r.err !== undefined) return answerCb(env, cb.id, r.err || undefined);
    done = r.done; pop = r.pop || "";
  } else if (d.kind === "xo") {
    const i = Number(arg);
    if (!Number.isInteger(i) || i < 0 || i > 8) return answerCb(env, cb.id);
    if (slot !== st.turn) return answerCb(env, cb.id, "استنى دورك");
    if (st.b[i] !== ".") return answerCb(env, cb.id, "الخانة دي مشغولة");
    const arr = st.b.split(""); arr[i] = slot === 1 ? "X" : "O"; st.b = arr.join("");
    const w = XO_WINS.find((c) => arr[c[0]] !== "." && arr[c[0]] === arr[c[1]] && arr[c[1]] === arr[c[2]]);
    if (w) done = { slot };
    else if (!st.b.includes(".")) done = { slot: 0 };
    else st.turn = st.turn === 1 ? 2 : 1;
  } else if (d.kind === "rps") {
    const c = Number(arg);
    if (!(c >= 0 && c <= 2)) return answerCb(env, cb.id);
    if (st["c" + slot] !== null) return answerCb(env, cb.id, "اخترت خلاص، استنى الخصم");
    st["c" + slot] = c; pop = "اخترت " + RPS[c];
    if (st.c1 !== null && st.c2 !== null) {
      const a = st.c1, b = st.c2;
      let msgR;
      if (a === b) msgR = `الجولة ${st.r}: ${RPS[a]} × ${RPS[b]} تعادل`;
      else if (RPS_WIN[a] === b) { st.s1++; msgR = `الجولة ${st.r}: ${RPS[a]} × ${RPS[b]} خدها ${esc(d.p1n)}`; }
      else { st.s2++; msgR = `الجولة ${st.r}: ${RPS[a]} × ${RPS[b]} خدها ${esc(d.p2n)}`; }
      st.last = msgR; st.c1 = null; st.c2 = null; st.r++;
      if (st.s1 >= 2) done = { slot: 1 }; else if (st.s2 >= 2) done = { slot: 2 };
      else if (st.r > 5) done = { slot: st.s1 === st.s2 ? 0 : st.s1 > st.s2 ? 1 : 2 };
    }
  } else if (d.kind === "dice") {
    if (st["v" + slot] !== null) return answerCb(env, cb.id, "رميت خلاص، استنى الخصم");
    st["v" + slot] = roll(); pop = "طلع " + st["v" + slot];
    if (st.v1 !== null && st.v2 !== null) {
      const a = st.v1, b = st.v2;
      if (a > b) st.s1++; else if (b > a) st.s2++;
      st.last = `الجولة ${st.r}: ${DICE[a - 1]} ${a} × ${DICE[b - 1]} ${b} ${a === b ? "تعادل" : "خدها " + esc(a > b ? d.p1n : d.p2n)}`;
      st.v1 = null; st.v2 = null; st.r++;
      if (st.r > 3) done = { slot: st.s1 === st.s2 ? 0 : st.s1 > st.s2 ? 1 : 2 };
    }
  } else {
    const c = Number(arg);
    if (!(c >= 0 && c <= 3)) return answerCb(env, cb.id);
    if (now - (st.qat || now) > DUEL_Q_MS && !st.wrong.length) { /* السؤال انتهى وقته: نعديه */
      st.last = `⏱ وقت السؤال خلص. الصح: <b>${esc(st.o[st.c])}</b>`; st.n++;
      if (st.n > st.total) done = { slot: st.s1 === st.s2 ? 0 : st.s1 > st.s2 ? 1 : 2 };
      else if (!(await duelNextQ(env, d))) done = { slot: st.s1 === st.s2 ? 0 : st.s1 > st.s2 ? 1 : 2 };
    } else {
      if (st.wrong.includes(slot)) return answerCb(env, cb.id, "غلطت في السؤال ده، استنى التاني");
      if (c === st.c) {
        st["s" + slot]++; pop = "صح ✅";
        st.last = `✅ ${duelName(d, slot)} جاوب صح: <b>${esc(st.o[st.c])}</b>`; st.n++;
      } else {
        st.wrong.push(slot); pop = "غلط ❌";
        if (st.wrong.length >= 2) { st.last = `❌ الاتنين غلطوا. الصح: <b>${esc(st.o[st.c])}</b>`; st.n++; }
        else st.last = `❌ ${duelName(d, slot)} غلط، الفرصة للتاني`;
      }
      if (st.wrong.length < 2 && c === st.c || st.wrong.length >= 2) {
        if (st.n > st.total) done = { slot: st.s1 === st.s2 ? 0 : st.s1 > st.s2 ? 1 : 2 };
        else if (!(await duelNextQ(env, d))) done = { slot: st.s1 === st.s2 ? 0 : st.s1 > st.s2 ? 1 : 2 };
      }
    }
  }

  if (done) {
    const res = await duelFinish(env, d, done.slot, "play");
    if (!res) return answerCb(env, cb.id, "استنى لحظة");
    await answerCb(env, cb.id, pop || undefined);
    let board = "";
    if (DX2[d.kind]) board = "\n" + DX2[d.kind].final(d);
    else if (d.kind === "xo") board = "\n" + [0,1,2].map((r) => [0,1,2].map((c) => ({ X: "❌", O: "⭕", ".": "▫️" }[d.st.b[r * 3 + c]])).join("")).join("\n");
    else if (d.st.last) board = "\n" + d.st.last;
    return edit(env, chatId, msgId, res.text + board, res.kb).catch(() => {});
  }
  if (!(await duelSave(env, d))) return answerCb(env, cb.id, "استنى لحظة");
  await answerCb(env, cb.id, pop || undefined);
  const v = duelView(d);
  return edit(env, chatId, msgId, v.text, v.kb).catch(() => {});
}

async function cmdForfeit(env, msg) {
  await duelInit(env);
  const chatId = msg.chat.id, me = msg.from.id;
  const row = await q1(env, `SELECT id FROM duels WHERE chat_id = ? AND status IN ('pending','active') AND (p1 = ? OR p2 = ?) LIMIT 1`, chatId, me, me);
  const reply = (t) => send(env, chatId, t, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  if (!row) return reply("مفيش تحدي شغال ليك.");
  const d = await duelLoad(env, row.id);
  if (d.status === "pending") {
    await run(env, `UPDATE duels SET status = 'declined' WHERE id = ?`, d.id);
    if (d.msg_id) await edit(env, chatId, d.msg_id, `التحدي اتلغى.`, []).catch(() => {});
    return reply("لغيت التحدي ✅");
  }
  const res = await duelFinish(env, d, me === d.p1 ? 2 : 1, "forfeit");
  if (!res) return reply("استنى لحظة وجرب تاني.");
  if (d.msg_id) await edit(env, chatId, d.msg_id, res.text, res.kb).catch(() => {});
  return reply("انسحبت 🏳️");
}

async function cmdDuels(env, msg) {
  await duelInit(env);
  const chatId = msg.chat.id;
  const rows = await (async () => {
    try { return (await env.DB.prepare(`SELECT w.tg_id, w.wins, w.played, COALESCE(u.first_name, cp.name) AS first_name FROM wins w
      LEFT JOIN users u ON u.tg_id = w.tg_id
      LEFT JOIN cpeople cp ON cp.chat_id = w.chat_id AND cp.tg_id = w.tg_id
      WHERE w.chat_id = ? AND w.kind = 'duel' ORDER BY w.wins DESC, w.played ASC LIMIT 10`).bind(chatId).all()).results || []; } catch (_) { return []; }
  })();
  const mine = await q1(env, `SELECT wins, played FROM wins WHERE chat_id = ? AND tg_id = ? AND kind = 'duel'`, chatId, msg.from.id);
  const lines = [`⚔️ <b>ترتيب التحديات</b>`, LINE];
  if (!rows.length) lines.push(`لسه محدش لعب تحدي. اكتب <code>/تحدي</code> وابدأ.`);
  rows.forEach((r, i) => lines.push(`${MEDALS[i] || (i + 1) + "."} ${esc(r.first_name || "عضو")} · فوز ${r.wins} من ${r.played}`));
  if (mine) lines.push(LINE, `انت: فوز ${mine.wins} من ${mine.played}`);
  return send(env, chatId, lines.join("\n"), null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

/* ================= إضافات: ألعاب كلمات، اقتصاد، استفتاءات، ملاحظات، جدولة ================= */

let XR_READY = false;
async function xInit(env) {
  if (XR_READY || !env.DB) return;
  const T = [
    `CREATE TABLE IF NOT EXISTS wg (chat_id INTEGER PRIMARY KEY, kind TEXT, ans TEXT, shown TEXT, msg_id INTEGER, pts INTEGER, expires INTEGER, started INTEGER)`,
    `CREATE TABLE IF NOT EXISTS xkv (k TEXT PRIMARY KEY, v TEXT, n INTEGER DEFAULT 0, updated_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS polls (id TEXT PRIMARY KEY, chat_id INTEGER, msg_id INTEGER, creator INTEGER, q TEXT, opts TEXT, votes TEXT, anon INTEGER, correct INTEGER, closed INTEGER DEFAULT 0, created_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS notes (chat_id INTEGER, name TEXT, body TEXT, by_id INTEGER, updated_at INTEGER, PRIMARY KEY(chat_id, name))`,
    `CREATE TABLE IF NOT EXISTS quotes (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, text TEXT, who TEXT, by_id INTEGER, created_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS sched (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, at INTEGER, every INTEGER DEFAULT 0, text TEXT, by_id INTEGER)`,
    `CREATE TABLE IF NOT EXISTS gtimer (chat_id INTEGER PRIMARY KEY, action TEXT, at INTEGER, by_id INTEGER)`,
    `CREATE TABLE IF NOT EXISTS rem (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, uid INTEGER, name TEXT, at INTEGER, text TEXT, done INTEGER DEFAULT 0, created_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS bday (chat_id INTEGER, tg_id INTEGER, md TEXT, name TEXT, PRIMARY KEY(chat_id, tg_id))`,
    `CREATE TABLE IF NOT EXISTS lott (chat_id INTEGER, tg_id INTEGER, tickets INTEGER DEFAULT 0, PRIMARY KEY(chat_id, tg_id))`,
    `CREATE TABLE IF NOT EXISTS giveaways (id TEXT PRIMARY KEY, chat_id INTEGER, msg_id INTEGER, creator INTEGER, prize TEXT, pts INTEGER DEFAULT 0, ents TEXT, closed INTEGER DEFAULT 0, created_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS econ_log (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id INTEGER, kind TEXT, a INTEGER, b INTEGER, n INTEGER, note TEXT, ts INTEGER)`,
    `CREATE TABLE IF NOT EXISTS titles (chat_id INTEGER, tg_id INTEGER, title TEXT, PRIMARY KEY(chat_id, tg_id))`,
    `CREATE TABLE IF NOT EXISTS auctions (id TEXT PRIMARY KEY, chat_id INTEGER, msg_id INTEGER, creator INTEGER, prize TEXT, pts INTEGER DEFAULT 0, top_id INTEGER DEFAULT 0, top_name TEXT, bid INTEGER DEFAULT 0, ends INTEGER, closed INTEGER DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS tours (id TEXT PRIMARY KEY, chat_id INTEGER, msg_id INTEGER, kind TEXT, size INTEGER, players TEXT, matches TEXT, round INTEGER DEFAULT 0, status TEXT, creator INTEGER, ver INTEGER DEFAULT 0, created_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS ach (chat_id INTEGER, tg_id INTEGER, key TEXT, ts INTEGER, PRIMARY KEY(chat_id, tg_id, key))`,
    `CREATE TABLE IF NOT EXISTS bets (duel_id TEXT, chat_id INTEGER, uid INTEGER, name TEXT, slot INTEGER, amt INTEGER, settled INTEGER DEFAULT 0, PRIMARY KEY(duel_id, uid))`,
    `CREATE TABLE IF NOT EXISTS market (id TEXT PRIMARY KEY, chat_id INTEGER, seller INTEGER, sname TEXT, text TEXT, price INTEGER, status TEXT, buyer INTEGER, msg_id INTEGER, created_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS warnpend (id TEXT PRIMARY KEY, chat_id INTEGER, admin_id INTEGER, target_id INTEGER, reason TEXT, created_at INTEGER)`,
  ];
  for (const sql of T) await env.DB.prepare(sql).run().catch(() => {});
  XR_READY = true;
}
const xrId = () => Math.random().toString(36).slice(2, 8);
const A2E = (s) => String(s || "").replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d));
const xpick = (a) => a[Math.floor(Math.random() * a.length)];
const ansKey = (s) => {
  let t = String(s == null ? "" : s)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  t = normAr(t);
  t = t.split(/\s+/).map((w) => w.replace(/^ال/, "")).join("");
  return t.replace(/[^\u0600-\u06FFa-z0-9]/g, "").replace(/^ال/, "");
};
async function kvGet(env, k) { return await q1(env, `SELECT v, n, updated_at FROM xkv WHERE k = ?`, k); }
async function kvSet(env, k, v, n) {
  await run(env, `INSERT INTO xkv (k, v, n, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v, n = excluded.n, updated_at = excluded.updated_at`, k, v == null ? "" : String(v), n || 0, Date.now());
}
async function cooled(env, key, secs) {
  const r = await kvGet(env, key);
  if (r && Date.now() - r.updated_at < secs * 1000) return Math.ceil((secs * 1000 - (Date.now() - r.updated_at)) / 1000);
  await kvSet(env, key, "", 0);
  return 0;
}
async function debit(env, chatId, uid, n, spent, why) {
  const v = clampB(toB(n)).toString();
  const r = await run(env, `UPDATE points SET points = points - CAST(? AS INTEGER), spent = spent + CAST(? AS INTEGER) WHERE chat_id = ? AND tg_id = ? AND points >= CAST(? AS INTEGER)`, v, spent ? v : "0", chatId, uid, v);
  const ok = !!(r && r.meta && r.meta.changes > 0);
  if (ok && why) await xrLog(env, chatId, "spend", uid, 0, n, why);
  return ok;
}
const xrReply = (env, msg, t, kb) => send(env, msg.chat.id, t, kb || null, { reply_to_message_id: msg.message_id }).catch(() => {});
const xrGroupOnly = () => false;  // كل الأوامر بقت شغالة في الخاص والجروب
const MAXB = 9223372036854775807n;   // أقصى عدد صحيح يقدر D1/SQLite يخزنه بالظبط
const toB = (v) => {
  if (typeof v === "bigint") return v;
  const s = String(v ?? 0).trim();
  if (/^-?\d+$/.test(s)) return BigInt(s);
  const n = Number(v);
  return BigInt(Number.isFinite(n) ? Math.trunc(n) : 0);
};
const rdiv = (a, b) => {                       // قسمة صحيحة بتقريب نص لفوق (round half up)
  const neg = a < 0n; const x = neg ? -a : a;
  const q = x / b, r = x % b;
  const o = (r * 2n >= b) ? q + 1n : q;
  return neg ? -o : o;
};
const clampB = (b) => (b > MAXB ? MAXB : (b < -MAXB ? -MAXB : b));
const nf = (v) => {
  let s = typeof v === "bigint" ? v.toString() : String(v ?? 0).trim();
  if (!/^-?\d+$/.test(s)) s = String(Math.round(Number(v) || 0));
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
};
const xrNum = (s) => { const m = A2E(s).match(/\d+/); return m ? parseInt(m[0], 10) : 0; };
const xrBig = (s) => { const m = A2E(s).match(/\d+/); return m ? BigInt(m[0]) : 0n; };
const xrLog = (env, chatId, kind, a, b, n, note) => run(env, `INSERT INTO econ_log (chat_id, kind, a, b, n, note, ts) VALUES (?, ?, ?, ?, ?, ?, ?)`, chatId, kind, a, b, n, note || null, Date.now());

/* ---------- ألعاب الكلمات: أول واحد يكتب الإجابة ---------- */
const WG_WORDS = ["مدرسة","سيارة","شجرة","كمبيوتر","طيارة","مكتبة","حديقة","مستشفى","برتقالة","شوكولاتة","جامعة","تليفزيون","ثلاجة","عصفورة","سلحفاة","فراشة","مفتاح","نافذة","كراسة","موبايل","مطبخ","صحراء","جزيرة","قمر","شمس","نخلة","قطر","ميناء","مطار","ملعب"];
const WG_COUNTRIES = [["EG","مصر","القاهرة"],["SA","السعودية","الرياض"],["AE","الإمارات","أبو ظبي"],["KW","الكويت","الكويت"],["QA","قطر","الدوحة"],["JO","الأردن","عمان"],["LB","لبنان","بيروت"],["SY","سوريا","دمشق"],["IQ","العراق","بغداد"],["PS","فلسطين","القدس"],["LY","ليبيا","طرابلس"],["TN","تونس","تونس"],["DZ","الجزائر","الجزائر"],["MA","المغرب","الرباط"],["SD","السودان","الخرطوم"],["OM","عمان","مسقط"],["YE","اليمن","صنعاء"],["TR","تركيا","أنقرة"],["FR","فرنسا","باريس"],["DE","ألمانيا","برلين"],["IT","إيطاليا","روما"],["ES","إسبانيا","مدريد"],["GB","بريطانيا","لندن"],["US","أمريكا","واشنطن"],["BR","البرازيل","برازيليا"],["JP","اليابان","طوكيو"],["CN","الصين","بكين"],["IN","الهند","نيودلهي"],["RU","روسيا","موسكو"],["CA","كندا","أوتاوا"]];
const WG_EMOJI = [
  ["🕌🌙", ["رمضان", "شهر رمضان", "ramadan"]],
  ["🐪🏜️", ["صحراء", "الصحراء", "desert"]],
  ["⚽🏆", ["كأس العالم", "كاس العالم", "المونديال", "worldcup"]],
  ["🍕🇮🇹", ["بيتزا", "بيتزة", "pizza"]],
  ["📚✏️", ["مدرسة", "المدرسة", "دراسة", "school"]],
  ["🌹💔", ["حب", "الحب", "love"]],
  ["🚗💨", ["سرعة", "السرعة", "سريع", "speed"]],
  ["🍯🐝", ["عسل", "honey"]],
  ["🌊🏖️", ["شاطئ", "الشاطئ", "بحر", "beach"]],
  ["🎂🎉", ["عيد ميلاد", "عيد الميلاد", "ميلاد", "birthday"]],
  ["📱💬", ["رسالة", "الرسالة", "شات", "message"]],
  ["☕📖", ["قهوة", "القهوة", "قراءة", "coffee"]],
  ["🐱🐭", ["قطة وفار", "قط وفار", "قطة", "catandmouse", "cat"]],
  ["🦁👑", ["ملك الغابة", "الأسد", "اسد", "lion"]],
  ["🏥💉", ["مستشفى", "المستشفى", "hospital"]],
  ["✈️🌍", ["سفر", "السفر", "travel"]],
  ["🌙⭐", ["ليل", "الليل", "night"]],
  ["🎓👨‍🎓", ["تخرج", "التخرج", "graduation"]],
];

// مرادفات الإجابات: كل دولة واسمها وعاصمتها بالعربي والإنجليزي وكل الأشكال الشائعة
const WG_HARD = new Set(["BR", "IN", "CN", "RU", "CA", "SD", "LY", "YE", "OM", "DZ", "TN", "KW", "QA"]);
const WG_X = {
  EG: { a: ["مصر", "egypt", "misr"], c: ["القاهرة", "cairo"] },
  SA: { a: ["السعودية", "سعودية", "المملكة العربية السعودية", "saudi", "ksa", "saudiarabia"], c: ["الرياض", "riyadh"] },
  AE: { a: ["الإمارات", "الامارات", "الامارات العربية المتحدة", "emirates", "uae", "unitedarabemirates"], c: ["أبو ظبي", "ابوظبي", "abudhabi"] },
  KW: { a: ["الكويت", "kuwait"], c: ["الكويت", "kuwaitcity", "kuwait"] },
  QA: { a: ["قطر", "qatar"], c: ["الدوحة", "doha"] },
  JO: { a: ["الأردن", "jordan"], c: ["عمان", "amman"] },
  LB: { a: ["لبنان", "lebanon"], c: ["بيروت", "beirut"] },
  SY: { a: ["سوريا", "syria"], c: ["دمشق", "damascus"] },
  IQ: { a: ["العراق", "iraq"], c: ["بغداد", "baghdad"] },
  PS: { a: ["فلسطين", "palestine"], c: ["القدس", "jerusalem"] },
  LY: { a: ["ليبيا", "libya"], c: ["طرابلس", "tripoli"] },
  TN: { a: ["تونس", "tunisia"], c: ["تونس", "tunis"] },
  DZ: { a: ["الجزائر", "algeria"], c: ["الجزائر", "algiers"] },
  MA: { a: ["المغرب", "morocco"], c: ["الرباط", "rabat"] },
  SD: { a: ["السودان", "sudan"], c: ["الخرطوم", "khartoum"] },
  OM: { a: ["عمان", "سلطنة عمان", "oman"], c: ["مسقط", "muscat"] },
  YE: { a: ["اليمن", "yemen"], c: ["صنعاء", "sanaa", "sana"] },
  TR: { a: ["تركيا", "تركية", "turkey", "turkiye"], c: ["أنقرة", "انقره", "ankara"] },
  FR: { a: ["فرنسا", "france"], c: ["باريس", "paris"] },
  DE: { a: ["ألمانيا", "جرمانيا", "germany", "deutschland"], c: ["برلين", "berlin"] },
  IT: { a: ["إيطاليا", "ايطاليا", "italy"], c: ["روما", "rome", "roma"] },
  ES: { a: ["إسبانيا", "اسبانيا", "spain", "espana"], c: ["مدريد", "madrid"] },
  GB: { a: ["بريطانيا", "بريطانبا", "المملكة المتحدة", "england", "britain", "uk", "unitedkingdom"], c: ["لندن", "london"] },
  US: { a: ["أمريكا", "اميركا", "الولايات المتحدة", "america", "usa", "unitedstates", "unitedstatesofamerica"], c: ["واشنطن", "واشنطن دي سي", "washington", "washingtondc"] },
  BR: { a: ["البرازيل", "brazil"], c: ["برازيليا", "brasilia"] },
  JP: { a: ["اليابان", "japan"], c: ["طوكيو", "tokyo"] },
  CN: { a: ["الصين", "china"], c: ["بكين", "بيجين", "beijing", "peking"] },
  IN: { a: ["الهند", "india"], c: ["نيودلهي", "نيودلهي", "newdelhi", "delhi"] },
  RU: { a: ["روسيا", "russia"], c: ["موسكو", "moscow"] },
  CA: { a: ["كندا", "canada"], c: ["أوتاوا", "اوتاوا", "ottawa"] },
};
const flagOf = (iso) => String.fromCodePoint(...[...iso].map((c) => 0x1F1E6 + c.charCodeAt(0) - 65));
const scrambleOf = (w) => { let s = w; for (let i = 0; i < 6 && s === w; i++) s = [...w].sort(() => Math.random() - 0.5).join(""); return s; };

async function wgNew(env, msg, kind) {
  if (kind === "hang") return hangStart(env, msg);
  if (kind === "chain") return chainStart(env, msg);
  await xInit(env);
  const chatId = msg.chat.id;
  const old = await q1(env, `SELECT * FROM wg WHERE chat_id = ?`, chatId);
  if (old && Date.now() < old.expires) return xrReply(env, msg, `في سؤال شغال دلوقتي 👆 جاوب عليه، أو اكتب <code>تخطي</code>.`);
  let q, ans, pts = 10, head;
  if (kind === "scr") { const w = xpick(WG_WORDS); head = "🔀 الكلمة المبعترة"; q = `رتّب الحروف دي لكلمة صح:\n<b>${esc([...scrambleOf(w)].join(" "))}</b>`; ans = [w]; pts = Math.min(30, Math.max(15, 15 + ([...w].length - 4) * 3)); }
  else if (kind === "emo") { const [e, a] = xpick(WG_EMOJI); head = "🧩 خمّن من الإيموجي"; q = `إيه المعنى؟\n<b>${e}</b>`; ans = Array.isArray(a) ? a.slice() : [a]; pts = 20 + Math.floor(Math.random() * 26); }
  else if (kind === "flag") {
    const c = xpick(WG_COUNTRIES); head = "🚩 مسابقة الأعلام"; q = `ده علم أنهي دولة؟\n<b>${flagOf(c[0])}</b>`;
    ans = [c[1], ...((WG_X[c[0]] || {}).a || [])];
    pts = (WG_HARD.has(c[0]) ? 20 : 10) + Math.floor(Math.random() * 11);
  } else if (kind === "cap") {
    const c = xpick(WG_COUNTRIES); head = "🏛 مسابقة العواصم"; q = `إيه عاصمة <b>${esc(c[1])}</b>؟`;
    ans = [c[2], ...((WG_X[c[0]] || {}).c || [])];
    pts = (WG_HARD.has(c[0]) ? 28 : 15) + Math.floor(Math.random() * 13);
  }
  else if (kind === "math") {
    const a = 2 + Math.floor(Math.random() * 40), b = 2 + Math.floor(Math.random() * 20), op = xpick(["+", "-", "×"]);
    const r = op === "+" ? a + b : op === "-" ? a - b : a * b; head = "🧮 سباق الحساب"; q = `احسب بسرعة: <b>${a} ${op} ${b}</b> = ؟`; ans = [String(r)];
    pts = op === "×" ? 25 + Math.floor(Math.random() * 11) : 10 + Math.floor(Math.random() * 16);
  } else { const w = xpick(WG_WORDS); head = "⚡ سباق الكلمات"; q = `أول واحد يكتب الكلمة دي صح:\n<b>${esc(w)}</b>`; ans = [w]; pts = 10 + Math.floor(Math.random() * 11); }
  const text = [head, LINE, q, ``, `<i>أول إجابة صح = +${pts} نقاط · عندكم 45 ثانية</i>`].join("\n");
  const started = Date.now(), exp = started + 45000;
  let ins = null, insErr = "no-db";
  if (env.DB) {
    try {
      ins = await env.DB.prepare(`INSERT INTO wg (chat_id, kind, ans, shown, msg_id, pts, expires, started) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(chat_id) DO UPDATE SET kind = excluded.kind, ans = excluded.ans, shown = excluded.shown, msg_id = excluded.msg_id, pts = excluded.pts, expires = excluded.expires, started = excluded.started`)
        .bind(chatId, kind, JSON.stringify(ans), q, null, pts, exp, started).run();
    } catch (e) { insErr = String((e && e.message) || e).slice(0, 200); }
  }
  if (!ins) {
    await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, 'wg:insert', ?)`, chatId, insErr).catch(() => {});
    return send(env, chatId, `معلش، حصلت مشكلة لحظية — ابعت الأمر تاني بعد ثانية 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  const r = await send(env, chatId, text, [[{ text: "⏭ تخطي", callback_data: `p:xp:wskip:${started}` }]]).catch(() => null);
  if (r && r.message_id) await run(env, `UPDATE wg SET msg_id = ? WHERE chat_id = ? AND started = ?`, r.message_id, chatId, started);
}
async function wgInput(env, msg) {
  if (!env.DB || !msg.text || msg.text.startsWith("/")) return false;
  await xInit(env);
  const g = await q1(env, `SELECT * FROM wg WHERE chat_id = ?`, msg.chat.id);
  if (!g) return false;
  const t = msg.text.trim();
  if (Date.now() > g.expires) {
    const ans = JSON.parse(g.ans);
    await run(env, `DELETE FROM wg WHERE chat_id = ?`, msg.chat.id);
    await send(env, msg.chat.id, `⏱ الوقت خلص. الإجابة كانت: <b>${esc(ans[0])}</b>`).catch(() => {});
    return true;
  }
  if (ansKey(t) === "تخطي") return wgSkip(env, msg.chat.id, msg);
  if (g.kind === "hang" && /^[\u0621-\u064A]$/.test(t)) return hangGuess(env, msg, g, t);
  if (g.kind === "chain") return chainWord(env, msg, g, t);
  const ans = JSON.parse(g.ans);
  if (!ans.some((a) => ansKey(a) === ansKey(t))) {
    // إجابة غلط: بنمسك الرسالة (مش بتعدي على الأوامر) وبنرد تنبيه خفيف
    const w = await cooled(env, `wgwarn:${msg.chat.id}`, 4).catch(() => 0);
    if (!w) {
      const left = Math.max(1, Math.ceil((g.expires - Date.now()) / 1000));
      await send(env, msg.chat.id, `❌ مش الإجابة الصح — جرّب تاني، فاضل <b>${left}</b> ثانية.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
    }
    return true;
  }
  const r = await run(env, `DELETE FROM wg WHERE chat_id = ? AND started = ?`, msg.chat.id, g.started);
  if (!(r && r.meta && r.meta.changes > 0)) return true;
  await addPoints(env, msg.chat.id, msg.from.id, g.pts).catch(() => {});
  await run(env, `INSERT INTO wins (chat_id, tg_id, kind, wins, played) VALUES (?, ?, 'word', 1, 1)
    ON CONFLICT(chat_id, tg_id, kind) DO UPDATE SET wins = wins + 1, played = played + 1, updated_at = datetime('now')`, msg.chat.id, msg.from.id);
  await achCheck(env, msg.chat.id, msg.from.id).catch(() => {});
  const pl = await pointsLine(env, msg.chat.id, msg.from.id, g.pts);
  const secs = Math.max(1, Math.round((Date.now() - g.started) / 1000));
  await send(env, msg.chat.id, `🏆 <b>${esc(msg.from.first_name || "صاحبي")}</b> جاوب صح في ${secs} ثانية!\nالإجابة: <b>${esc(ans[0])}</b>\n${pl}`, [[{ text: "🔁 جولة تانية", callback_data: `p:xp:wn:${g.kind}` }]], { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}
async function wgSkip(env, chatId, msg, started) {
  const g = await q1(env, `SELECT * FROM wg WHERE chat_id = ?`, chatId);
  if (!g) {
    return send(env, chatId, `مفيش سؤال شغال دلوقتي 🙂\nابعت <code>اعلام</code> أو <code>عواصم</code> أو <code>حسبة</code> تبدأ واحد جديد.`,
      [[{ text: "🚩 سؤال أعلام", callback_data: "p:xp:wn:flag" }, { text: "🏛 عواصم", callback_data: "p:xp:wn:cap" }]]).catch(() => {});
  }
  if (started && String(g.started) !== String(started)) {
    const live = Date.now() < g.expires;
    return send(env, chatId, live
      ? `السؤال ده قديم خلاص — شوف آخر سؤال فوق 👆`
      : `السؤال ده قديم خلاص.`).catch(() => {});
  }
  const ans = (() => { try { return JSON.parse(g.ans); } catch (_) { return []; } })();
  await run(env, `DELETE FROM wg WHERE chat_id = ? AND started = ?`, chatId, g.started);
  const late = Date.now() > g.expires;
  return send(env, chatId, `${late ? "⏱ الوقت كان خلص" : "⏭ اتخطت"}. الإجابة كانت: <b>${esc(ans[0] || "؟")}</b>`,
    [[{ text: "🔁 سؤال جديد", callback_data: `p:xp:wn:${g.kind}` }]]).catch(() => {});
}
const cmdScr = (env, msg) => xrGroupOnly(env, msg) || wgNew(env, msg, "scr");
const cmdEmo = (env, msg) => xrGroupOnly(env, msg) || wgNew(env, msg, "emo");
const cmdFlag = (env, msg) => xrGroupOnly(env, msg) || wgNew(env, msg, "flag");
const cmdCap = (env, msg) => xrGroupOnly(env, msg) || wgNew(env, msg, "cap");
const cmdMath = (env, msg) => xrGroupOnly(env, msg) || wgNew(env, msg, "math");
const cmdRace = (env, msg) => xrGroupOnly(env, msg) || wgNew(env, msg, "race");

/* ---------- ألعاب تليجرام الجاهزة: ماكينة، سلة، سهام، كورة ---------- */
async function cmdDiceGame(env, msg, emoji) {
  await xInit(env);
  if (xrGroupOnly(env, msg)) return;
  const wait = await cooled(env, `dg:${msg.chat.id}:${msg.from.id}:${emoji}`, 20);
  if (wait) return xrReply(env, msg, `استنى ${wait} ثانية وجرب تاني ⏳`);
  let res;
  try { res = await api(env, "sendDice", { chat_id: msg.chat.id, emoji, reply_to_message_id: msg.message_id }); } catch (_) { return; }
  const v = res && res.dice && res.dice.value;
  await new Promise((r) => setTimeout(r, 3600));
  let pts = 0, label = "";
  if (emoji === "🎰") { if (v === 64) { pts = 100; label = "🎉 جاكبوت! ٣ سبعات"; } else if ([1, 22, 43].includes(v)) { pts = 30; label = "🎊 ٣ زي بعض!"; } else label = "معلش، المرة الجاية"; }
  else if (emoji === "🏀") { if (v >= 4) { pts = v === 5 ? 20 : 15; label = "🏀 دخلت السلة!"; } else label = "طلعت بره"; }
  else if (emoji === "🎯") { if (v === 6) { pts = 25; label = "🎯 في النص بالظبط!"; } else if (v >= 4) { pts = 10; label = "قريبة جداً"; } else label = "بعيدة شوية"; }
  else { if (v >= 4) { pts = 15; label = "⚽ جوووول!"; } else label = "خبطت العارضة"; }
  if (pts) await addPoints(env, msg.chat.id, msg.from.id, pts).catch(() => {});
  const pl = pts ? await pointsLine(env, msg.chat.id, msg.from.id, pts) : "";
  return send(env, msg.chat.id, [`<b>${esc(msg.from.first_name || "")}</b>: ${label}`, pl].filter(Boolean).join("\n"), null, { reply_to_message_id: msg.message_id }).catch(() => {});
}
const cmdSlot = (env, msg) => cmdDiceGame(env, msg, "🎰");
const cmdBasket = (env, msg) => cmdDiceGame(env, msg, "🏀");
const cmdDarts = (env, msg) => cmdDiceGame(env, msg, "🎯");
const cmdFootball = (env, msg) => cmdDiceGame(env, msg, "⚽");
async function cmdCoin(env, msg) {
  const side = Math.random() < 0.5 ? "👑 ملك" : "✍️ كتابة";
  return xrReply(env, msg, `🪙 ${side}`);
}

/* ---------- صراحة / تفضّل / عمري ما ---------- */
/* ---------- بنك «صراحة»: 1000 سؤال في البوت (مش مولّد وقت التشغيل) ---------- */
const SR_TIERS = {
  light: ["بتفضل تصحى بدري ولا تسهر؟","إيه أكتر حاجة بتخليك تحس إنك ضيعت وقتك؟","إيه أحلى مفاجأة حصلت لك؟","إيه اللي بيخليك تحب القهوة؟","مين في الجروب بتحس إنك مرتاح معاه؟","إمتى آخر مرة قلت لحد إنك بتحبه؟","إمتى آخر مرة شربت شاي على القهوة برة؟","إيه اللي بيخليك تحب الصيف؟","إيه أكتر حاجة بتخليك تحب الصحرا؟","إيه أكتر حاجة بتخليك تحب الحر؟","إيه أكتر حاجة بتخليك تحب يوم الخميس؟","إمتى آخر مرة سمعت ألبوم كامل مرة واحدة؟","إيه أكتر حاجة بتخليك تحب الأكل برة؟","إيه موقفك من اللي بيتكلم في تليفون حد من غير إذنه؟","إيه أحسن حاجة في البوت ده؟","إيه موقفك من اللي بيقاطع الكلام دايماً؟","إيه موقفك من اللي بيقطع الصف؟","إيه الحاجة اللي نفسك تتضاف للبوت؟","لو خيروك تشتغل شغل بتحبه بفلوس قليلة أو شغل مش بتحبه بفلوس كتير؟","إيه الحاجة اللي بتخليك تلعب «صراحة»؟","مين في الجروب ده نفسك تقعد معاه قعدة طويلة؟","إزاي بتتصرف لو حد طلب منك فلوس ومش هترجع؟","احكيلي عن موقف حد وقف معاك ومش هتنساه.","بتفضل تشتغل لوحدك ولا في فريق؟","إيه موقفك من اللي بيقعد على الكرسي وميسيبش مكان للي أكبر منه؟","لو حد طلب منك تحكي حاجة محرجة، هتعمل إيه؟","فاكر أول يوم في الكلية أو الشغل؟","إيه أكتر حاجة بتخليك تحب ترجع من السفر؟","إيه اللي بيخليك تكره الصبح؟","مين هتختار معاك في جزيرة مهجورة؟","مين في الجروب بيحترم الناس؟","مين في الجروب بيشجع الناس؟","لو خيروك بين تشتغل شغل بتحبه بفلوس قليلة وشغل مش بتحبه بفلوس كتير، تختار إيه؟","إيه طقسك الصبح قبل ما تخرج؟","بتخاف تفقد إيه في نفسك؟","مين أكتر حد بتحس إنه فاهمك من غير كلام؟","إيه أحسن مكان قعدت فيه في حياتك؟","لو حد قاطعك وانت بتحكي حاجة مهمة، هتعمل إيه؟","إيه أسوأ حاجة عملتها في جروب واتساب؟","لو تختار سنة من حياتك تعيشها تاني، تختار أنهي؟","بتفضل تاكل في البيت ولا برة؟","إيه آخر حاجة اشتريتها وانت مبسوط بيها؟","إيه آخر صورة خليتها خلفية للموبايل وليه؟","إيه اللي بيخليك تحب الأجازة؟","مين أكتر حد نفسك تشكره ومش عارف تقول له؟","إيه الحاجة اللي مش هتشتريها أونلاين أبداً؟","احكيلي عن يوم حسيت فيه إنك كبرت.","لو تقدر تمسح حاجة واحدة من حياتك، هتمسح إيه؟","فين بتحس إنك في بيتك أكتر من بيتك؟","إيه الحاجة اللي بتعملها في أي بلد تروحها؟","إيه أكتر حاجة بتخليك تفتح المزاج؟","إيه اللي بيخليك تحب يوم الجمعة؟","إيه أكتر حاجة بتخليك تحب الجبل؟","إمتى آخر مرة دخلت مكان أول مرة؟","كام مرة عملت حاجة عشان ترضي حد وندمت؟","إيه أحسن سؤال جاوبت عليه هنا؟","مين الشخص اللي لو اتصل في ٣ الصبح هتجاوب؟","بتفتكر إيه عن أول مرة ركبت فيها عجلة؟","إيه أكتر حاجة بتخليك تحب الشاي؟","مين صاحبك اللي بتسمع كلامه في الفلوس؟","لو تعمل جروب جديد، هتجيب مين معاك؟","مين صاحبك اللي بتكلمه أي وقت من غير حساب؟","إيه أكتر حاجة اتعلمتها من غلطة في الشغل؟","إيه أول حاجة بتعملها لما تتخانق مع حد؟","إمتى آخر مرة قعدت مع صحابك من غير موبايل؟","إيه الحاجة اللي مش هتسامح فيها أبداً؟","إيه موقفك من اللي بيحجز مكان بالفوطة على البحر؟","تحب لو تعرف كل حاجة عن الناس من أول مرة؟","لو خيروك تسافر بكرة وما ترجعش، هتوافق؟","إيه الحاجة اللي بتعملها لما حد يمدحك؟","إيه موقفك من اللي بيضحك على الناس قدامهم؟","إيه الحاجة اللي بتخليك تكره يوم الاتنين؟","إيه الحاجة اللي بتخليك تحس إن حد فاهمك؟","إيه اللي بيخليك تحس إنك لسه صغير؟","إمتى آخر مرة طبطبت على حد محتاج؟","إيه الحاجة اللي بتطلبها وانت زهقان من الأكل؟","إيه رأيك في الطلبة اللي بيشتغلوا ويدرسوا؟","مين هتختار يبقى شريكك في مشروع؟","بتفتكر إيه عن أول صاحب ليك؟","مين في الجروب ده نفسك تعرفه أكتر؟","إيه أكتر حاجة بتخليك تتعصب في المواصلات؟","إيه المفاجأة اللي نفسك تعملها لحد؟","إمتى آخر مرة لبست حاجة جديدة؟","إيه الحاجة اللي بتشتريها أونلاين أكتر من أي حاجة؟","إمتى آخر مرة نميت بدري وصحيت مرتاح؟","مين في الجروب بيسمع أكتر من ما بيتكلم؟","إيه أكتر حاجة بتخليك تحب السفر؟","كام مرة قلت هبدأ من بكرة ومابدأتش؟","إيه أكتر موقف الجروب ده ضحك فيه كله؟","إيه أكتر حاجة بتخليك تحس إنك ضيعت يوم؟","فين أحلى مكان فطرت فيه؟","إيه أحلى حاجة في البحر؟","إيه الحاجة اللي بتشتريها وانت زهقان؟","مين في الجروب بيعرف يلم الجروب؟","إيه اللي بيخليك تحب الرجوع للشغل؟","مين أكتر حد بيعرف يضحكك من غير ما يتكلم؟","لو خيروك تنسى سنة من حياتك، تنسى أنهي؟","إيه الإيموجي اللي بيكرهوك عليه أصحابك؟","إيه أحب هدية خدتها من حد بيحبك؟","لو اتأخرت على معاد مهم، هتعمل إيه؟","إيه الحاجة اللي بتخليك تحب ترجع البيت؟","إيه خطتك عشان توصل للي عايزه؟","لو تفتح مطعم، هتعمل إيه؟","إيه أول حاجة بتعملها بعد ما تصحى؟","إمتى آخر مرة اتكلمت مع حد من زمان؟","لو حد مدحك قدام ناس كتير، هتعمل إيه؟","فاكر أول فلوس كسبتها من إيه؟","لو حد سألك سؤال مش عايز تجاوب عليه، هتعمل إيه؟","إيه أكتر حاجة بتخليك تحس إنك محتاج تنام؟","عندك صورة قديمة مش قادر تمسحها ليه؟","كام مرة ضحكت في موقف لازم فيه جدية؟","احكيلي عن أكلة بتفتكرها من طفولتك.","إيه اللي بيخليك تقفل الموبايل وتزهق؟","إيه الحاجة اللي بتخليك تحس إنك لسه صغير؟","إيه أحسن كومنت وصل لك؟","احكيلي عن صاحب قديم مش بتشوفه وبتفتكره.","إيه أكتر حاجة بتخليك تحب القعدة في البيت؟","إمتى آخر مرة اكلت أكلة بتفتكرها من طفولتك؟","إيه أكتر حاجة بتعملها عشان ترتاح؟","لو تبقى مشهور، عايز تبقى مشهور بإيه؟","إيه آخر حاجة ضحكت عليها في التيك توك؟","مين أكتر حد بتحب تقعد معاه ساكت؟","تحب لو تقدر تختفي يوم كامل من غير ما حد يسأل؟","مين الشخص اللي نفسك تشتغل معاه؟","لو نسيت اسم حد قدامه، هتعمل إيه؟","مين آخر شخص بعتله رسالة وهو مش هيرد؟","مين في الجروب بتحس إنه صادق؟","لو تفتح مشروع صغير بكرة، هيكون إيه؟","مين في الجروب لو اتكلم كل الناس تسمع؟","عندك حاجة في البيت بتحبها أكتر من غيرها؟","بتعمل إيه لو صحيت ولقيت نفسك في بلد مش عارفها؟","إيه أكتر حاجة بتخليك تحب الفطار؟","إيه أول حاجة بتعملها لما توصل البيت؟","فين بتحب تشتري حاجاتك؟","إيه الحاجة اللي بتكتبها وبعدين تمسحها قبل ما تبعتها؟","إمتى آخر مرة جربت مطعم جديد؟","إيه اللي بيخليك تحب البحر؟","لو تقدر تتعلم حاجة في يوم واحد، هتتعلم إيه؟","إيه أكتر حاجة بتخليك تحب القهوة؟","لو لقيت نفسك لوحدك في مدينة غريبة، هتعمل إيه؟","إيه أول حاجة بتفكر فيها قبل ما تنام؟","إمتى آخر مرة خرجت من غير موبايل؟","مين هتختار يبقى معاك في يوم صعب؟","بتخاف تقول إيه قدام أهلك؟","إيه آخر حاجة عملت فيها حاجة غلط وعرفت بعدين؟","عندك حاجة بتخاف تعملها لوحدك؟","إيه أول حاجة فاكرها من طفولتك؟","عمرك قلت لحد رأيك فيه وندمت؟","بتخاف من إيه أكتر: الفشل ولا إنك متجربش؟","لو حد طلب منك رأيك في حاجة عملها، هتعمل إيه؟","إمتى آخر مرة قعدت في مكان هادي لوحدك؟","بتخاف من إيه في المواصلات؟","إيه رأيك في التيك توك؟","إيه أسوأ حاجة في السوشيال ميديا؟","فاكر أول مرة حد قال لك إنك كبرت؟","إيه أكتر حاجة بتخليك تحب البرد؟","مين في الجروب بيعرف يهدي الموقف؟","إيه أكتر حاجة بتعصبك في الشارع؟","مين أكتر حد بيثق فيك؟","إيه أحلى حاجة عملها لك صاحب من غير ما تطلب؟","مين أكتر شخص سامحت أكتر من مرة؟","إيه الأكلة اللي بتخاف تجربها؟","إيه الحاجة اللي لسه فاكرها من أول يوم شغل؟","لو حد طلب منك تساعده في يوم أجازتك، هتعمل إيه؟","لو نسيت موبايلك في البيت، هتعمل إيه؟","إيه أحسن قرار خدته في حياتك؟","إيه أكتر أمر في البوت بتستخدمه؟","لو حد زعق فيك في المواصلات، هتعمل إيه؟","إيه أغلى حاجة اشتريتها؟","إيه الحاجة اللي بتخليك تغار؟","مين في الجروب بيفتكر التفاصيل؟","لو جالك ضيف من غير معاد، هتعمل إيه؟","لو صاحبك نسي معاد مهم بينكم، هتعمل إيه؟","كام مرة خرجت من البيت ونسيت حاجة مهمة؟","إيه أكتر حاجة بتخليك تحب الصبح؟","إيه الحاجة اللي بتنساها دايماً؟","إيه أكتر حاجة بتخليك تحب الأجازة؟","إيه خطتك لو الفلوس خلصت في نص الشهر؟","إيه رأيك في اللي بيسافر لوحده؟","لو تسيب موبايلك أسبوع، هتعمل إيه في الوقت؟","بتعمل إيه لو حد قاطعك وانت بتحكي حاجة مهمة؟","إيه أحلى حاجة في القاهرة؟","لو لقيت محفظة فيها فلوس في الشارع، هتعمل إيه؟","إيه أسوأ موقف حصلك في الشغل؟","ليه بتكره يوم الاتنين أكتر من باقي الأيام؟","إيه اللي بيخليك تفضل في البيت وانت عايز تخرج؟","إيه أكتر حاجة بتخليك تحب الأكل في البيت؟","مين بيطبخ أحسن في بيتكم؟","مين في الجروب بتحس إنه شبهك؟","إيه الحاجة اللي لازم تعملها قبل ما تنام؟","إيه الحاجة اللي بتخليك تبتسم لوحدك؟","إيه اللي بيمنعك تنام بالليل؟","إيه رأيك في الأكل برة كل يوم؟","إيه أكتر حاجة بتخليك تحب الرجوع للشغل؟","مين في الجروب نفسك تقعد معاه قعدة طويلة؟","إيه الحاجة اللي بتخليك تثق في حد من أول مرة؟","إيه رأيك في الزواج المبكر؟","إيه اللي بيخليك تحب الخروج؟","إيه موقفك من اللي بيوعد وما ينفذش؟","إيه اللي بيخليك تحب الشتا؟","لو تشتغل في أي مجال من غير ما تفكر في الفلوس، تختار إيه؟","إيه آخر فيلم شفته وعجبك؟","إيه اللي بيخليك تحب الصبح؟","بتفتكر إيه عن أول مرة حد قال لك لأ؟","إيه الحاجة اللي بتخليك تسيب جروب؟","إيه آخر حاجة بحثت عنها على جوجل؟","مين في الجروب نفسك تعرفه أكتر؟","إيه أحسن صورة صورتها وانت فاكرها؟","كام مرة بتفتح الموبايل في الساعة تقريباً؟","عمرك كدبت كدبة بيضا وحصلت مشكلة؟","إمتى آخر مرة مشيت على الكورنيش؟","إيه أكتر حاجة بتخليك تحب يوم الجمعة؟","إيه أكتر حاجة بتخليك تفتكر طفولتك؟","مين أكتر حد بتخاف تزعله؟","إيه اللي بتعمله لما تكون لوحدك في البيت؟","إيه أحسن قرار مالي خدته؟","عمرك صرفت فلوس على حاجة استخدمتها مرة واحدة؟","لو المدير قال لك إن شغلك مش عاجبه، هتعمل إيه؟","مين في الجروب ده لو اتكلم كل الناس تسمع؟","إيه أحلى كلمة سمعتها من حد؟","إيه المادة اللي كنت بتحبها وليه؟","مين صاحبك اللي بيعرف يكتم السر؟","إمتى آخر مرة عملت حاجة أول مرة في حياتك؟","بتفضل تكلم حد في التليفون ولا تكتب له؟","مين في الجروب نفسك تسافره معاك؟","إيه أول حاجة بتعملها لما تفتح الموبايل؟","إيه أحسن نصيحة خدتها من حد غريب؟","إيه أكتر حاجة بتخليك تسكت في الجروب؟","بتخاف من إيه لما تكون لوحدك في البيت؟","إيه اللي بيخليك تفتكر طفولتك؟","تحب لو تقدر تفهم كل لغة من غير ما تدرسها؟","فاكر أول مرة عيطت من فيلم؟","إيه أحسن رحلة رحتها ومع مين؟","إيه أول حاجة اشتريتها بفلوسك؟","إيه أسوأ عادة عندك وعارف إنها وحشة؟","إيه أحلى فطار أكلته في حياتك؟","إيه الحاجة اللي بتأجلها لآخر لحظة؟","ليه بتحب القعدة لوحدك أحياناً؟","إزاي بتقنع حد إنك صح من غير خناقة؟","لو عندك ساعة واحدة فاضية كل يوم، هتعمل فيها إيه؟","إيه أكتر حاجة بتخليك تحب العشا؟","إيه الأكلة اللي مش هتزهق منها أبداً؟","مين في الجروب بيسأل أسئلة حلوة؟","لو خيروك تعرف كل حاجة عن المستقبل، هتوافق؟","إيه رأيك في الشغل من البيت؟","إيه أول مرة حسيت إنك بتحب حد؟","فاكر أول مرة اتخانقت مع صاحبك؟","مين في الجروب بيعرف يضحك الناس؟","لو التليفون فصل وانت في مكالمة مهمة، هتعمل إيه؟","عمرك سافرت لوحدك؟ كانت التجربة إيه؟","إيه أكتر حاجة بتخليك تحب تروح الشغل؟","عمرك عملت حاجة عشان حد يبطل يزعلك؟","لو حد طلب منك تغير رأيك في حاجة مقتنع بيها، هتعمل إيه؟","إيه موقفك من اللي بيصوّر الناس في المواصلات من غير إذن؟","إيه أحسن يوم في الأسبوع عندك وليه؟","بتعمل إيه لو لقيت رسالة في تليفون حد غريب؟","إيه اللي بيخليك تحب السفر؟","إيه خطتك في الأجازة الجاية؟","إزاي بتفضي دماغك لما تكون مليانة؟","عمرك شجعت فريق وخسر وخدت على قلبك؟","بتعمل إيه لو حد مدحك قدام الناس؟","فين آخر مكان خرجت فيه وكان حلو؟","إيه الحاجة اللي لو شفتها في حد مش هتكلمه تاني؟","مين في الجروب بيعرف يكتم السر؟","ليه بتحب تسمع أكتر من ما تتكلم؟","إيه موقفك من اللي بيسمع أغاني بصوت عالي في المواصلات؟","إيه أسوأ أكلة جربتها؟","إيه اللي بيخل��ك تحس إنك كبرت؟","لو لقيت صاحبك بيكدب عليك، هتعمل إيه؟","إيه الحاجة اللي بتشتريها غالي وعشان اسمها بس؟","إيه أحلى حاجة في الجبل؟","لو الشغل طلب منك حاجة في آخر دقيقة، هتعمل إيه؟","إيه خطتك لو خسرت شغلك بكرة؟","إيه أكتر نوع صور في معرض موبايلك؟","إيه أكتر حاجة بتعملك توتر؟","إيه الحاجة اللي بتخجلك في شكلك؟","لو خيروك تعيش في مدينة كبيرة ولا قرية هادية، تختار إيه؟","مين هتختار يقف جنبك في مشكلة كبيرة؟","مين في الجروب نفسك تشتغل معاه؟","إيه اللي بيخليك تفتح الموبايل كل شوية؟","مين هتختار يبقى محاميك لو اتهمت في حاجة؟","إيه اللي بيخليك تحب القعدة في البيت؟","إيه الحاجة اللي بتجذبك في أي حد؟","إيه اللي بيخليك تحس إنك عايز تبدأ من جديد؟","إيه أغبى حاجة اشتريتها وندمت؟","لو تقدر تغير حاجة في شكلك، تغير إيه؟","مين في العيلة شبهك في الطبع؟","إيه أغرب حاجة أكلتها وانت مش عارف هي إيه؟","لو معاك تذكرة سفر لأي مكان بكرة، تروح فين؟","مين آخر شخص ضحكك لحد ما بطنك وجعتك؟","إيه أسوأ كومنت وصلك وعمل فيك إيه؟","إيه الحاجة اللي بتعملها لما تحس إنك خلاص تعبت؟","احكيلي أكتر موقف محرج حصلك قدام ناس كتير.","لو صحيت ولقيت الجو مطر، هتعمل إيه؟","إزاي بتتعامل مع حد بيقاطعك وانت بتتكلم؟","إيه أكتر حاجة بتضحكك في المواصلات؟","إيه اللي بيخليك تحب نفسك شوية؟","لو تقدر ترجع حاجة واحدة في حياتك، ترجع إيه؟","إيه أكتر حاجة بتخليك تحب الخروج؟","إيه اللي بتعمله لما صاحبك يطلب منك سر ومش عايز تقوله؟","إيه أكتر حاجة بتخليك تفتح الجروب ده؟","لو تسافر بكرة، تروح فين؟","إيه الحاجة اللي بتعملها لما تحس إنك مبسوط زيادة؟","إيه الحاجة اللي بتخليك تحس بالأمان مع حد؟","احكيلي عن أول مرة اتشجعت تعمل فيها حاجة لوحدك.","إيه أكتر حاجة بتخليك تحب الشتا؟","كام مرة صرفت أكتر من اللي كنت مخطط له؟","إيه آخر فيديو ضحكت عليه لحد ما عينك دمعت؟","مين هتختار يقول رأيه فيك بصراحة؟","تحب لو تقدر ترجع تتكلم مع نفسك وانت صغير؟","إيه أحسن طريقة بتذاكر بيها؟","إمتى آخر مرة سافرت مكان بعيد؟","بتعمل إيه لو المدير قال لك إن شغلك مش عاجبه؟","لو تختار مادة تدرسها تاني، تختار إيه؟","إيه موقفك من اللي بياخد فلوس من أصحابه وما يرجعش؟","إيه الحاجة اللي بتعملها لما تكون مضايق ومش عارف تقول؟","تحب لو تقدر توقف الزمن ساعة كل يوم؟","لو صاحبك غلط في حقك، بتصالحه ولا بتستنى؟","إمتى آخر مرة سامحت حد؟","بتفضل تقرا كتاب ولا تتفرج على فيلم؟","لو لقيت رسالة غريبة على موبايلك، هتعمل إيه؟","إيه أحلى حاجة في الصعيد؟","مين بيعرف يزعّلك في ثانية؟","إيه أحسن حاجة حصلت لك الأسبوع ده؟","إيه أكتر حاجة بتخليك تحب المطر؟","بتعمل إيه لو صاحبك طلب منك سلفة كبيرة؟","ليه الناس بتثق فيك بسرعة؟","إيه أحسن أكلة أكلتها برة البيت؟","ليه بتخاف تقول لأ للناس؟","بتعمل إيه لو حد اتكلم عليك من ورا ظهرك؟","إيه خطتك للسنة الجاية؟","فاكر أول مرة حد خذلك؟","بتوفر فلوس ولا بتخلص أول الشهر؟","إيه اللي بتشتريه دايماً وانت مش محتاجه؟","إيه الحاجة اللي بتدفع فيها فلوس ومش بتستفيد منها؟","بتعمل إيه لو المطعم جاب لك أكل غلط؟","فين بتحب تقعد لما تكون مضايق؟","عندك أغنية بترجعك لزمن معين؟","ليه بتفضل الشتا على الصيف أو العكس؟","إمتى آخر مرة نمت بدري وصحيت مرتاح؟","إيه الحاجة اللي بتخليك تلف وتدور في الجواب؟","إيه اللي بيخليك تفتكر بيت جدتك؟","لو تعرف تعيش في أي مدينة في العالم، تختار فين؟","إمتى آخر مرة ضحكت على نفسك؟","إيه رأيك في اللي بيصرف راتبه أول أسبوع؟","إيه المشروب اللي بيمثل مزاجك؟","إيه أحلى حاجة في الإسكندرية؟","بتاكل قبل ما تنام؟ لو أيوه، إيه؟","إيه أول حاجة هتعملها بأول راتب؟","إيه الحاجة اللي بتحبها في شكلك؟"],
  mid: ["حسيت إنك مش قادر تتحمل مسؤولية، عملت إيه؟","عرفت إن حد بيفضل حد تاني عليك، إحساسك؟","حد طلب منك فلوس ومش هيرجع، سلفته؟","إيه الحكاية اللي خليتك تغير رأيك في نفسك؟","بتعمل إيه عشان تتعامل مع القلق؟","حد قال لك إنه بيغير منك، إحساسك كان إيه؟","إزاي بتتعامل مع حد بيعتذر ومش بيغير؟","حد طلب منك تسيبه في حاله وانت عايز تساعده، عملت إيه؟","إيه أصعب حاجة في إنك تحافظ على صحتك؟","إيه أكتر موقف حسيت فيه إنك محتاج تبدأ؟","حد قال لك إنك مش هتوصل، عملت إيه بعدها؟","إيه الحكاية اللي خليتك تتعلم درس صعب؟","أهلك عايزينك تختار طريق معين وانت عايز غيره، عملت إيه؟","إيه الحكاية اللي خليتك تحب مكان معين؟","إزاي بتتعامل مع حد بيقارنك بحد تاني؟","حد طلب منك تختار بين الفلوس والصحاب، اخترت إيه؟","إزاي بتتعامل مع حد بيستغل طيبتك؟","لو حد من صحابك بعد عنك من غير سبب، هتعمل إيه؟","حد من صحابك اتغير للوحش، كملت معاه؟","إيه أصعب حاجة في إنك تكبر؟","عرفت إن صاحبك بيكدب على نفسه، سكتت؟","شفت صاحبك بيكدب على أهله، قلت له؟","حد من أهلك تعب، وانت اللي كنت المسؤول، عملت إيه؟","اتخيرت بين شغلك وأهلك، اخترت إيه؟","إيه أكتر موقف حسيت فيه إنك محتاج حد؟","عرفت إن حد بيكره صحابك، عملت إيه؟","شفت حد بيكدب على حد عزيز عليه، تدخلت؟","لو حد قال لك إنك بقيت مختلف، بتحاول ترجع زي الأول؟","إزاي بتتعامل مع حد بيشتكي منك لغيرك؟","بتعمل إيه عشان تحس إنك متوازن؟","لو حد من صحابك بعد عنك، بتسأل ولا بتستنى؟","حد قال لك إنه خايف يخسرك، إحساسك؟","لو حد طلب منك توقف معاه ضد حد تاني، بتعمل إيه؟","عرفت إن حد بيخاف يخسرك، إحساسك؟","إيه أكتر موقف حسيت فيه إنك مش فاهم حاجة؟","خسرت فلوس في حاجة كنت متأكد منها، حكيت لمين؟","شفت حد بيظلم حد تاني قدامك، اتدخلت ولا سكتت؟","حد طلب منك تسلفه حاجة غالية، عملت إيه؟","لو عرفت إن صاحبك بيقول عنك حاجة مش صح، بتواجهه؟","لو حد طلب منك تسيبه ومش عايز، بتسيبه؟","شغلك طلب منك تشتغل في يوم أجازتك، قلت إيه؟","إزاي بتتعامل مع حد بيسلف فلوس ومش بيرجعها؟","لو حد طلب منك تختار بين صحابك وأهلك، بتختار إيه؟","لو خسرت كل فلوسك بكرة، أول حد هتكلمه مين؟","إيه الحكاية اللي بتسمعها من حد كل مرة؟","حسيت إنك بقيت مسؤول عن حد، عملت إيه؟","عرفت إن حد بيكدب عليك عشان يخافك، عملت إيه؟","لو عرفت إنك هتفشل في حاجة، هتبدأها؟","حسيت إنك محتاج تبكي ومحدش يشوف، عملت إيه؟","حد شكرك قدام الناس على حاجة مكنتش عملتها، صححت له؟","خدت قرار وطلع غلط، اعترفت بيه ولا داريت؟","لو حد طلب منك تعتذر لحاجة مش غلطان فيها، هتعمل إيه؟","إيه أصعب حاجة في إنك تحافظ على صاحب؟","إيه أكتر موقف حسيت فيه إنك محتاج تخلص؟","إيه الحكاية اللي خليتك تقرب من شخص معين؟","حد قال لك كلمة في وقت غلط، فضلت فاكرها كام يوم؟","إزاي بتتعامل مع حد بيطلب منك مساعدة في وقت متأخر؟","بتعمل إيه عشان تتقبل النقد؟","لو شريك حياتك طلب منك تقطع صحابك، هتعمل إيه؟","بتعمل إيه عشان تحسن شغلك؟","لو حد قال لك إنك مش هتوصل لحاجة، هتعمل إيه؟","إزاي بتتعامل مع حد بيقعد يفتي في حياتك؟","لو عرفت إن صاحبك بيحكي أسرارك، بتسامحه؟","إيه الحكاية اللي بتفتكرها كل ما تشم ريحة معينة؟","إيه أصعب حاجة في إنك تحافظ على سر؟","لو صحابك اتخانقوا وانت في النص، هتعمل إيه؟","عرفت إن حد بيحكي عنك حاجة صح بس مؤلمة، عملت إيه؟","إيه أكتر موقف اتظلمت فيه ومحدش عرف؟","شفت حد بياخد مكانك، عملت إيه؟","حد قال لك إنك بتخيب ظنه، إحساسك؟","لو عرفت إن حد بيعتمد عليك أكتر من اللازم، بتعمل إيه؟","اتخانقت مع حد عزيز وانت اللي بدأت، اعتذرت إمتى؟","حد قال لك إنك مش هتقدر، عملت إيه بعدها؟","حد طلب منك تختار بين شغلك ومرتاحك، اخترت إيه؟","إيه الحكاية اللي خليتك تبعد عن شخص معين؟","حد طلب منك تسيبه ومش عايز، سيبته؟","حسيت إنك مش عارف تحدد إيه اللي عايزه، عملت إيه؟","حد قال لك إنك بقيت متكبر، إحساسك؟","لو عرفت إن حد بيكدب عليك عشان مصلحة، بتسامحه؟","حد قال لك إنك بتكبر بسرعة، إحساسك؟","حد قال لك إنك اتغيرت للوحش، رد فعلك كان إيه؟","إيه أكتر موقف خليت فيه حد يزعل منك من غير ما تقصد؟","خدت قرار في لحظة غضب، ندمت؟","حد طلب منك مساعدة وانت مش قادر، قلت الحقيقة؟","خدت حاجة مش بتاعتك بالغلط، رجعتها؟","لو عرفت إن حد بيخاف يخسرك، بتعمل إيه؟","لو عرفت إن حد بيقول عنك كلام وحش، بتسامحه؟","لو شفت صاحبك بيكدب في حاجة خطيرة، بتواجهه؟","عرفت إن حد بيكرهك من غير سبب، عملت إيه؟","لو شفت صاحبك بيكدب في حاجة خطيرة، هتعمل إيه؟","حد قال لك كلمة جرحتك قدام الناس، رديت ولا سكتت؟","إزاي بتتعامل مع حد بيحاول يتحكم فيك؟","إيه الحكاية اللي بتخاف تحكيها لحد؟","إيه أصعب حاجة في إنك تستنى؟","حسيت إنك محتاج تحكي لحد ومفيش حد، عملت إيه؟","لو حد طلب منك تساعده في حاجة سرية، بتوافق؟","بتعمل إيه عشان تبطل عادة وحشة؟","حسيت إن حد بيحاسبك على حاجة مش ذنبك، عملت إيه؟","حسيت إنك محتاج تعترف بغلطك قدام الناس، عملت إيه؟","لو عرفت إن صحابك بيتكلموا عنك، بتسأل ولا بتسكت؟","إزاي بتتعامل مع حد بيحب يبقى محتاجك؟","حسيت إنك عبيت على حد، اعتذرت؟","عرفت إن حد بيكرهك بسبب حاجة مقلتهاش، عملت إيه؟","إزاي بتتعامل مع حد بيحكم عليك من غير ما يعرفك؟","إيه الحكاية اللي خليتك تحب أكلة معينة؟","لو عرفت إن صاحبك بيكدب عليك عشان يحميك، بتقبل؟","حسيت إنك محتاج تعتذر ومش عارف تبدأ، عملت إيه؟","لو حد من صحابك غرق في مشكلة فلوس، بتساعده بإيه؟","إيه الحكاية اللي لسه بتتمنى تعيدها؟","لقيت نفسك بتدافع عن حد مش مقتنع بيه، ليه؟","لو عرفت إن حد بيستغلك، بتواجهه ولا بتبعد؟","صاحبك اتهاجم من ناس وانت شايف إنه غلطان، دافعت عنه؟","بتعمل إيه عشان تعرف إيه اللي عايزه؟","إيه أكبر حاجة اتعلمتها من فلوس ضاعت؟","بتعمل إيه عشان تتعامل مع الغضب؟","اتصل بيك حد بيبكي، عملت إيه؟","حد قال لك إنك بتضيع وقتك، إحساسك؟","حد طلب منك تقف جنبه في موقف مش مقتنع بيه، وقفت؟","شفت حد بياخد حقك بالكلام، عملت إيه؟","ساعدت حد كتير ومفيش مرة شكرك، كملت ولا وقفت؟","بتعمل إيه عشان تخلص من حاجة بقالها سنين؟","لو عرفت إن حد بيكرهك من غير سبب، بتعمل إيه؟","إيه الحكاية اللي خليتك تكره مكان معين؟","مين الشخص اللي نفسك تفهمه ومش قادر؟","لو حد طلب منك تختار بين شغلك ومرتاحك، بتختار إيه؟","حسيت إن حد بيتحكم فيك، عملت إيه؟","لقيت نفسك بتدافع عن حقك بصعوبة، عملت إيه؟","اتعرضت لضغط في شغل ومحدش شاف، اشتكيت لمين؟","لو عرفت إن حد بيستغلك، هتعمل إيه؟","إزاي بتتعامل مع حد بيطلب منك تختار بينه وبين حد تاني؟","إيه أكتر موقف حسيت فيه إنك فخور بنفسك؟","حد جرحك وانت بتحبه، سامحته؟","حد طلب منك تبعد عن حد تاني، عملت إيه؟","حد أعطاك نصيحة غلط واتسببت في مشكلة، سامحته؟","حسيت إنك محتاج تقول لأ، قلتها؟","بتعمل إيه عشان تعمل حاجة لنفسك بس؟","حد طلب منك تساعده في مشكلة مش من شغلك، عملت إيه؟","لو حد قال لك إنه بيحبك وانت مش حاسس نفس الإحساس، هتعمل إيه؟","عرفت إن حد بيكدب عليك عشان مصلحة، سامحته؟","حد نقد شكلك، رد فعلك كان إيه؟","حسيت إنك محتاج تسيب حاجة بتحبها، عملتها إزاي؟","إزاي بتتعامل مع حد بيزعق فيك؟","حد من صحابك بعد عنك من غير سبب، سألته ليه؟","قعدت مع حد مش طايقك وانت لازم تبقى مؤدب، عملت إيه؟","حد قال لك إنه مش مرتاح معاك، إحساسك؟","شفت صاحبك بيكدب في حاجة واضحة، واجهته؟","حد قال لك إنك مش بتسمع، إحساسك؟","لو المدير طلب منك تغطي على غلطة كبيرة، هتعمل إيه؟","إيه أكتر موقف حسيت فيه إنك محتاج تتكلم؟","شفت حد بيتكبر على الناس، سكتت ولا وقفت؟","إزاي بتتعامل مع حد بيطلب منك سر ومش عايز تقوله؟","حد قال لك رأيه فيك بصراحة ووجعك، شكرته ولا زعلت؟","إيه أصعب حاجة في إنك تسامح حد جرحك؟","قعدت في جروب حسيت فيه إنك غريب، عملت إيه؟","حد قال لك إنك مش محترم ليه، رد فعلك؟","بتعمل إيه عشان توفر فلوس؟","بتعمل إيه عشان ترتاح من الشغل؟","لو عرفت إنك خدت حق حد بالغلط، هتعمل إيه؟","حد قال لك إنك بتفكر في نفسك بس، إحساسك؟","بتعمل إيه عشان تتعلم مهارة جديدة؟","إيه الحكاية اللي بتضحك عليها لحد دلوقتي؟","اتصل بيك حد بعد خلاف قديم، رديت؟","اتعرضت لموقف محرج في شغل، عملت إيه؟","شفت نفسك بتعمل حاجة زي أبوك/أمك ومكرهتها، إحساسك كان إيه؟","خدت فلوس من غير ما تقول لحد، عملت إيه بعدها؟","حسيت إنك بقيت متعب من كتر التفكير، عملت إيه؟","حسيت إنك محتاج تسامح نفسك على حاجة كبيرة، عملت إيه؟","عرفت إن حد من أهلك بيكدب عليك، واجهته؟","إيه الحكاية اللي بتحس إنها شكلت شخصيتك؟","إزاي بتتعامل مع حد بيتكلم في حاجة مش بتاعته؟","إزاي بتتعامل مع حد بيقلل من شغلك؟","حد طلب منك تشهد بالحق وانت خايف، عملت إيه؟","حسيت إنك خدت قرار صح وحد اتضايق منه، عملت إيه؟","إيه أكتر موقف حسيت فيه إنك فهمت الدنيا؟","لو حد قال لك إنك اتغيرت للوحش، هتعمل إيه؟","لو حد طلب منك تعتذر لحاجة مش غلطان فيها، بتعتذر؟","اتقفل بيك باب في شغل، عملت إيه في أول ٢٤ ساعة؟","إيه الحكاية اللي بتحس إنها كانت نقطة تحول؟","بتعمل إيه عشان تقدر تعيد فلوس؟","إيه أصعب حاجة في إنك تتعلم من غلطك؟","لو عرفت إن حد بيكدب في شغله، بتقول؟","حد طلب منك تساعده في حاجة ضد مبادئك، عملت إيه؟","شفت حد محتاج في الشارع، عملت إيه فعلاً؟","حد طلب منك تكتب له شهادة مش حقيقية، عملت إيه؟","إيه أكبر حاجة اتعلمتها من صداقة انتهت؟","لو حد قال لك إنه مش مرتاح معاك، هتعمل إيه؟","وعدت نفسك بحاجة ومكملتش، عملت إيه؟","إزاي بتتعامل مع حد بيحاسبك على حاجة مش ذنبك؟","إزاي بتتعامل مع حد بيجرحك وبيقول بيمزح؟","حسيت إنك مظلوم في عيلة، حكيت لمين؟","لو حد من أهلك طلب منك تسيب شغلك عشانهم، هتعمل إيه؟","حد قال لك إنك مش هتنجح لوحدك، عملت إيه؟","صاحبك اتجوز واتغير، حسيت بإيه؟","إيه أكتر موقف ضحكت فيه عشان تخبي زعلك؟","لو شفت حد بيحاول ياخد مكانك بالكلام، بتعمل إيه؟","لو عرفت إن حياتك هتتغير في سنة، هتستعد إزاي؟","لقيته بيكدب عليك في حاجة صغيرة، سامحته ولا كبرتها؟","لقيت نفسك مضطر تقول الحقيقة اللي هتوجع، قلتها؟","حسيت إنك محتاج تغير طريقة تعاملك مع أهلك، عملت إيه؟","حد قال لك إنك مش محترم في تعاملك، إحساسك؟","إزاي بتتعامل مع حد بيطلب منك حاجة وانت مش قادر؟","إيه أصعب حاجة في إنك توازن بين الشغل والبيت؟","بتعمل إيه عشان تسامح حد جرحك؟","لقيت نفسك مضطر تكدب كدبة بيضا، عملتها؟","إزاي بتتعامل مع حد بيخاف يقول رأيه وبيطلب منك تقوله عنه؟","لو حد طلب منك توقف معاه ضد حد تاني، هتعمل إيه؟","إزاي بتتعامل مع حد بيطلب منك تعيد فلوسه؟","حد مدحك قدام ناس كتير وانت عارف إنه مش صادق، عملت إيه؟","اتظلمت في شغل وانت ساكت، ليه سكتت؟","عرفت إن حد بيعتمد عليك أكتر من اللازم، عملت إيه؟","حد طلب منك تساعده في حاجة بتخالف رأيك، عملت إيه؟","حد قال لك إنك مش بتفهم، إحساسك؟","شفت حد بياخد حق حد تاني، سكتت؟","صاحبك قال لك سر، وحد تاني سألك عنه، بتعمل إيه؟","إيه أكتر موقف حسيت فيه إنك محتاج ترجع؟","مين الشخص اللي نفسك تقطع معاه ومش قادر؟","عرفت إن صحابك بيتكلموا عنك، سألتهم ولا سكتت؟","شفت حد بيتصرف بأنانية، سكتت؟","إزاي بتتعامل مع حد بيوعدك بحاجة قدام الناس؟","حسيت إنك محتاج تبعد عن حد، عملتها إزاي؟","لو حد طلب منك تسلفه كل فلوسك، بتعمل إيه؟","لو عرفت إن حد بيكرهك من غير سبب، هتعمل إيه؟","بتعمل إيه عشان تنظم وقتك؟","لو شفت حد بيظلم حد قدامك، هتعمل إيه؟","حد قال لك إنك بتغير، إحساسك؟","عرفت إن صاحبك بيحكي أسرارك، عملت إيه؟","وعدت حد بحاجة ومقدرتش تنفذها، اعتذرت ولا سكتت؟","لقيت حد بيكدب على نفسه عشان يبان أحسن، سكتت ولا نصحت؟","إزاي بتتعامل مع حد بيكدب عليك عشان يحميك؟","حد كسر ثقتك مرة ورجع يعتذر، قبلت؟","حد ساعدك وانت مقلتش شكراً، ليه؟","بتعمل إيه عشان تصلح علاقة قديمة؟","حسيت إنك مش عارف تاخد قرار، سألت مين؟","لو شغلك طلب منك تسافر من غير ما تفكر، بتوافق؟","إزاي بتتعامل مع حد بيفضل حد تاني عليك؟","شفت حد بيستغل حاجة فيك، سكتت؟","حد اتكلم في حاجة مش بتاعته، سكتت ولا وقفت؟","اتقدمت لوظيفة واترفضت، وأول حاجة عملتها كانت إيه؟","شفت حد بيحاول ياخد مكانك بالكلام، عملت إيه؟","فلوسك خلصت قبل آخر الشهر، اتصرفت إزاي؟","شفت حد بيقلل من حد قدامك، عملت إيه؟","إيه أكتر موقف قلت فيه كلمة وندمت عليها؟","صاحبك باع تليفونه عشان يساعدك في أزمة، هتعمل إيه؟","لو حد طلب منك تشهد بغير الحق، هتعمل إيه؟","عرفت إن حد بتحبه بيقول عنك حاجات مش حلوة، عملت إيه؟","لو عرفت إن صاحبك بياخد فلوس من ورا أهله، هتعمل إيه؟","لقيت نفسك في موقف لازم تسامح حد مش مستحق، عملت إيه؟","حد طلب منك تخبي حاجة عن أهلك، وافقت؟","إيه أكتر موقف حسيت فيه إنك محتاج تقدم مساعدة؟","بتعمل إيه عشان تفضي دماغك؟","إيه الحكاية اللي خليتك تتعلم درس حلو؟","حد قال لك إنه بيحبك ومستني رد، رديت إزاي؟","لو خسرت كل فلوسك في يوم، هتعمل إيه؟","إيه أكتر موقف خفت فيه تقول الحقيقة؟","بتعمل إيه عشان تفرح بنجاح حد تاني؟","صحيت متأخر على معاد مهم، أول حد اتصلت بيه كان مين؟","أهلك رفضوا قرار مهم في حياتك، وقفت في وشهم ولا سمعت كلامهم؟","بتعمل إيه عشان تستحمل ضغط الشغل؟","لو اتقفلت في وشك فرصة كنت مستنيها سنين، هتعمل إيه؟","لو حبيت حد وأهلك رفضوه، بتعمل إيه؟","اتسرق منك حاجة عزيزة، إحساسك كان إيه؟","حد قال لك إنك خذلت حد، إحساسك؟","لو عرفت إن حد بيكرهك، بتحاول تتقرب منه؟","حد طلب منك تسامحه وانت مش قادر، قلت إيه؟","إيه أصعب حاجة في إنك تقول لأ؟","إيه أكتر موقف حسيت فيه إنك كبرت؟","إيه أكتر موقف حبيت فيه حد ومقلتش؟","إيه الحكاية اللي خليتك تغير رأيك في حد؟","حد قال لك إنك متأخر في حياتك، إحساسك كان إيه؟","إيه الحكاية اللي حصلت لك وانت صغير ومحدش عرف؟","إيه أكتر موقف حسيت فيه إنك محتاج تسيب؟","إيه الحكاية اللي بتفتكرها كل ما تعدي من مكان معين؟","لقيت نفسك بتخبي إحساسك عن حد بيحبك، ليه؟","شفت حد بيعمل حاجة غلط ومحدش بيتكلم، اتكلمت؟","حد طلب منك تسامحه وانت لسه متألم، عملت إيه؟","حد قال لك إنك بقيت بارد، إحساسك؟","اتعرضت لخسارة كبيرة، حكيت لمين؟","إيه أكتر موقف حسيت فيه إنك لوحدك؟","بتعمل إيه عشان تحافظ على سر؟","خدت فلوس من حد وعرفت بعدين إنه كان محتاجها، هتعمل إيه؟","لقيت نفسك مضطر تختار بين حاجتين بتحبهم، اخترت إزاي؟","حد طلب منك تعتذر لحاجة مش غلطان فيها، عملت إيه؟","بتعمل إيه عشان تقرب من أهلك؟","لو شفت حد بيكدب على نفسه، بتصحح له؟","إيه أكبر حاجة اتعلمتها من حب؟","بتعمل إيه عشان تحس إنك مفيد؟","لو حد طلب منك تعيد فلوسه وانت مش قادر، بتقول إيه؟","لو حد طلب منك تسلفه كل اللي معاك، هتعمل إيه؟","بتعمل إيه عشان ترجع تثق في حد؟","صاحبك طلب منك تختار بينه وبين حد تاني، عملت إيه؟","حسيت إن حد بيستغلك وانت ساكت، ليه كملت؟","إيه أكتر موقف حسيت فيه إنك محتاج تسامح نفسك؟","لقيت نفسك بتقارن نفسك بصاحبك اللي نجح قبلك، عملت إيه؟","لو حد من أهلك طلب منك تسيب شغلك عشانهم، بتوافق؟","إيه أكبر حاجة اتعلمتها من نجاح مش متوقع؟","إيه الحكاية اللي حكيتها لمية واحد ومفيش حد صدقها؟","بتعمل إيه عشان تحافظ على صحابك؟","شفت حد بيقول كلام مش صح عنك، رديت؟","اتصل بيك حد بعد سنين كتير، أول حاجة قلتها كانت إيه؟","لقيت نفسك بتقارن حياتك بحياة حد تاني، عملت إيه؟","لو عرفت إن حد بيتحكم فيك، بتواجهه؟","إيه الحكاية اللي بتقولها لأصحابك كتير؟","مين الشخص اللي نفسك تقول له حاجة ومش قادر؟","حد قال لك إنك مش هتلاقي حد يفهمك، إحساسك؟","حد طلب منك تسلفه مبلغ كبير، قلت إيه؟","إيه أصعب حاجة في إنك تشتغل مع ناس مش فاهمينك؟","شفت حد بيقول عنك كلام مش صح قدام ناس، رديت؟","لقيت فرصة سفر ومفيش حد يشجعك، عملت إيه؟","بتعمل إيه عشان تتعلم تقول لأ؟","اتصلوا بيك في وقت متأخر ومحتاجينك، قمت ولا قلت مش وقته؟","لو حد قال لك إنك مش هتوصل، بتحاول أكتر ولا بتسيب؟","لو حد طلب منك تختار بين حاجتين بتحبهم، بتختار إزاي؟","سلفت حد فلوس ومردش، سألته تاني ولا سبتها؟","لو عرفت إنك خدت حق حد بالغلط، بترجعه؟","حد طلب منك تسيبه ياخد قرار غلط، سيبته؟","حد أعطاك فرصة وانت مكنتش جاهز، إحساسك كان إيه؟","اتعرضت لموقف خلاك تعيد تفكيرك في نفسك، كان إيه؟","لقيت نفسك في موقف لازم تختار فيه بين صحابك، اخترت إزاي؟","بتعمل إيه عشان تتقبل نفسك؟","حد قال لك إنك بقيت مختلف، إحساسك؟","حد طلب منك تعيد فلوسه وانت مش قادر، قلت إيه؟","أهلك قارنوك بحد تاني، إحساسك كان إيه؟","حد طلب منك تقف جنبه وانت مش قادر، قلت إيه؟","إزاي بتتعامل مع حد بيطلب منك تسامحه على طول؟","حسيت إنك بتخسر نفسك في علاقة، عملت إيه؟","إيه أصعب حاجة في إنك تبدأ من الأول؟","اتأخرت على حد مستنيك، اعتذرت إزاي؟","إيه الحكاية اللي بتفتكرها كل ما تسمع أغنية معينة؟","حد اتكلم عليك في غيابك وعرفت، واجهته ولا سيبته؟","لقيت نفسك بتسامح حد أكتر من مرة، ليه؟","إزاي بتتعامل مع حد بيشتكي من كل حاجة؟","إيه أصعب حاجة في إنك تبعد عن حد بتحبه؟","لو عرفت إن حد بيحاسبك على حاجة مش ذنبك، بتسكت؟","حد طلب منك تكدب عشان تغطي عليه، وافقت؟","حد طلب منك تساعده في فلوس ومش عارف ترفض، عملت إيه؟","لو صاحبك اتهاجم وانت مش مقتنع بموقفه، بتدافع عنه؟","حد قال لك إنك مش هتتغير، إحساسك؟","إيه أصعب حاجة في إنك تعتذر؟","بتعمل إيه عشان توصل للي عايزه؟","حسيت إنك مش عارف تسامح أهلك، عملت إيه؟","إيه أكتر موقف حسيت فيه إنك محتاج تفهم نفسك؟","لو حد طلب منك تقف جنبه وانت مش قادر، بتقول إيه؟","إيه أكتر موقف حسيت فيه إنك كنت قوي؟","لو عرفت إن حد بيحبك ومش عايز يبوح، بتعمل إيه؟","إيه أكتر موقف غيرك في حياتك؟","عرفت إن صاحبك بياخدcredit على شغلك، عملت إيه؟","إيه الحكاية اللي خليتك تحب شخص معين؟","لو حد طلب منك تخبي غلطة خطيرة، هتعمل إيه؟","مين الشخص اللي نفسك تسامحه ومش قادر؟","إيه أكتر موقف حسيت فيه إنك محتاج تعتذر؟","حسيت إنك مش عارف تفرح بنجاح حد، عملت إيه؟","حد كدب عليك عشان يحميك، قبلت؟","لو صاحبك قال لك إنه محتاج يبعد فترة، بتتقبل؟","شفت حد بيبعد عنك من غير سبب، سألته؟","حد طلب منك توقف معاه ضد حد تاني، عملت إيه؟","حد قال لك إنه بيحبك ومش عايز يرتبط، عملت إيه؟","عرفت إن حد بتحبه بيعمل حاجة بتضايقك، واجهته؟","خسرت صاحب ومش عارف السبب، عملت إيه؟","لو صاحبك طلب منك تساعده تكدب على أهله، بتوافق؟","لو شفت حد بيعيط ومش قادر تساعده، بتعمل إيه؟","إيه أكبر حاجة اتعلمتها من خسارة؟","لقيت نفسك في موقف لازم تختار بين الحق والصحاب، اخترت إيه؟","إيه أصعب حاجة في إنك تختار بين حاجتين؟","إيه أكتر موقف حسيت فيه إنك كنت ضعيف؟","إيه الحكاية اللي بتزعل منها لحد دلوقتي؟","لو عرفت إن حد بياخد فلوس من ورا أهله، بتقول؟","لو شفت حد بياخد مكانك، بتعمل إيه؟","إزاي بتتعامل مع حد بيقفل عليك الكلام؟","مين الشخص اللي نفسك تعتذر له ومش قادر؟","إيه أصعب حاجة في إنك تسيب حاجة بتحبها؟","لو حد طلب منك تختار بين شغلك ومرتاحك، هتعمل إيه؟","لو حد قال لك إنه خايف يخونك، بتعمل إيه؟","لو حد قال لك إنك بتفكر في نفسك بس، بتحس بإيه؟","إيه أكتر موقف حسيت فيه إنك محتاج تسكت؟","لو حد قال لك إنك مش محترم، بتراجع نفسك؟","إزاي بتتعامل مع حد بيوعد ومش بينفذ؟","إيه أكتر موقف حسيت فيه إنك عبيت على حد؟","حد قرب منك جداً وبعدين اختفى من غير سبب، بتفسرها إزاي؟","حد قال لك إنك بقيت أناني، إحساسك؟","لو عرفت إن حد بيكدب عليك عشان يخافك، هتعمل إيه؟","لو عرفت إن حد بيحبك ومش عايز يبوح، هتعمل إيه؟","لو صحيت في يوم لقيتك لوحدك في الدنيا، هتعمل إيه؟","حسيت إنك محتاج تعتذر لأهلك، عملت إيه؟","لو عرفت إن حد بيخاف يخسرك، بتحس بإيه؟","إيه أكتر موقف حسيت فيه إنك لسه صغير؟","إيه أصعب حاجة في إنك تقبل النقد؟","عرفت إن حد بيكدب في شغله، سكتت ولا حكيت؟","لو شفت حد بيستغل طيبة حد، بتتدخل؟","لو عرفت إن حد بيتكلم عنك في غيابك، هتعمل إيه؟","بتعمل إيه عشان تنسى حاجة مضايقاك؟","حسيت إنك مش عارف تسامح نفسك، عملت إيه؟","لو شفت حد بيغلط في حق حد عزيز عليك، بتعمل إيه؟","شفت صاحبك بيعمل حاجة غلط ومش عايز يسمع نصيحتك، عملت إيه؟","إيه أصعب حاجة في إنك تشتغل لوحدك؟","حسيت إنك محتاج تغير شغلك، عملت إيه؟","لو عرفت إن حد بيكدب عليك عشان يخافك، بتعمل إيه؟","شفت حد بيستغل طيبة حد، سكتت ولا حكيت؟","حد قال لك إنك مسؤول عن حاجة مش بتاعتك، قبلت؟","إيه أكتر موقف حسيت فيه إنك محتاج تطلب مساعدة؟","لو شفت حد محتاج وانت مستعجل، بتوقف؟"],
  bold: ["إيه أكتر مرة حسيت فيها إنك بتضحك على نفسك؟","إيه الموقف اللي حسيت فيه إنك هتفقد نفسك؟","تحب تقول إيه للي بيجبر ابنه على كلية معينة؟","تحب تقول إيه للي بيضرب ابنه ويقول بتربيه؟","إيه أكتر مرة سكتت فيها على ظلم؟","إيه أكبر خلاف حصل بينك وبين مديرك وكان عن إيه؟","لو الناس عرفت رأيك الحقيقي فيهم، هتعمل إيه؟","إيه الموقف اللي خلاك تحس إنك لازم تختار وما اخترتش؟","إيه أكتر حاجة بتتمنى تسمعها من حد؟","إيه أكتر مرة حسيت فيها إنك محتاج تفهم ومفهمتش؟","إيه أكتر حاجة بتتمنى تقولها لحد؟","تحب تقول إيه للي بيمنع أخته تكمل تعليمها؟","إيه أكبر خلاف حصل بينك وبين صاحبك وكان عن إيه؟","عمرك كدبت على صاحبك عشان تتجنب مشكلة؟","عمرك حسيت إنك بتستغل حد؟","تحب تقول إيه للي بيسيب كل شغل البيت على مراته؟","عمرك ندمت إنك ماساعدتش حد؟","إيه أكتر مرة حسيت فيها إنك اتظلمت ومحدش عرف؟","تحب تقول إيه للي بيسيب أمه لوحدها ويسافر؟","إيه الموقف اللي خلاك تحس إنك لازم تخلص ومكملتش؟","مين أكتر حد خدت منه أكتر من ما اديت؟","إيه اللي بتخاف إن صحابك يعرفوه؟","لو الناس عرفت أكتر غلطة عملتها، هتعمل إيه؟","إيه أكبر خلاف حصل بينك وبين أهلك وكان عن إيه؟","إيه أكتر حاجة بتخاف إنها تبان في وشك؟","إيه أكتر مرة اتكلمت فيها على حد من ورا ظهره؟","تحب تقول إيه للي بيستلف وما يرجعش؟","إيه أكتر مرة حسيت فيها إنك محتاج تسمع ومسمعتش؟","إيه رأيك في اللي بيبيع صحابه عشان مصلحة؟","مين أكتر حد شككت في نواياه؟","عمرك قاطعت حد من غير ما تقول له السبب؟","إيه الموقف اللي خلاك تحس إنك لازم تحكي ومحكيتش؟","إيه رأيك في اللي بيتكبر على أهله لما ينجح؟","إيه أكتر حاجة بتقولها لنفسك في السر؟","إيه الموقف اللي خلاك تحس إنك لازم تبدأ وخفت؟","إيه رأيك في اللي بيسيب أخوه الكبير يتصرف عنه في كل حاجة؟","تحب تقول إيه للي بيبيع معلومات عن صحابه؟","مين أكتر حد بتخاف يكتشف حاجة عنك؟","إيه الموقف اللي خلاك تحس إنك محتاج حد ومقلتش؟","عمرك استغليت حد بيحبك؟","إيه أكتر مرة حسيت فيها إنك محتاج تحكي ومحكيتش؟","إيه الموقف اللي خلاك تحس إنك لازم تسيب ومسيبتش؟","عمرك عملت حاجة عشان تبان أحسن من حد؟","إيه أكتر مرة حسيت فيها إنك بتكبر على حد؟","عمرك بكيت من غير ما حد يشوف؟","إيه أكتر حاجة بتخاف إن حد يعرفها؟","إيه الموقف اللي خلاك تحس إنك لازم توافق ورفضت؟","إيه رأيك في اللي بيشتغل شغل حرام ويقول مضطر؟","تحب تقول إيه للي بيبيع أرضه عشان يعمل فرح كبير؟","عمرك خدت حاجة مش بتاعتك ورجعتها؟","إيه رأيك في اللي بيشتم ورا الناس وبيضحك في وشهم؟","إيه أكتر حاجة ندمت عليها أكتر من مرة؟","إيه رأيك في اللي بياخد فلوس من أهله وهو قادر يشتغل؟","لو الناس عرفت أكتر حاجة اتظلمت فيها، هتعمل إيه؟","مين أكتر حد نفسك تقول له الحقيقة؟","إيه الموقف اللي حسيت فيه إنك لسه صغير؟","إيه الموقف اللي خلاك تحس إنك اتظلمت ومحدش شاف؟","إيه الموقف اللي خلاك تحس إنك أضعف من اللي كنت فاكره؟","تحب تقول إيه للي بيوعد عميل بحاجة ومش بينفذها؟","مين أكتر حد نفسك تمسحه من حياتك؟","إيه رأيك في اللي بيكدب على أهله ويقول بيحميهم؟","عمرك حكمت على حد من شكله؟","تحب تقول إيه للي بياخد فلوس من أهله وهو قادر يشتغل؟","تحب تقول إيه للي بيشتكي من كل حاجة ومش بيعمل حاجة؟","إيه أكتر مرة حسيت فيها إنك محتاج ترفض ووافقت؟","إيه رأيك في اللي بيسيب مراته وأولاده ويسافر؟","مين أكتر حد بتخاف تواجهه؟","إيه اللي بتخاف إنه ميحصلش؟","إيه رأيك في اللي بيشتغل ويصرف على البيت لوحده ومش بيقبل مساعدة؟","إيه اللي بتخاف تعترف بيه لنفسك؟","إيه أكتر مرة حسيت فيها إنك بتستغل حد؟","مين أكتر حد حسيت إنه بيستغلك؟","عمرك قلت لحد حاجة في وشه وندمت؟","إيه الموقف اللي خلاك تحس إنك لازم تسامح ومقدرتش؟","إيه اللي بتفكر فيه كتير ومش بتقوله؟","مين أكتر حد نفسك ترجع تتكلم معاه؟","إيه الموقف اللي خلاك تحس إنك لازم تسمع ومسمعتش؟","مين أكتر حد حسيت إنه بيحبك صح؟","إيه رأيك في اللي بيحكم على الناس من فلوسهم؟","لو الناس عرفت شغلك الحقيقي، هتعمل إيه؟","إيه الموقف اللي خلاك تحس إنك لازم تفهم ومفهمتش؟","إيه أكتر مرة حسيت فيها إنك محتاج ترجع ومش رجعت؟","عمرك ندمت إنك ساعدت حد؟","إيه الموقف اللي خلاك تحس إنك عبيت على حد؟","تحب تقول إيه للي بيبيع صحابه عشان مصلحة؟","إيه أكتر مرة ندمت فيها إنك ساعدت حد؟","تحب تقول إيه للي بيطلب من الناس حاجات مش بيقدمها؟","تحب تقول إيه للي بيخبي غلط ابنه عن الناس؟","عمرك اتكلمت على حد من ورا ظهره؟","عمرك خبيت غلطة حد عن الناس؟","مين أكتر حد جرحته ومش قادر تعتذر له؟","مين أكتر حد كدبت عليه؟","مين أكتر حد اتعلمت منه درس صعب؟","مين أكتر حد نفسك تعتذر له قدام الناس؟","إيه الموقف اللي خلاك تبكي وانت مش بتبكي عادةً؟","إيه رأيك في اللي بيضحك على الناس بفلوسهم؟","إيه اللي بتخبي عن أهلك؟","عمرك وعدت حد بحاجة وانت عارف إنك مش هتنفذها؟","إيه الموقف اللي خلاك تحس إنك محتاج تبعد ومشيت؟","لو الناس عرفت أكتر حاجة نفسك فيها، هتعمل إيه؟","إيه اللي بتخاف إنك متلحقهوش؟","إيه الموقف اللي حسيت فيه إنك كبرت في يوم؟","إيه الموقف اللي خلاك تحس إنك لازم ترجع ومش رجعت؟","مين أكتر حد نفسك تقطع معاه ومش قادر؟","إيه أكتر مرة حسيت فيها إنك محتاج تقول الحقيقة وسكتت؟","لو الناس عرفت أكتر حاجة خدت فيها حق حد، هتعمل إيه؟","إيه أكتر حاجة بتتمنى تمسحها؟","مين أكتر حد اديت له أكتر من ما خدت؟","إيه رأيك في اللي بيضرب مراته ويقول بتربيها؟","إيه اللي بتخاف إن الناس تعرفه عنك؟","عمرك حسيت إنك بتضحك على نفسك؟","إيه اللي بتخاف إنك متقولهوش وتندم؟","مين الشخص اللي حسدته بجد؟","إيه أكتر مرة حسيت فيها إنك محتاج تسامح حد ومقدرتش؟","إيه رأيك في اللي بيخبي فلوس عن مراته؟","إيه أكتر حاجة عملتها عشان ترضي حد؟","إيه أكتر حاجة حسيت فيها إنك أناني؟","عمرك صرفت فلوس على حاجة وقلت سعر تاني؟","إيه أكتر حاجة بتخاف إنك تعملها تاني؟","إيه أكتر مرة حسيت فيها إنك محتاج تقول رأيك وخفت؟","مين أكتر حد نفسك تفتح له قلبك؟","إيه رأيك في اللي بيمنع مراته تشتغل؟","تحب تقول إيه للي بيشتري رضا ابنه بالفلوس؟","إيه أكتر مرة حسيت فيها إنك محتاج تبدأ وخفت؟","لو الناس عرفت أكتر حاجة بتكرهها في نفسك، هتعمل إيه؟","لو الناس عرفت أكتر حاجة بتتمناها، هتعمل إيه؟","عمرك حسيت إنك عايز تسيب البيت وتمشي؟","إيه اللي بتندم عليه لحد دلوقتي؟","لو الناس عرفت أكتر حاجة بتعملها في سرك، هتعمل إيه؟","إيه رأيك في اللي بيشتكي من كل حاجة ومش بيعمل حاجة؟","إيه رأيك في اللي بياخد عمولة على حاجة مش بتاعته؟","مين أكتر حد في حياتك كدبت عليه؟","إيه رأيك في اللي بيبص للي أقل منه من فوق؟","مين أكتر حد حسيت إنك ظلمته؟","تحب تقول إيه للي بيخلي حد يتحمل مسؤولية غلطه؟","لو الناس عرفت أكتر حاجة بتخبيها عن صحابك، هتعمل إيه؟","إيه اللي لسه بتخاف تحكيه؟","تحب تقول إيه للي بيخاف يقول لأ وبيتحمل أكتر من طاقته؟","إيه رأيك في اللي بيستلف وما يرجعش؟","إيه أكتر مرة خبيت فيها حاجة عن أهلك؟","إيه أكتر مرة حسيت فيها إنك أناني؟","عمرك سامحت حد وانت لسه زعلان؟","إيه أكتر حاجة عملتها عشان تغير رأي حد فيك؟","عمرك كدبت على أهلك كدبة كبيرة؟","عمرك حسيت إنك غيران من حد وقربت منه عشان تعرف أسراره؟","إيه أكتر مرة حسيت فيها إنك خدت حق حد؟","إيه اللي بتخاف إنك تقوله وتندم؟","عمرك حسيت إنك بتتظلم ومحدش شايف؟","إيه رأيك في اللي بيسيب صاحبه لما يتجوز؟","لو الناس عرفت أكتر حاجة بتخاف منها، هتعمل إيه؟","إيه الموقف اللي خلاك تندم إنك دخلت فيه؟","عمرك حسيت إنك محتاج تسامح حد ومقدرتش؟","مين أكتر حد حسيت إنه بيكرهك؟","مين أكتر حد نفسك تشكره ومش عارف؟","إيه رأيك في اللي بيسيب دراسته عشان شغل بفلوس حلوة؟","إيه أكتر مرة حسيت فيها إنك محتاج تسأل وماسألتش؟","عمرك بعت حاجة وانت عارف إنها مش نافعة؟","إيه أكتر مرة كدبت فيها على صاحبك؟","إيه رأيك في اللي بيفضل في شغل بيظلمه عشان الفلوس؟","إيه أكتر مرة حسيت فيها إنك محتاج تعتذر ومقلتش؟","إيه أكتر حاجة بتخاف إنك متعملهاش؟","إيه رأيك في اللي بيسب الدين وقت الغضب؟","إيه اللي عملته ومحدش عرف؟","إيه الموقف اللي خلاك تحس إنك لازم تسكت واتكلمت؟","عمرك خبيت فلوس عن أهلك؟","عمرك كرهت حد من غير سبب واضح؟","إيه أكتر مرة ندمت فيها إنك ماساعدتش حد؟","مين أكتر حد نفسك تسامحه؟","إيه اللي بتخاف إنك تخسره للأبد؟","إيه اللي بتخبي عن صحابك؟","إيه رأيك في اللي بيتكلم في سياسة وهو مش فاهم؟","إيه الموقف اللي خلاك تحس إنك أقوى من اللي كنت فاكره؟","تحب تقول إيه للي بيقول «أنا قلت لك» بعد ما يحصل الضرر؟","إيه أكتر حاجة حسيت فيها إنك بتضحك على نفسك؟","لو الناس عرفت تاريخك، هتعمل إيه؟","عمرك حسيت إنك بتكبر على حد؟","إيه الموقف اللي خلاك تحس إنك لازم تسأل وماسألتش؟","تحب تقول إيه للي بيغير من نجاح أخوه؟","تحب تقول إيه للي بيقارن ابنه بابن الجيران؟","إيه رأيك في اللي بيحكم على الناس من شكلهم؟","إيه أكتر مرة حسيت فيها إنك محتاج تخلص ومكملتش؟","مين أكتر حد بتخاف تخسره؟","إيه أكتر مرة حسيت فيها إنك محتاج تقول لأ وقلت أيوه؟","إيه أكتر مرة حسيت فيها إنك محتاج تختار وما اخترتش؟","إيه اللي سكتت عنه وندمت؟","إيه أكتر مرة حسيت فيها إنك محتاج تسامح نفسك؟","إيه رأيك في اللي بياخد حق أخوه ومش معترف؟","أجرأ حاجة قلتها لحد في وشه إيه؟","إيه أكتر مرة حسيت فيها إنك محتاج تسيب ومسيبتش؟","إيه الموقف اللي خلاك تضحك وانت زعلان؟","إيه اللي بتخاف تقوله لحد؟","إيه الموقف اللي خلاك تحس إنك لازم تتكلم وسكتت؟","إيه الكدبة اللي لسه فاكرها وخايف تنكشف؟","إيه أكتر حاجة عملتها عشان تنتقم من حد؟","مين أكتر حد بتحس إنك مدين له؟","إيه أكتر حاجة بتتمنى ترجعها؟","إيه رأيك في اللي بيقلد أجانب في كل حاجة؟","لو الناس عرفت أكتر حاجة بتخبيها عنك، هتعمل إيه؟","إيه رأيك في اللي بياخد قرارات البيت لوحده؟","تحب تقول إيه للي بيحكي مشاكل بيته لكل الناس؟","إيه الموقف اللي حسيت فيه إنك هتفقد حد؟","مين أكتر حد حسدته؟","إيه اللي بتخبي عن الناس وبتقول عكسه؟","إيه الموقف اللي خلاك تحس إنك لازم تقول الحقيقة وداريت؟","إيه اللي بتتمنى حد يسألك عنه؟","لو الناس عرفت أكتر كدبة قلتها، هتعمل إيه؟","لو الناس عرفت أكتر حاجة بتندم عليها، هتعمل إيه؟","تحب تقول إيه للي بيبيع حاجة وهو عارف إنها وحشة؟","تحب تقول إيه للي بيكدب على أهله ويقول بيحميهم؟","إيه أكتر مرة حسيت فيها إنك محتاج توافق ورفضت؟","مين أكتر حد بتخاف يزعل منك؟","إيه رأيك في اللي بيبيع أرضه عشان يتجوز؟","لو الناس عرفت فلوسك كام، هتعمل إيه؟","إيه الموقف اللي خلاك تفتخر بنفسك قدام الناس؟","إيه أكبر مبلغ صرفته في حاجة تافهة؟","عمرك حسيت إنك عايز ترجع في قرار خدته؟","إيه اللي عملته وانت صغير ومحدش عرف لحد دلوقتي؟","لو الناس عرفت أكتر حاجة بتخبيها عن أهلك، هتعمل إيه؟","إيه اللي بتخاف إن أهلك يعرفوه؟","لو الناس عرفت أكتر حد بتحبه، هتعمل إيه؟","إيه الموقف اللي خلاك تحس إنك لازم ترفض ووافقت؟","إيه الموقف اللي خلاك تحس إنك لازم تعتذر ومقلتش؟","إيه الموقف اللي خلاك تعيد حساب كل حاجة؟","إيه أكتر حاجة عملتها ومش مقتنع بيها؟","إيه أكتر مرة حسيت فيها إنك محتاج تسكت واتكلمت؟","تحب تقول إيه للي بيدلع ابنه لحد ما يبقى مش مسؤول؟","إيه رأيك في اللي بيقارن نفسه بالناس على السوشيال ميديا؟","إيه الكلمة اللي قلتها وندمت عليها لحد دلوقتي؟","إيه اللي قلته في لحظة زعل ومش قادر ترجع فيه؟","تحب تقول إيه للي بيستغل خوف الناس عشان يتحكم فيهم؟","إيه رأيك في اللي بيسلف بفايدة من صحابه؟","إيه رأيك في اللي بيخبي فلوس عن أهله؟","إيه رأيك في اللي بيتجوز من غير ما يكون جاهز؟","عمرك قولت سر حد لحد تاني؟","مين أكتر حد نفسك تسمع منه كلمة حلوة؟","إيه أكتر حاجة بتخاف تحكيها لحد قريب؟","تحب تقول إيه للي بيدفع فلوس عشان يشتري أصحاب؟","لو الناس عرفت أكتر حاجة بتخاف تقولها، هتعمل إيه؟","تحب تقول إيه للي بيخاف يقول رأيه في شغله؟","تحب تقول إيه للي بيستخدم صور الناس من غير إذن؟","إيه اللي مش هتقوله في الجروب ده؟","عمرك سكتت على ظلم شفته؟","إيه أكتر حاجة بتداريها بكلام تاني؟","لو الناس عرفت أكتر حد بتكرهه، هتعمل إيه؟","تحب تقول إيه للي بيسيب مراته وأولاده ويسافر؟","إيه أكتر مرة حسيت فيها إنك عايز ترجع في قرار خدته؟","إيه اللي بتخاف إنه يتكرر؟","إيه اللي اتكلمت فيه وندمت؟","تحب تقول إيه للي بيتريق على شكل الناس؟","مين أكتر حد خذلك؟"],
};
const SR_LABEL = { light: "خفيف 🌱", mid: "متوسط 🔥", bold: "جريء 🌶" };
function srTierOf(args) {
  const a = normAr(String(args || ""));
  if (/خفيف|سهل|light/.test(a)) return "light";
  if (/متوسط|mid/.test(a)) return "mid";
  if (/جريء|جرئ|bold|جامد|شديد/.test(a)) return "bold";
  const r = Math.random();
  return r < 0.4 ? "light" : r < 0.8 ? "mid" : "bold";
}
async function srPick(env, chatId, tier) {
  const t = SR_TIERS[tier] ? tier : "light";
  const arr = SR_TIERS[t];
  const key = `sr:bag:${chatId}:${t}`;
  let bag = null;
  try { const r = await kvGet(env, key); if (r && r.v) bag = JSON.parse(r.v); } catch (_) {}
  if (!Array.isArray(bag) || !bag.length) bag = arr.map((_, i) => i);
  const i = Math.floor(Math.random() * bag.length);
  const idx = bag.splice(i, 1)[0];
  await kvSet(env, key, JSON.stringify(bag)).catch(() => {});
  return { q: arr[idx] || arr[0], tier: t };
}
const DARES = ["ابعت آخر صورة في معرضك (لو مناسبة).","اكتب جملة كاملة من غير حرف الألف.","اعمل نكتة والجروب يقيّمها.","ابعت فويس بتقلد فيه صوت حيوان.","احكي موقف محرج حصلك من غير ما تسمّي حد.","اكتب أسماء ٥ أفلام في ١٠ ثواني.","قول رأيك الصريح في آخر أغنية سمعتها."];
const WYRS = [["تعيش في الصحرا","تعيش في الجبل التلج"],["تسافر للماضي","تسافر للمستقبل"],["تبقى غني ومشغول","تبقى متوسط وفاضي"],["تاكل بيتزا طول حياتك","تاكل كشري طول حياتك"],["تعرف كل اللغات","تعرف تعزف كل الآلات"],["تنام ٤ ساعات وتبقى نشيط","تنام ١٢ ساعة وتبقى كسلان"],["نت سريع من غير موبايل","موبايل جامد من غير نت"],["تطير","تبقى مخفي"]];
const NEVERS = ["عمري ما سهرت لحد الفجر عشان لعبة.","عمري ما نسيت اسم حد قدامه.","عمري ما اتأخرت على معاد مهم.","عمري ما كلت حاجة وندمت عليها.","عمري ما مسحت رسالة بعد ما بعتها.","عمري ما ضحكت في وقت مينفعش."];
const SR_KB = () => [[{ text: "🌱 خفيف", callback_data: "p:xp:td:l" }, { text: "🔥 متوسط", callback_data: "p:xp:td:m" }, { text: "🌶 جريء", callback_data: "p:xp:td:b" }],
  [{ text: "🎲 صراحة عشوائية", callback_data: "p:xp:td:t" }, { text: "🔥 تحدي", callback_data: "p:xp:td:d" }]];
async function cmdTruthDare(env, msg, args) {
  const a = ansKey(args || "");
  if (a === "تحدي" || a === "dare") return xrReply(env, msg, `🔥 <b>تحدي</b>\n${LINE}\n${esc(xpick(DARES))}`, SR_KB());
  const { q, tier } = await srPick(env, msg.chat.id, srTierOf(args));
  return xrReply(env, msg, `💬 <b>صراحة</b> · <i>${SR_LABEL[tier]}</i>\n${LINE}\n${esc(q)}`, SR_KB());
}
async function cmdWyr(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const [a, b] = xpick(WYRS);
  return pollCreate(env, msg, `🤔 تفضّل إيه؟`, [a, b], { anon: false, correct: -1 });
}
async function cmdNever(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  return pollCreate(env, msg, `🙋 ${xpick(NEVERS)}`, ["عملتها 🙋", "معملتهاش 🙅"], { anon: false, correct: -1 });
}

/* ---------- استفتاءات ---------- */
async function pollCreate(env, msg, q, opts, o) {
  const id = xrId();
  const p = { id, chat_id: msg.chat.id, msg_id: null, creator: msg.from.id, q, opts, votes: {}, anon: o.anon ? 1 : 0, correct: o.correct == null ? -1 : o.correct, closed: 0 };
  const v = pollView(p);
  const r = await send(env, msg.chat.id, v.text, v.kb).catch(() => null);
  await run(env, `INSERT INTO polls (id, chat_id, msg_id, creator, q, opts, votes, anon, correct, closed, created_at) VALUES (?, ?, ?, ?, ?, ?, '{}', ?, ?, 0, ?)`,
    id, msg.chat.id, r && r.message_id || null, msg.from.id, q, JSON.stringify(opts), p.anon, p.correct, Date.now());
}
function pollView(p) {
  const counts = p.opts.map(() => 0);
  Object.values(p.votes).forEach((i) => { if (counts[i] !== undefined) counts[i]++; });
  const total = counts.reduce((a, b) => a + b, 0);
  const lines = [`📊 <b>${esc(p.q)}</b>`, p.anon ? `<i>استفتاء مجهول</i>` : ``, LINE].filter((x) => x !== "");
  p.opts.forEach((o, i) => {
    const pct = total ? Math.round((counts[i] * 100) / total) : 0;
    const bar = "█".repeat(Math.round(pct / 10)) + "░".repeat(10 - Math.round(pct / 10));
    const mark = p.closed && p.correct === i ? " ✅" : "";
    lines.push(`${i + 1}. ${esc(o)}${mark}\n   ${bar} ${pct}% (${counts[i]})`);
  });
  lines.push(LINE, `المصوتين: <b>${total}</b>${p.closed ? " · 🔒 اتقفل" : ""}`);
  const kb = p.closed ? [] : p.opts.map((o, i) => [{ text: `${i + 1}. ${o}`.slice(0, 60), callback_data: `p:xp:pl:${p.id}:${i}` }]);
  if (!p.closed) kb.push([{ text: "🔒 قفل التصويت", callback_data: `p:xp:pl:${p.id}:x` }]);
  return { text: lines.join("\n"), kb };
}
async function pollLoad(env, id) {
  const r = await q1(env, `SELECT * FROM polls WHERE id = ?`, id);
  if (!r) return null;
  return Object.assign({}, r, { opts: JSON.parse(r.opts), votes: JSON.parse(r.votes || "{}") });
}
async function cmdPoll(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  let a = String(args || "").trim(), anon = false;
  if (/^(مجهول|anon)\s/i.test(a)) { anon = true; a = a.replace(/^\S+\s+/, ""); }
  const parts = a.split(/[|\n]/).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 3) return xrReply(env, msg, `اكتب السؤال واختيارات بينهم <code>|</code>\nمثال: <code>/استفتاء أحسن لعبة؟ | كورة | بلايستيشن | ببجي</code>\nمجهول: ابدأ بكلمة <code>مجهول</code>. ولو استفتاء بإجابة صح حط ★ بعد الإجابة الصح.`);
  const q = parts[0]; let opts = parts.slice(1, 9), correct = -1;
  opts = opts.map((o, i) => { if (/[★⭐]\s*$/.test(o)) { correct = i; return o.replace(/[★⭐]\s*$/, "").trim(); } return o; });
  return pollCreate(env, msg, q, opts, { anon, correct });
}
async function cbPoll(env, cb, chatId, msgId, tgId, parts) {
  await xInit(env);
  const p = await pollLoad(env, parts[2]);
  if (!p) return answerCb(env, cb.id, "الاستفتاء ده خلص");
  if (parts[3] === "x") {
    if (tgId !== p.creator && !(await isStaff(env, chatId, tgId))) return answerCb(env, cb.id, "القفل لصاحب الاستفتاء أو الأدمن");
    p.closed = 1;
    await run(env, `UPDATE polls SET closed = 1 WHERE id = ?`, p.id);
    await answerCb(env, cb.id, "اتقفل 🔒");
    const v = pollView(p); return edit(env, chatId, msgId, v.text, v.kb).catch(() => {});
  }
  if (p.closed) return answerCb(env, cb.id, "التصويت اتقفل");
  const i = Number(parts[3]);
  if (!(i >= 0 && i < p.opts.length)) return answerCb(env, cb.id);
  const first = p.votes[tgId] === undefined;
  p.votes[tgId] = i;
  await run(env, `UPDATE polls SET votes = ? WHERE id = ?`, JSON.stringify(p.votes), p.id);
  let pop = "صوتك اتسجل ✅";
  if (p.correct >= 0) {
    pop = i === p.correct ? "صح ✅" : "غلط ❌";
    if (first && i === p.correct) { await addPoints(env, chatId, tgId, 5).catch(() => {}); pop += " +5 نقاط"; }
  }
  await answerCb(env, cb.id, pop);
  const v = pollView(p); return edit(env, chatId, msgId, v.text, v.kb).catch(() => {});
}

/* ---------- اقتصاد: تحويل، هدية، إضافة/خصم، صندوق، يانصيب، سحب، لقب ---------- */
const TRANSFER_TAX = 0.05;
async function cmdTransfer(env, msg, args, gift) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (msg.reply_to_message && msg.reply_to_message.from && msg.reply_to_message.from.id === msg.from.id)
    return xrReply(env, msg, gift ? `مينفعش تهدي نفسك 🙂` : `مينفعش تحوّل لنفسك 🙂`);
  const tgt = await duelTarget(env, msg);
  const nB = clampB(xrBig(args));
  if (!tgt || tgt.unknown || nB <= 0n) return xrReply(env, msg, `رد على رسالة العضو واكتب المبلغ.\nمثال: <code>/${gift ? "هدية" : "حول"} 50</code>`);
  if (gift) {
    const GIFT_MIN = 10n;
    if (nB < GIFT_MIN) return xrReply(env, msg, `أقل هدية <b>${GIFT_MIN}</b> نقطة.`);
    const me = await walletOf(env, msg.chat.id, msg.from.id);
    if (toB(me.points) < nB) return xrReply(env, msg, `رصيدك <b>${nf(me.points)}</b> نقطة — مش كفاية لهدية <b>${nf(nB)}</b>.`);
    const tb = await bankOf(env, msg.chat.id, tgt.id);
    if (!tb) return xrReply(env, msg, `<b>${esc(tgt.name)}</b> معندوش حساب بنك — قوله يفتح حساب الأول (يكتب «بنك»).`);
  }
  if (nB < 10n) return xrReply(env, msg, `أقل مبلغ 10 نقاط.`);
  const taxB = gift ? 0n : (rdiv(nB * BigInt(Math.round(TRANSFER_TAX * 1000)), 100000n) > 1n ? rdiv(nB * BigInt(Math.round(TRANSFER_TAX * 1000)), 100000n) : 1n);
  if (!(await debit(env, msg.chat.id, msg.from.id, nB, false))) return xrReply(env, msg, `رصيدك مش كفاية.`);
  await addPoints(env, msg.chat.id, tgt.id, nB - taxB);
  await xrLog(env, msg.chat.id, gift ? "gift" : "transfer", msg.from.id, tgt.id, Number(clampB(nB)), "tax " + taxB.toString());
  const w = await walletOf(env, msg.chat.id, msg.from.id);
  return xrReply(env, msg, gift
    ? `🎁 <b>${esc(msg.from.first_name)}</b> بعت هدية <b>${nf(nB)}</b> نقطة لـ <b>${esc(tgt.name)}</b> 💝\nرصيدك: <b>${nf(w.points)}</b>`
    : `💸 اتحوّل <b>${nf(nB - taxB)}</b> نقطة لـ <b>${esc(tgt.name)}</b> (ضريبة ${nf(taxB)}).\nرصيدك: <b>${nf(w.points)}</b>`);
}
const cmdGift = (env, msg, args) => cmdTransfer(env, msg, args, true);
async function cmdAdjust(env, msg, args, sign) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `الأمر ده للأدمنز بس.`);
  const tgt = await duelTarget(env, msg); const n = xrNum(args);
  if (!tgt || tgt.unknown || !n) return xrReply(env, msg, `رد على رسالة العضو واكتب المبلغ. مثال: <code>/${sign > 0 ? "اضف" : "خصم"} 100</code>`);
  // السقف لكل الأعضاء ما عدا رصيد المالك نفسه
  if (n > 100000000 && !isOwner(env, tgt.id)) return xrReply(env, msg, `أقصى مبلغ في المرة <b>100,000,000</b> نقطة.`);
  if (sign > 0) await addPoints(env, msg.chat.id, tgt.id, n);
  else await run(env, `UPDATE points SET points = MAX(0, points - ?) WHERE chat_id = ? AND tg_id = ?`, n, msg.chat.id, tgt.id);
  await xrLog(env, msg.chat.id, sign > 0 ? "admin_add" : "admin_take", msg.from.id, tgt.id, n);
  const w = await walletOf(env, msg.chat.id, tgt.id);
  return xrReply(env, msg, `${sign > 0 ? "➕ اتضاف" : "➖ اتخصم"} <b>${nf(n)}</b> نقطة ${sign > 0 ? "لـ" : "من"} <b>${esc(tgt.name)}</b> (بواسطة ${esc(msg.from.first_name)}). رصيده: <b>${nf(w.points)}</b>`);
}
const cmdAdd = (env, msg, args) => cmdAdjust(env, msg, args, 1);
const cmdTake = (env, msg, args) => cmdAdjust(env, msg, args, -1);
const BOX_COST = 50;
async function cmdBox(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const wait = await cooled(env, `box:${msg.chat.id}:${msg.from.id}`, 30);
  if (wait) return xrReply(env, msg, `استنى ${wait} ثانية ⏳`);
  if (!(await debit(env, msg.chat.id, msg.from.id, BOX_COST, true, "صندوق"))) return xrReply(env, msg, `الصندوق بـ ${BOX_COST} نقطة ورصيدك مش كفاية.`);
  const r = Math.random(); let win, label;
  if (r < 0.02) { win = 500; label = "💎 الجايزة الكبرى!"; } else if (r < 0.12) { win = 150; label = "🎉 جايزة حلوة!"; }
  else if (r < 0.40) { win = 60; label = "🙂 كسبت شوية"; } else if (r < 0.70) { win = 25; label = "😅 أقل من اللي دفعته"; } else { win = 0; label = "📦 صندوق فاضي"; }
  if (win) await addPoints(env, msg.chat.id, msg.from.id, win);
  const w = await walletOf(env, msg.chat.id, msg.from.id);
  return xrReply(env, msg, `🎁 <b>الصندوق الغامض</b>\n${LINE}\n${label}\nدفعت ${BOX_COST} وطلع لك <b>${nf(win)}</b>\nرصيدك: <b>${nf(w.points)}</b>`, [[{ text: "🎁 صندوق تاني", callback_data: "p:xp:box" }]]);
}
const TICKET = 20;
async function cmdLottery(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const a = ansKey(args || "");
  const cid = msg.chat.id;
  if (a === "سحب" || a === "draw") {
    if (!(await isStaff(env, cid, msg.from.id))) return xrReply(env, msg, `السحب للأدمنز بس.`);
    const rows = await qa(env, `SELECT tg_id, tickets FROM lott WHERE chat_id = ? AND tickets > 0`, cid);
    if (!rows.length) return xrReply(env, msg, `مفيش تذاكر اتباعت لسه.`);
    const totalT = rows.reduce((s, r) => s + r.tickets, 0);
    const pool = totalT * TICKET;
    let pick = Math.floor(Math.random() * totalT), win = rows[0];
    for (const r of rows) { if (pick < r.tickets) { win = r; break; } pick -= r.tickets; }
    await run(env, `DELETE FROM lott WHERE chat_id = ?`, cid);
    await addPoints(env, cid, win.tg_id, pool); await xrLog(env, cid, "lottery", 0, win.tg_id, pool);
    const u = await q1(env, `SELECT first_name FROM users WHERE tg_id = ?`, win.tg_id);
    return send(env, cid, `🎟 <b>سحب اليانصيب</b>\n${LINE}\nالفايز: <a href="tg://user?id=${win.tg_id}">${esc((u && u.first_name) || "عضو")}</a> 🎉\nالجايزة: <b>${pool}</b> نقطة`);
  }
  const n = Math.max(1, Math.min(20, xrNum(args) || 1));
  if (!(await debit(env, cid, msg.from.id, n * TICKET, true, "يانصيب"))) return xrReply(env, msg, `التذكرة ${TICKET} نقطة ورصيدك مش كفاية.`);
  await run(env, `INSERT INTO lott (chat_id, tg_id, tickets) VALUES (?, ?, ?) ON CONFLICT(chat_id, tg_id) DO UPDATE SET tickets = tickets + ?`, cid, msg.from.id, n, n);
  const all = await q1(env, `SELECT SUM(tickets) AS t FROM lott WHERE chat_id = ?`, cid);
  const mine = await q1(env, `SELECT tickets FROM lott WHERE chat_id = ? AND tg_id = ?`, cid, msg.from.id);
  return xrReply(env, msg, `🎟 اشتريت <b>${n}</b> تذكرة. عندك <b>${mine.tickets}</b> من <b>${all.t}</b>.\nالجايزة الحالية: <b>${all.t * TICKET}</b> نقطة. الأدمن بيسحب بـ <code>/يانصيب سحب</code>.`);
}
async function cmdGiveaway(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `السحب للأدمنز بس.`);
  const prize = String(args || "").trim();
  if (!prize) return xrReply(env, msg, `اكتب الجايزة. مثال: <code>/سحب جايزة 100 نقطة</code> (لو كتبت رقم نقاط، الفايز بياخدها تلقائي).`);
  const pts = /نقط|نقاط|points/i.test(prize) ? xrNum(prize) : 0;
  const id = xrId();
  const r = await send(env, msg.chat.id, `🎉 <b>سحب على جايزة</b>\n${LINE}\nالجايزة: <b>${esc(prize)}</b>\nاضغط تشارك. المشاركين: 0`,
    [[{ text: "🙋 شارك", callback_data: `p:xp:gv:${id}:j` }, { text: "🎲 اسحب (للأدمن)", callback_data: `p:xp:gv:${id}:d` }]]).catch(() => null);
  await run(env, `INSERT INTO giveaways (id, chat_id, msg_id, creator, prize, pts, ents, created_at) VALUES (?, ?, ?, ?, ?, ?, '[]', ?)`, id, msg.chat.id, r && r.message_id || null, msg.from.id, prize, pts, Date.now());
}
async function cbGiveaway(env, cb, chatId, msgId, tgId, parts) {
  await xInit(env);
  const g = await q1(env, `SELECT * FROM giveaways WHERE id = ?`, parts[2]);
  if (!g) return answerCb(env, cb.id, "السحب ده خلص");
  if (g.closed) return answerCb(env, cb.id, "السحب اتقفل");
  let ents = []; try { ents = JSON.parse(g.ents); } catch (_) {}
  if (parts[3] === "j") {
    if (ents.some((e) => e.id === tgId)) return answerCb(env, cb.id, "انت مشارك خلاص 👍");
    ents.push({ id: tgId, n: cb.from.first_name || "عضو" });
    await run(env, `UPDATE giveaways SET ents = ? WHERE id = ?`, JSON.stringify(ents), g.id);
    await answerCb(env, cb.id, "اتسجلت 🎉");
    return edit(env, chatId, msgId, `🎉 <b>سحب على جايزة</b>\n${LINE}\nالجايزة: <b>${esc(g.prize)}</b>\nاضغط تشارك. المشاركين: <b>${ents.length}</b>`,
      [[{ text: "🙋 شارك", callback_data: `p:xp:gv:${g.id}:j` }, { text: "🎲 اسحب (للأدمن)", callback_data: `p:xp:gv:${g.id}:d` }]]).catch(() => {});
  }
  if (tgId !== g.creator && !(await isStaff(env, chatId, tgId))) return answerCb(env, cb.id, "السحب للأدمن");
  if (!ents.length) return answerCb(env, cb.id, "مفيش مشاركين لسه");
  const w = xpick(ents);
  const rr = await run(env, `UPDATE giveaways SET closed = 1 WHERE id = ? AND closed = 0`, g.id);
  if (!(rr && rr.meta && rr.meta.changes > 0)) return answerCb(env, cb.id);
  if (g.pts) await addPoints(env, chatId, w.id, g.pts);
  await answerCb(env, cb.id, "اتسحب 🎉");
  return edit(env, chatId, msgId, `🎉 <b>نتيجة السحب</b>\n${LINE}\nالجايزة: <b>${esc(g.prize)}</b>\nالفايز: <a href="tg://user?id=${w.id}">${esc(w.n)}</a> 🏆${g.pts ? `\n💰 اتضافت ${g.pts} نقطة لرصيده` : ""}\nعدد المشاركين: ${ents.length}`, []).catch(() => {});
}
const TITLE_COST = 500;
async function cmdTitle(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const t = String(args || "").trim().replace(/[<>]/g, "").slice(0, 24);
  if (!t) { const r = await q1(env, `SELECT title FROM titles WHERE chat_id = ? AND tg_id = ?`, msg.chat.id, msg.from.id);
    return xrReply(env, msg, `لقبك: <b>${esc((r && r.title) || "مفيش")}</b>\nتشتري لقب بـ ${TITLE_COST} نقطة: <code>/لقب الملك</code>`); }
  if (/(https?:|t\.me|@)/i.test(t)) return xrReply(env, msg, `اللقب ميحتويش لينكات أو @.`);
  if (!(await debit(env, msg.chat.id, msg.from.id, TITLE_COST, true, "لقب"))) return xrReply(env, msg, `اللقب بـ ${TITLE_COST} نقطة ورصيدك مش كفاية.`);
  await run(env, `INSERT INTO titles (chat_id, tg_id, title) VALUES (?, ?, ?) ON CONFLICT(chat_id, tg_id) DO UPDATE SET title = excluded.title`, msg.chat.id, msg.from.id, t);
  return xrReply(env, msg, `👑 لقبك دلوقتي: <b>${esc(t)}</b>`);
}
async function cmdSeason(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`);
  return send(env, msg.chat.id, `🔄 <b>موسم جديد</b>\nده هيصفّر نقاط كل أعضاء الجروب ويعلن أعلى ٣ في الموسم اللي خلص. متأكد؟`,
    [[{ text: "✅ أيوه، ابدأ موسم جديد", callback_data: `p:xp:ss:${msg.from.id}` }, { text: "❌ لا", callback_data: "p:xp:ssn" }]], { reply_to_message_id: msg.message_id }).catch(() => {});
}
async function cbSeason(env, cb, chatId, msgId, tgId, parts) {
  if (parts[1] === "ssn") { await answerCb(env, cb.id); return edit(env, chatId, msgId, `اتلغى 👌`, []).catch(() => {}); }
  if (String(tgId) !== parts[2]) return answerCb(env, cb.id, "الزر ده لصاحب الأمر");
  if (!(await isStaff(env, chatId, tgId))) return answerCb(env, cb.id, "للأدمنز بس");
  const top = await qa(env, `SELECT p.tg_id, p.points, u.first_name FROM points p LEFT JOIN users u ON u.tg_id = p.tg_id WHERE p.chat_id = ? ORDER BY p.points DESC LIMIT 3`, chatId);
  await xrLog(env, chatId, "season_reset", tgId, 0, top.length ? top[0].points : 0, JSON.stringify(top.map((r) => [r.tg_id, r.points])));
  await run(env, `UPDATE points SET points = 0 WHERE chat_id = ?`, chatId);
  await answerCb(env, cb.id, "اتصفّرت");
  return edit(env, chatId, msgId, [`🏁 <b>الموسم خلص</b>`, LINE, ...top.map((r, i) => `${MEDALS[i]} ${esc(r.first_name || "عضو")} · ${r.points}`), LINE, `موسم جديد بدأ. بالتوفيق للكل!`].join("\n"), []).catch(() => {});
}

/* ---------- ملاحظات واقتباسات ---------- */
async function cmdNote(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const a = String(args || "").trim();
  if (!a) return xrReply(env, msg, `📝 <b>ملاحظات الجروب</b>\n<code>/ملاحظة اسم</code> تعرضها\n<code>/ملاحظة اسم النص</code> تحفظها (للأدمنز)\n<code>/ملاحظات</code> القايمة\n<code>/مسح ملاحظة اسم</code>`);
  const [name, ...rest] = a.split(/\s+/); const key = ansKey(name);
  if (!rest.length) {
    const r = await q1(env, `SELECT body FROM notes WHERE chat_id = ? AND name = ?`, msg.chat.id, key);
    return xrReply(env, msg, r ? `📝 <b>${esc(name)}</b>\n${LINE}\n${esc(r.body)}` : `مفيش ملاحظة بالاسم ده.`);
  }
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `حفظ الملاحظات للأدمنز بس.`);
  await run(env, `INSERT INTO notes (chat_id, name, body, by_id, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(chat_id, name) DO UPDATE SET body = excluded.body, by_id = excluded.by_id, updated_at = excluded.updated_at`,
    msg.chat.id, key, rest.join(" ").slice(0, 3000), msg.from.id, Date.now());
  return xrReply(env, msg, `✅ اتحفظت الملاحظة <b>${esc(name)}</b>.`);
}
async function cmdNotes(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const rows = await qa(env, `SELECT name FROM notes WHERE chat_id = ? ORDER BY name LIMIT 60`, msg.chat.id);
  return xrReply(env, msg, rows.length ? `📝 <b>الملاحظات</b>\n${LINE}\n${rows.map((r) => "• <code>" + esc(r.name) + "</code>").join("\n")}\n<i>اعرض واحدة بـ /ملاحظة اسم</i>` : `مفيش ملاحظات محفوظة لسه.`);
}
async function cmdDelNote(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`);
  const r = await run(env, `DELETE FROM notes WHERE chat_id = ? AND name = ?`, msg.chat.id, ansKey(args || ""));
  return xrReply(env, msg, r && r.meta && r.meta.changes ? `🗑 اتمسحت.` : `مفيش ملاحظة بالاسم ده.`);
}
async function cmdQuote(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const rp = msg.reply_to_message;
  if (rp && (rp.text || rp.caption)) {
    const text = String(rp.text || rp.caption).slice(0, 600);
    await run(env, `INSERT INTO quotes (chat_id, text, who, by_id, created_at) VALUES (?, ?, ?, ?, ?)`, msg.chat.id, text, (rp.from && (rp.from.first_name || rp.from.username)) || "", msg.from.id, Date.now());
    return xrReply(env, msg, `📌 اتحفظ الاقتباس.`);
  }
  const r = await q1(env, `SELECT text, who FROM quotes WHERE chat_id = ? ORDER BY random() LIMIT 1`, msg.chat.id);
  return xrReply(env, msg, r ? `💬 <i>${esc(r.text)}</i>\n— <b>${esc(r.who)}</b>` : `مفيش اقتباسات. رد على رسالة حلوة واكتب <code>/اقتباس</code>.`, [[{ text: "💬 اقتباس تاني", callback_data: "p:xp:qt" }]]);
}

/* ---------- جدولة: إعلانات، عدّاد، ميلاد ---------- */
function parseDelay(s) {
  const m = A2E(s).trim().match(/^(\d+)\s*(m|min|د|دقيقة|دقايق|h|س|ساعة|ساعات|d|ي|يوم|ايام|أيام)$/i);
  if (!m) return 0;
  const n = parseInt(m[1], 10), u = m[2].toLowerCase();
  const mult = /^(m|min|د|دقيقة|دقايق)$/.test(u) ? 60 : /^(h|س|ساعة|ساعات)$/.test(u) ? 3600 : 86400;
  return n * mult * 1000;
}
async function cmdAnnounce(env, msg, args, repeat) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `الأمر ده للأدمنز بس.`);
  const parts = String(args || "").trim().split(/\s+/); const d = parseDelay(parts.shift() || ""); const text = parts.join(" ").trim();
  if (!d || !text) return xrReply(env, msg, repeat ? `مثال: <code>/اعلان متكرر 1d الجروب بيفتح الساعة ٩</code> (دقايق m · ساعات h · أيام d، أقل مدة 10 دقايق)` : `مثال: <code>/اعلان 2h فاضل ساعتين على المسابقة</code> (دقايق m · ساعات h · أيام d)`);
  if (repeat && d < 600000) return xrReply(env, msg, `أقل مدة للتكرار 10 دقايق.`);
  const cnt = await q1(env, `SELECT COUNT(*) AS n FROM sched WHERE chat_id = ?`, msg.chat.id);
  if (cnt && cnt.n >= 10) return xrReply(env, msg, `وصلت للحد (10 إعلانات مجدولة). امسح واحد بـ /الاعلانات.`);
  await run(env, `INSERT INTO sched (chat_id, at, every, text, by_id) VALUES (?, ?, ?, ?, ?)`, msg.chat.id, Date.now() + d, repeat ? d : 0, text.slice(0, 1500), msg.from.id);
  return xrReply(env, msg, `⏰ اتجدول${repeat ? " (متكرر)" : ""}. هيتبعت بعد ${Math.round(d / 60000)} دقيقة.`);
}
const cmdAnnounceRep = (env, msg, args) => cmdAnnounce(env, msg, args, true);
async function cmdSchedList(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`);
  const del = xrNum(args);
  if (del) { await run(env, `DELETE FROM sched WHERE chat_id = ? AND id = ?`, msg.chat.id, del); return xrReply(env, msg, `🗑 اتمسح.`); }
  const rows = await qa(env, `SELECT id, at, every, text FROM sched WHERE chat_id = ? ORDER BY at LIMIT 10`, msg.chat.id);
  return xrReply(env, msg, rows.length ? `⏰ <b>الإعلانات المجدولة</b>\n${LINE}\n${rows.map((r) => `#${r.id} · بعد ${Math.max(0, Math.round((r.at - Date.now()) / 60000))} د${r.every ? " (متكرر)" : ""} · ${esc(r.text.slice(0, 40))}`).join("\n")}\n<i>للمسح: /الاعلانات رقم</i>` : `مفيش إعلانات مجدولة.`);
}
async function cmdCountdown(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const m = A2E(String(args || "")).match(/(\d{4}-\d{2}-\d{2})\s+(.+)/);
  if (!m) return xrReply(env, msg, `مثال: <code>/عد 2027-01-15 امتحان الفيزياء</code>`);
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`);
  const days = Math.ceil((Date.parse(m[1] + "T00:00:00Z") - (Date.now() + 2 * 3600000)) / 86400000);
  if (!(days >= 0)) return xrReply(env, msg, `التاريخ ده عدّى.`);
  const r = await send(env, msg.chat.id, `⏳ <b>${esc(m[2])}</b>\nفاضل <b>${days}</b> يوم`).catch(() => null);
  await kvSet(env, `cd:${msg.chat.id}:${r && r.message_id}`, JSON.stringify({ d: m[1], n: m[2] }), r && r.message_id || 0);
}
async function cmdBday(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const m = A2E(String(args || "")).match(/(\d{1,2})[-\/](\d{1,2})/);
  if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) return xrReply(env, msg, `اكتب يوم ميلادك كده: <code>/ميلادي 12-25</code> (شهر-يوم)`);
  const md = String(m[1]).padStart(2, "0") + "-" + String(m[2]).padStart(2, "0");
  await run(env, `INSERT INTO bday (chat_id, tg_id, md, name) VALUES (?, ?, ?, ?) ON CONFLICT(chat_id, tg_id) DO UPDATE SET md = excluded.md, name = excluded.name`, msg.chat.id, msg.from.id, md, msg.from.first_name || "");
  return xrReply(env, msg, `🎂 اتسجل عيد ميلادك (${md}). هبارك لك في يومك.`);
}
const DAILY_TASKS = ["اقرا صفحة من كتاب","اشرب ٨ كوبايات مية","اتصل بحد من أهلك","اتمشى ١٥ دقيقة","ذاكر ٣٠ دقيقة من غير موبايل","رتّب سريرك ومكتبك","قول كلمة حلوة لحد في الجروب","اسمع أذكار الصباح أو المساء","تصدّق بحاجة صغيرة","نام بدري النهاردة"];
async function cmdDailyTask(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const t = DAILY_TASKS[Math.floor(Date.parse(todayKey()) / 86400000) % DAILY_TASKS.length];
  return xrReply(env, msg, `🎯 <b>تحدي النهاردة</b>\n${LINE}\n${esc(t)}\n\n<i>لما تخلّصه دوس الزرار وخد +15 نقطة (مرة في اليوم).</i>`, [[{ text: "✅ خلّصتها", callback_data: "p:xp:dt" }]]);
}
async function cmdStreak(env, msg) {
  await xInit(env);
  const r = await kvGet(env, `streak:${msg.chat.type === "private" ? 0 : msg.chat.id}:${msg.from.id}`);
  return xrReply(env, msg, `🔥 سلسلتك: <b>${(r && r.n) || 0}</b> يوم متتالي. خد /يومي كل يوم عشان تكبر.`);
}

/* ---------- كارت الجروب ---------- */
async function cmdGroupCard(env, msg) {
  if (xrGroupOnly(env, msg)) return;
  const chatId = msg.chat.id;
  const [cnt, admins, grp, pts] = await Promise.all([
    api(env, "getChatMemberCount", { chat_id: chatId }).catch(() => null),
    api(env, "getChatAdministrators", { chat_id: chatId }).catch(() => []),
    getGroup(env, chatId), q1(env, `SELECT COUNT(*) AS n, COALESCE(SUM(points),0) AS s FROM points WHERE chat_id = ?`, chatId),
  ]);
  const names = (Array.isArray(admins) ? admins : []).filter((a) => !a.user.is_bot).slice(0, 6).map((a) => esc(a.user.first_name || a.user.username)).join("، ");
  return send(env, chatId, [`🪪 <b>${esc(cleanTitle(msg.chat.title) || "الجروب")}</b>`, LINE,
    `👥 الأعضاء: <b>${cnt || "؟"}</b>`, `🛡 الأدمنز: ${names || "—"}`, `📜 القوانين: ${grp && grp.rules ? "متحددة" : "لسه"}`,
    `💰 لاعبين بنقاط: <b>${(pts && pts.n) || 0}</b> · مجموع النقاط: <b>${(pts && pts.s) || 0}</b>`].join("\n"), null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

/* ---------- المؤقت (cron كل دقيقة) ---------- */
async function vidProbe(env) {
  if (await kvGet(env, "vp:done")) return; await kvSet(env, "vp:done", "1", 1);
  const pv = VID_PROVIDERS[0]; let m = "";
  try { const out = await gradioRun(pv.host, pv.api, pv.data("a cat walking on a street"), 20000); m = "OK " + JSON.stringify(out).slice(0, 150); } catch (e) { m = String((e && e.message) || e).slice(0, 200); }
  await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, null, "ai:vidprobe", m);
}
/* ---------- باك أب يومي لكل بيانات المستخدمين ---------- */
const BK_TABLES = ["points","bank","econ_log","titles","lott","ach","wins","bets","auctions",
  "market","giveaways","tours","invites","invite_links","warns","ranks","users","bday","notes",
  "quotes","rem","reminders","sched","tasbih","games","duels","trivia_seen","xkv","ai_mem",
  "ai_prefs","ai_quota","groups","files","polls","cpeople","chatty","yt_channels"];

async function bkInit(env) {
  await run(env, `CREATE TABLE IF NOT EXISTS backups (id TEXT PRIMARY KEY, ts INTEGER, size INTEGER, json TEXT)`).catch(() => {});
}

async function bkRun(env) {
  await bkInit(env);
  const dump = { ts: Date.now(), version: VERSION, tables: {}, missing: [] };
  for (const t of BK_TABLES) {
    try { dump.tables[t] = await qa(env, `SELECT * FROM ${t}`); }
    catch (e) { dump.tables[t] = null; dump.missing.push(t); }
  }
  const json = JSON.stringify(dump);
  const id = new Date(Date.now() + 2 * 3600000).toISOString().slice(0, 10);
  await run(env, `INSERT OR REPLACE INTO backups (id, ts, size, json) VALUES (?, ?, ?, ?)`, id, Date.now(), json.length, json);
  await run(env, `DELETE FROM backups WHERE id NOT IN (SELECT id FROM backups ORDER BY ts DESC LIMIT 14)`);
  let rows = 0;
  for (const t of Object.keys(dump.tables)) rows += dump.tables[t] ? dump.tables[t].length : 0;
  return { id, size: json.length, rows, missing: dump.missing };
}

async function bkDaily(env) {
  const cairo = new Date(Date.now() + 2 * 3600000);
  if (cairo.getUTCHours() !== 4) return null;
  const day = cairo.toISOString().slice(0, 10);
  const last = await kvGet(env, "backup:last").catch(() => null);
  if (last && last.v === day) return null;
  await kvSet(env, "backup:last", day, 0).catch(() => {});
  return await bkRun(env).catch(() => null);
}

async function runCron(env) {
  if (!env.DB) return;
  await xInit(env);
  // نبضة الكرون — بنعرف منها آخر مرة الكرون اشتغل فعلًا
  await kvSet(env, "cron:last", String(Date.now()), 0).catch(() => {});
  // المهام اللي المستخدم مستنيها بتحصل الأول (مؤقتات الجروب والتذكيرات)،
  // لأن cron بياخد وقت محدود ولو المهام التقيلة قبله خدت الوقت كله بيضيع
  await grpTimerCron(env).catch(() => {});
  await remCron(env).catch(() => {});
  await duelRemind(env, DUEL_REMIND_MS).catch(() => {});
  await duelExpire(env, DUEL_PENDING_MS).catch(() => {});
  await slCron(env).catch(() => {});
  await cronMore3(env).catch(() => {});
  await cronMore(env).catch(() => {});
  await ytCron(env).catch(() => {});
  await vidProbe(env).catch(() => {});
  await bkDaily(env).catch(() => {});
  const nowT = Date.now();
  // بطولة اتفتح تسجيلها ومحدش بدأها، أو بطولة واقفة يوم كامل: بنقفلها عشان متقفلش الجروب
  const staleReg = await qa(env, `SELECT id, chat_id, msg_id FROM tours WHERE status = 'reg' AND created_at < ?`, nowT - 3600000).catch(() => []);
  for (const t of staleReg) {
    const r = await run(env, `UPDATE tours SET status = 'cancel', ver = ver + 1 WHERE id = ? AND status = 'reg'`, t.id).catch(() => null);
    if (!(r && r.meta && r.meta.changes > 0)) continue;
    if (t.msg_id) await edit(env, t.chat_id, t.msg_id, `⌛ البطولة اتلغت — محدش بدأها في ساعة.`, []).catch(() => {});
    await send(env, t.chat_id, `⌛ <b>بطولة اتلغت</b>\n${LINE}\nالتسجيل فضل مفتوح ساعة ومحدش بدأها. اكتب <code>/بطولة</code> لو عايزين واحدة جديدة.`).catch(() => {});
  }
  const stalePlay = await qa(env, `SELECT id FROM tours WHERE status = 'play' AND created_at < ?`, nowT - 86400000).catch(() => []);
  for (const t of stalePlay) await run(env, `UPDATE tours SET status = 'cancel', ver = ver + 1 WHERE id = ? AND status = 'play'`, t.id).catch(() => {});
  const now = Date.now();
  const due = await qa(env, `SELECT * FROM sched WHERE at <= ? ORDER BY at LIMIT 20`, now);
  for (const s of due) {
    const nxt = s.every ? s.at + Math.ceil((now - s.at + 1) / s.every) * s.every : 0;
    if (nxt) await run(env, `UPDATE sched SET at = ? WHERE id = ?`, nxt, s.id); else await run(env, `DELETE FROM sched WHERE id = ?`, s.id);
    await send(env, s.chat_id, `📢 ${esc(s.text)}`).catch(async (e) => { if (/kicked|chat not found|forbidden/i.test(String(e.message))) await run(env, `DELETE FROM sched WHERE chat_id = ?`, s.chat_id); });
  }
  const cairo = new Date(now + 2 * 3600000);
  if (cairo.getUTCHours() === 9 && cairo.getUTCMinutes() < 3) {
    const key = "daily:" + todayKey();
    if (!(await kvGet(env, key))) {
      await kvSet(env, key, "1", 1);
      const md = String(cairo.getUTCMonth() + 1).padStart(2, "0") + "-" + String(cairo.getUTCDate()).padStart(2, "0");
      const bs = await qa(env, `SELECT chat_id, tg_id, name FROM bday WHERE md = ?`, md);
      for (const b of bs) await send(env, b.chat_id, `🎂🎉 كل سنة وانت طيب يا <a href="tg://user?id=${b.tg_id}">${esc(b.name || "صاحبنا")}</a>! عقبال مية سنة 💐`).catch(() => {});
      const cds = await qa(env, `SELECT k, v FROM xkv WHERE k LIKE 'cd:%'`);
      for (const c of cds) {
        const [, chat, mid] = c.k.split(":"); let o; try { o = JSON.parse(c.v); } catch (_) { continue; }
        const days = Math.ceil((Date.parse(o.d + "T00:00:00Z") - now - 2 * 3600000) / 86400000);
        if (days < 0) { await run(env, `DELETE FROM xkv WHERE k = ?`, c.k); continue; }
        await edit(env, Number(chat), Number(mid), `⏳ <b>${esc(o.n)}</b>\nفاضل <b>${days}</b> يوم`).catch(() => {});
      }
      const on = await qa(env, `SELECT k FROM xkv WHERE k LIKE 'dailypost:%' AND v = '1'`);
      for (const c of on) {
        const chat = Number(c.k.split(":")[1]);
        await send(env, chat, `☀️ <b>صباح الخير</b>\n${LINE}\n${esc(egPick(EG_JOKES))}`, [[{ text: "🧩 فزورة اليوم", callback_data: "p:fzr:new" }, { text: "🎯 سؤال اليوم", callback_data: "p:trvc:-" }]]).catch(() => {});
      }
    }
  }
}
async function cmdDailyPost(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`);
  const on = !/off|ايقاف|وقف|اقفل|لا/i.test(String(args || ""));
  await kvSet(env, `dailypost:${msg.chat.id}`, on ? "1" : "0", 0);
  return xrReply(env, msg, on ? `☀️ هبعت نكتة كل صباح (٩ بتوقيت القاهرة تقريباً). للإيقاف: <code>/يومية ايقاف</code>` : `تمام، وقفت الرسالة اليومية.`);
}

/* ================= مواقيت الصلاة · الطقس · التذكيرات ================= */
const SL_KEYS = [["Fajr", "الفجر"], ["Sunrise", "الشروق"], ["Dhuhr", "الظهر"], ["Asr", "العصر"], ["Maghrib", "المغرب"], ["Isha", "العشاء"]];
const SL_PRAY = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];
const DEFAULT_CITY = { name: "القاهرة", country: "مصر", lat: 30.06263, lon: 31.24967, tz: "Africa/Cairo" };
const HIJRI_MONTHS = ["محرم", "صفر", "ربيع الأول", "ربيع الآخر", "جمادى الأولى", "جمادى الآخرة", "رجب", "شعبان", "رمضان", "شوال", "ذو القعدة", "ذو الحجة"];
const WCODE = { 0: "صحو ☀️", 1: "صحو غالبًا 🌤", 2: "غيوم متفرقة ⛅", 3: "غيوم ☁️", 45: "شبورة 🌫", 48: "شبورة متجمدة 🌫", 51: "رذاذ خفيف 🌦", 53: "رذاذ 🌦", 55: "رذاذ كثيف 🌦", 61: "مطر خفيف 🌧", 63: "مطر 🌧", 65: "مطر غزير 🌧", 66: "مطر متجمد 🌧", 67: "مطر متجمد غزير 🌧", 71: "تلج خفيف 🌨", 73: "تلج 🌨", 75: "تلج كثيف 🌨", 77: "حبيبات تلج 🌨", 80: "زخات مطر 🌦", 81: "زخات 🌦", 82: "زخات غزيرة ⛈", 85: "زخات تلج 🌨", 86: "زخات تلج غزيرة 🌨", 95: "عاصفة رعدية ⛈", 96: "رعدية مع برد ⛈", 99: "رعدية شديدة ⛈" };

async function httpJson(url, ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms || 9000);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "mohamed-bot/1.0", Accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}

function tzNow(tz) {
  const zone = tz || "Africa/Cairo";
  let g = {};
  try {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date());
    for (const p of parts) g[p.type] = p.value;
  } catch (_) {
    const d = new Date(Date.now() + 2 * 3600000);
    g = { year: String(d.getUTCFullYear()), month: String(d.getUTCMonth() + 1).padStart(2, "0"), day: String(d.getUTCDate()).padStart(2, "0"), hour: String(d.getUTCHours()), minute: String(d.getUTCMinutes()) };
  }
  const hh = g.hour === "24" ? "00" : g.hour;
  return { key: `${g.year}-${g.month}-${g.day}`, mins: (+hh) * 60 + (+g.minute), hh: +hh, mm: +g.minute };
}

function arDate(tz) {
  try { return new Intl.DateTimeFormat("ar-EG-u-nu-latn", { timeZone: tz || "Africa/Cairo", weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(new Date()); }
  catch (_) { return ""; }
}
function hijriToday(tz) {
  try {
    return new Intl.DateTimeFormat("ar-EG-u-ca-islamic-umalqura-nu-latn", { timeZone: tz || "Africa/Cairo", day: "numeric", month: "long", year: "numeric" }).format(new Date());
  } catch (_) { return ""; }
}
function hijriAr(s) {
  const m = String(s || "").match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (!m) return "";
  return `${+m[1]} ${HIJRI_MONTHS[(+m[2] - 1 + 12) % 12]} ${m[3]} هـ`;
}
function arDur(mins) {
  const h = Math.floor(mins / 60), m = mins % 60;
  if (h && m) return `${h} ساعة و${m} دقيقة`;
  if (h) return `${h} ساعة`;
  return `${m} دقيقة`;
}
function slMins(hhmm) { const [h, m] = String(hhmm || "").split(":").map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1; }
function nextPrayer(times, mins) {
  for (const p of SL_PRAY) {
    const pm = slMins(times[p]);
    if (pm >= 0 && pm > mins) return { p, at: times[p], left: pm - mins, tomorrow: false };
  }
  const f = slMins(times.Fajr);
  return { p: "Fajr", at: times.Fajr || "05:00", left: 1440 - mins + (f >= 0 ? f : 300), tomorrow: true };
}

async function cityGet(env, chatId) {
  const row = await kvGet(env, `city:${chatId}`);
  if (row && row.v) { try { const o = JSON.parse(row.v); if (o && o.lat && o.lon) return o; } catch (_) {} }
  return DEFAULT_CITY;
}
async function citySet(env, chatId, o) { await kvSet(env, `city:${chatId}`, JSON.stringify(o), 0); }

async function prayerTimes(env, chatId, force) {
  const city = await cityGet(env, chatId);
  const t = tzNow(city.tz);
  const ck = `sl:${chatId}:${t.key}`;
  if (!force) {
    const c = await kvGet(env, ck);
    if (c && c.v) { try { const o = JSON.parse(c.v); if (o && o.times && o.times.Fajr) return o; } catch (_) {} }
  }
  const url = `https://api.aladhan.com/v1/timings/${t.key}?latitude=${city.lat}&longitude=${city.lon}&method=5`;
  const j = await httpJson(url, 9000);
  const d = j && j.data;
  if (!d || !d.timings) throw new Error("aladhan: no data");
  const times = {};
  for (const [k] of SL_KEYS) times[k] = String(d.timings[k] || "").slice(0, 5);
  if (slMins(times.Fajr) < 0) throw new Error("aladhan: bad times");
  const out = { date: t.key, hijri: (d.date && d.date.hijri && d.date.hijri.date) || "", times, city: city.name, country: city.country || "", fetched: Date.now() };
  await kvSet(env, ck, JSON.stringify(out), 0);
  return out;
}

function slText(env, pt, city, alertOn) {
  const t = tzNow(city.tz);
  const nx = nextPrayer(pt.times, t.mins);
  const nxName = (SL_KEYS.find((x) => x[0] === nx.p) || [, "الفجر"])[1];
  const lines = [
    `🕌 <b>مواقيت الصلاة</b> — <b>${esc(city.name)}</b>`,
    LINE,
    `📅 ${arDate(city.tz)}`,
  ];
  const hj = hijriToday(city.tz);
  if (hj) lines.push(`🌙 ${hj}`);
  lines.push(LINE);
  for (const [k, label] of SL_KEYS) {
    const v = pt.times[k];
    if (!v) continue;
    const on = nx.p === k && !nx.tomorrow;
    lines.push(`${on ? "▶️" : "•"} <b>${label}</b>   <code>${v}</code>`);
  }
  lines.push(LINE);
  lines.push(`⏳ فاضل <b>${arDur(nx.left)}</b> على <b>${nxName}${nx.tomorrow ? " بكرة" : ""}</b>`);
  if (alertOn) lines.push(`🔔 التنبيه شغال — هبعتلك رسالة مع كل صلاة.`);
  return lines.join("\n");
}

async function cmdPrayerTimes(env, msg, args) {
  await xInit(env);
  const city = await cityGet(env, msg.chat.id);
  let pt;
  try { pt = await prayerTimes(env, msg.chat.id, /تحديث|refresh/i.test(String(args || ""))); }
  catch (e) { return xrReply(env, msg, `⚠️ مش قادر أجيب المواقيت دلوقتي. جرّب تاني بعد شوية.`); }
  const row = await kvGet(env, `slon:${msg.chat.id}`);
  const on = !!(row && row.v === "1");
  const kb = [
    [{ text: on ? "🔕 اقفل التنبيه" : "🔔 شغّل تنبيه الصلاة", callback_data: "p:sl:t" }],
    [{ text: "⏰ فكّرني قبل الصلاة", callback_data: "p:sl:b" }],
    [{ text: "🏙 غيّر المدينة", callback_data: "p:sl:c" }, { text: "🔄 تحديث", callback_data: "p:sl:r" }],
  ];
  return xrReply(env, msg, slText(env, pt, city, on), kb);
}

async function cmdCity(env, msg, args) {
  await xInit(env);
  const q = String(args || "").trim();
  if (!q) {
    const city = await cityGet(env, msg.chat.id);
    return xrReply(env, msg, `🏙 مدينتك الحالية: <b>${esc(city.name)}</b>\nللتغيير: <code>/مدينتي الإسكندرية</code>`);
  }
  let r = null;
  try {
    const g = await httpJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=ar`, 8000);
    r = (g && g.results && g.results[0]) || null;
  } catch (_) {}
  if (!r) return xrReply(env, msg, `مش لاقي مدينة اسمها «${esc(q)}». جرّب تكتبها بطريقة تانية (مثال: <code>/مدينتي أسوان</code>).`);
  const city = { name: r.name || q, country: r.country || "", lat: r.latitude, lon: r.longitude, tz: r.timezone || "Africa/Cairo" };
  await citySet(env, msg.chat.id, city);
  let extra = "";
  try {
    const pt = await prayerTimes(env, msg.chat.id, true);
    const t = tzNow(city.tz);
    const nx = nextPrayer(pt.times, t.mins);
    const nxName = (SL_KEYS.find((x) => x[0] === nx.p) || [, "الفجر"])[1];
    extra = `\n${LINE}\nالفجر <code>${pt.times.Fajr}</code> · الظهر <code>${pt.times.Dhuhr}</code> · العصر <code>${pt.times.Asr}</code>\nالمغرب <code>${pt.times.Maghrib}</code> · العشاء <code>${pt.times.Isha}</code>\n⏳ أقرب صلاة: <b>${nxName}${nx.tomorrow ? " بكرة" : ""}</b> بعد ${arDur(nx.left)}`;
  } catch (_) { extra = `\n(المواقيت هتظهر لما تكتب /مواقيت)`; }
  return xrReply(env, msg, `🏙 المدينة اتظبطت: <b>${esc(city.name)}${city.country ? "، " + esc(city.country) : ""}</b>${extra}`, [[{ text: "🕌 مواقيت الصلاة", callback_data: "m:c:salat" }]]);
}

async function cmdPrayerAlert(env, msg, args) {
  await xInit(env);
  const a = String(args || "").trim();
  const row = await kvGet(env, `slon:${msg.chat.id}`);
  let on = !(row && row.v === "1");
  if (/ايقاف|إيقاف|وقف|اقفل|قفل|off|لا/i.test(a)) on = false;
  if (/تشغيل|شغل|فعل|on|اه|أه/i.test(a)) on = true;
  await kvSet(env, `slon:${msg.chat.id}`, on ? "1" : "0", 0);
  const city = await cityGet(env, msg.chat.id);
  return xrReply(env, msg, on
    ? `🔔 تمام — هبعتلك تنبيه مع كل صلاة في <b>${esc(city.name)}</b>.\nللإيقاف: <code>/تنبيه الصلاة ايقاف</code>`
    : `🔕 وقفت تنبيه الصلاة.`, [[{ text: "🕌 المواقيت", callback_data: "m:c:salat" }]]);
}

async function cmdWeather(env, msg, args) {
  await xInit(env);
  const city = await cityGet(env, msg.chat.id);
  let j;
  try {
    j = await httpJson(`https://api.open-meteo.com/v1/forecast?latitude=${city.lat}&longitude=${city.lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=${encodeURIComponent(city.tz || "Africa/Cairo")}&forecast_days=1`, 9000);
  } catch (e) { return xrReply(env, msg, `⚠️ مش قادر أجيب الطقس دلوقتي. جرّب تاني بعد شوية.`); }
  const c = j && j.current, d = j && j.daily;
  if (!c) return xrReply(env, msg, `⚠️ مفيش بيانات طقس دلوقتي.`);
  const deg = (x) => (Number.isFinite(x) ? Math.round(x) + "°" : "—");
  const lines = [
    `🌤 <b>الطقس في ${esc(city.name)}</b>`,
    LINE,
    `دلوقتي: <b>${deg(c.temperature_2m)}</b> · ${WCODE[c.weather_code] || "—"}`,
    `محسوس ${deg(c.apparent_temperature)} · رطوبة ${Number.isFinite(c.relative_humidity_2m) ? Math.round(c.relative_humidity_2m) + "%" : "—"}`,
    `رياح ${Number.isFinite(c.wind_speed_10m) ? Math.round(c.wind_speed_10m) + " كم/س" : "—"}`,
  ];
  if (d && d.temperature_2m_max && d.temperature_2m_min) lines.push(LINE, `النهاردة: ${deg(d.temperature_2m_max[0])} / ${deg(d.temperature_2m_min[0])}`);
  return xrReply(env, msg, lines.join("\n"), [[{ text: "🕌 المواقيت", callback_data: "m:c:salat" }, { text: "🏙 المدينة", callback_data: "p:sl:c" }]]);
}

async function cmdRemind(env, msg, args) {
  await xInit(env);
  const s = String(args || "").trim();
  if (!s) return xrReply(env, msg, `⏰ مثال: <code>/فكرني 30m اتصل بأمي</code>\n(m دقايق · h ساعات · d أيام)`);
  const parts = s.split(/\s+/);
  const d = parseDelay(parts[0] || "");
  const text = parts.slice(1).join(" ").trim();
  if (!d || !text) return xrReply(env, msg, `⏰ مثال: <code>/فكرني 30m اتصل بأمي</code>\n(m دقايق · h ساعات · d أيام)`);
  if (d < 60000) return xrReply(env, msg, `أقل مدة دقيقة واحدة.`);
  if (d > 30 * 86400000) return xrReply(env, msg, `أقصى مدة 30 يوم.`);
  const cnt = await q1(env, `SELECT COUNT(*) AS n FROM rem WHERE uid = ? AND done = 0`, msg.from.id);
  if (cnt && cnt.n >= 20) return xrReply(env, msg, `عندك 20 تذكير مفتوح. امسح واحد من <code>/تذكيراتي</code>.`);
  await run(env, `INSERT INTO rem (chat_id, uid, name, at, text, done, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`,
    msg.chat.id, msg.from.id, msg.from.first_name || "", Date.now() + d, text.slice(0, 300), Date.now());
  return xrReply(env, msg, `⏰ تمام يا ${esc(msg.from.first_name || "صاحبي")} — هفكّرك بعد <b>${arDur(Math.round(d / 60000))}</b>:\n<i>${esc(text.slice(0, 120))}</i>`, [[{ text: "📋 تذكيراتي", callback_data: "m:c:remind" }]]);
}

async function cmdRemindList(env, msg, args) {
  await xInit(env);
  const rows = await qa(env, `SELECT id, at, text FROM rem WHERE uid = ? AND done = 0 ORDER BY at LIMIT 20`, msg.from.id);
  if (!rows.length) return xrReply(env, msg, `مفيش تذكيرات مفتوحة.\nاكتب: <code>/فكرني 2h راجع الفيزياء</code>`);
  const kb = rows.map((r) => [{ text: `🗑 ${String(r.text).slice(0, 28)} — ${arDur(Math.max(1, Math.round((r.at - Date.now()) / 60000)))}`, callback_data: `p:rem:d:${r.id}` }]);
  return xrReply(env, msg, [`⏰ <b>تذكيراتك</b>`, LINE, ...rows.map((r) => `• ${esc(String(r.text).slice(0, 60))} — بعد ${arDur(Math.max(1, Math.round((r.at - Date.now()) / 60000)))}`)].join("\n"), kb);
}

async function cmdStudy(env, msg, args) {
  await xInit(env);
  const a = String(args || "").trim();
  if (/ايقاف|إيقاف|وقف|الغاء|إلغاء|الغاء|stop|off/i.test(a)) {
    await run(env, `DELETE FROM rem WHERE uid = ? AND text LIKE '🍅%'`, msg.from.id);
    return xrReply(env, msg, `تمام، وقفت جلسة المذاكرة 🍅`);
  }
  const m = a.match(/(\d+)/);
  const focus = m ? Math.min(180, Math.max(5, parseInt(m[1], 10))) : 25;
  const brk = 5;
  const now = Date.now();
  const nm = msg.from.first_name || "";
  await run(env, `DELETE FROM rem WHERE uid = ? AND text LIKE '🍅%'`, msg.from.id);
  await run(env, `INSERT INTO rem (chat_id, uid, name, at, text, done, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`,
    msg.chat.id, msg.from.id, nm, now + focus * 60000, `🍅 خلصت ${focus} دقيقة مذاكرة — خد ${brk} دقايق راحة`, now);
  await run(env, `INSERT INTO rem (chat_id, uid, name, at, text, done, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`,
    msg.chat.id, msg.from.id, nm, now + (focus + brk) * 60000, `🍅 خلصت الراحة — يلا نكمّل ${focus} دقيقة`, now);
  return xrReply(env, msg, `🍅 بدأنا — <b>${focus} دقيقة</b> مذاكرة وبعدها ${brk} دقايق راحة.\nهبعتلك لوحدي أول ما الوقت يخلص.\nللإيقاف: <code>/مذاكرة ايقاف</code>`);
}

async function cbSalat(env, cb, chatId, msgId, tgId, parts) {
  const a = parts[1];
  if (a === "c") { await answerCb(env, cb.id); return edit(env, chatId, msgId, `🏙 اكتب اسم مدينتك:\n<code>/مدينتي الإسكندرية</code>`, [[{ text: "◀ رجوع", callback_data: "m:c:salat" }]]); }
  if (a === "b") {
    try {
      const city = await cityGet(env, chatId);
      const pt = await prayerTimes(env, chatId, false);
      const t = tzNow(city.tz);
      const nx = nextPrayer(pt.times, t.mins);
      const nxName = (SL_KEYS.find((x) => x[0] === nx.p) || [, "الصلاة"])[1];
      if (nx.left <= 16) return answerCb(env, cb.id, "الوقت قريب — الصلاة على طول");
      const at = Date.now() + (nx.left - 15) * 60000;
      await run(env, `INSERT INTO rem (chat_id, uid, name, at, text, done, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`,
        chatId, tgId, cb.from.first_name || "", at, `فاضل 15 دقيقة على صلاة ${nxName}`, Date.now());
      return answerCb(env, cb.id, `تمام — هفكّرك قبل ${nxName} بربع ساعة ⏰`);
    } catch (_) { return answerCb(env, cb.id, "مش قادر دلوقتي، جرّب تاني"); }
  }
  if (a === "r") { await answerCb(env, cb.id, "بحدّث..."); }
  else {
    const row = await kvGet(env, `slon:${chatId}`);
    const on = !(row && row.v === "1");
    await kvSet(env, `slon:${chatId}`, on ? "1" : "0", 0);
    await answerCb(env, cb.id, on ? "التنبيه شغال 🔔" : "التنبيه اتقفل 🔕");
  }
  const city = await cityGet(env, chatId);
  let pt;
  try { pt = await prayerTimes(env, chatId, a === "r"); }
  catch (_) { return edit(env, chatId, msgId, `⚠️ مش قادر أجيب المواقيت دلوقتي.`, [[{ text: "🔄 جرّب تاني", callback_data: "p:sl:r" }]]); }
  const row2 = await kvGet(env, `slon:${chatId}`);
  const on2 = !!(row2 && row2.v === "1");
  const kb = [
    [{ text: on2 ? "🔕 اقفل التنبيه" : "🔔 شغّل تنبيه الصلاة", callback_data: "p:sl:t" }],
    [{ text: "⏰ فكّرني قبل الصلاة", callback_data: "p:sl:b" }],
    [{ text: "🏙 غيّر المدينة", callback_data: "p:sl:c" }, { text: "🔄 تحديث", callback_data: "p:sl:r" }],
  ];
  return edit(env, chatId, msgId, slText(env, pt, city, on2), kb);
}

async function cbRem(env, cb, chatId, msgId, tgId, parts) {
  if (parts[1] === "d" && parts[2]) {
    const id = Number(parts[2]);
    const row = await q1(env, `SELECT id FROM rem WHERE id = ? AND uid = ?`, id, tgId);
    if (!row) return answerCb(env, cb.id, "مش موجود");
    await run(env, `DELETE FROM rem WHERE id = ?`, id);
    await answerCb(env, cb.id, "اتمسح 🗑");
    const rows = await qa(env, `SELECT id, at, text FROM rem WHERE uid = ? AND done = 0 ORDER BY at LIMIT 20`, tgId);
    if (!rows.length) return edit(env, chatId, msgId, `مفيش تذكيرات مفتوحة.`);
    const kb = rows.map((r) => [{ text: `🗑 ${String(r.text).slice(0, 28)} — ${arDur(Math.max(1, Math.round((r.at - Date.now()) / 60000)))}`, callback_data: `p:rem:d:${r.id}` }]);
    return edit(env, chatId, msgId, [`⏰ <b>تذكيراتك</b>`, LINE, ...rows.map((r) => `• ${esc(String(r.text).slice(0, 60))} — بعد ${arDur(Math.max(1, Math.round((r.at - Date.now()) / 60000)))}`)].join("\n"), kb);
  }
  return answerCb(env, cb.id);
}

async function slCron(env) {
  const rows = await qa(env, `SELECT k FROM xkv WHERE k LIKE 'slon:%' AND v = '1' LIMIT 300`);
  for (const r of rows) {
    const chatId = Number(String(r.k).split(":")[1]);
    if (!chatId) continue;
    try {
      const city = await cityGet(env, chatId);
      const t = tzNow(city.tz);
      const pt = await prayerTimes(env, chatId, false);
      for (const p of SL_PRAY) {
        const pm = slMins(pt.times[p]);
        if (pm < 0) continue;
        const diff = t.mins - pm;
        if (diff < 0 || diff > 2) continue;
        const sentKey = `sls:${chatId}:${t.key}:${p}`;
        const done = await kvGet(env, sentKey);
        if (done && done.v) continue;
        await kvSet(env, sentKey, "1", 0);
        const label = (SL_KEYS.find((x) => x[0] === p) || [, p])[1];
        const line = p === "Fajr" ? "الصلاة خير من النوم 🤍" : p === "Maghrib" ? "لا تنسَ صلاة المغرب 🤍" : "لا تنسَ الصلاة في وقتها 🤍";
        await send(env, chatId, `🕌 <b>حان الآن وقت صلاة ${label}</b>\n${LINE}\n📍 ${esc(city.name)} · <code>${pt.times[p]}</code>\n\n<i>${line}</i>`, [[{ text: "📖 الأذكار", callback_data: "m:c:adhkar" }]])
          .catch(async (e) => { if (/kicked|chat not found|forbidden|blocked|deactivated/i.test(String((e && e.message) || ""))) await kvSet(env, `slon:${chatId}`, "0", 0); });
      }
    } catch (_) {}
  }
}

async function remCron(env) {
  const now = Date.now();
  const due = await qa(env, `SELECT id, chat_id, uid, name, text FROM rem WHERE done = 0 AND at <= ? ORDER BY at LIMIT 25`, now);
  for (const r of due) {
    await run(env, `UPDATE rem SET done = 1 WHERE id = ?`, r.id);
    const who = r.name ? `<a href="tg://user?id=${r.uid}">${esc(r.name)}</a>` : "تذكير";
    await send(env, r.chat_id, `⏰ <b>${who}</b>\n${esc(r.text)}`).catch(async (e) => { if (/kicked|chat not found|forbidden|blocked|deactivated/i.test(String((e && e.message) || ""))) await run(env, `DELETE FROM rem WHERE chat_id = ?`, r.chat_id); });
  }
}


/* ---------- كولباك الإضافات ---------- */
async function cbExtras(env, cb, chatId, msgId, tgId, parts) {
  await xInit(env);
  const k = parts[1];
  if (k === "pl") return cbPoll(env, cb, chatId, msgId, tgId, parts);
  if (k === "gv") return cbGiveaway(env, cb, chatId, msgId, tgId, parts);
  if (k === "au") return cbAuction(env, cb, chatId, msgId, tgId, parts);
  if (k === "tr") return cbTour(env, cb, chatId, msgId, tgId, parts);
  if (k === "mk") return cbMarket(env, cb, chatId, msgId, tgId, parts);
  if (["rs", "rsn", "er1", "er2", "ern"].includes(k)) return cbExtras3(env, cb, chatId, msgId, tgId, parts);
  if (k === "ss" || k === "ssn") return cbSeason(env, cb, chatId, msgId, tgId, parts);
  const fakeMsg = { message_id: msgId, from: cb.from, chat: cb.message.chat, date: Math.floor(Date.now() / 1000), text: "" };
  if (k === "wn") { await answerCb(env, cb.id); return wgNew(env, fakeMsg, parts[2]); }
  if (k === "wskip") { await answerCb(env, cb.id); return wgSkip(env, chatId, fakeMsg, parts[2]); }
  if (k === "td") {
    await answerCb(env, cb.id);
    const sub = parts[2] || "t";
    if (sub === "d") return edit(env, chatId, msgId, `🔥 <b>تحدي</b>\n${LINE}\n${esc(xpick(DARES))}`, SR_KB()).catch(() => {});
    const tier = sub === "l" ? "light" : sub === "m" ? "mid" : sub === "b" ? "bold" : srTierOf("");
    const pick = await srPick(env, chatId, tier);
    return edit(env, chatId, msgId, `💬 <b>صراحة</b> · <i>${SR_LABEL[pick.tier]}</i>\n${LINE}\n${esc(pick.q)}`, SR_KB()).catch(() => {});
  }
  if (k === "box") { await answerCb(env, cb.id); return cmdBox(env, fakeMsg); }
  if (k === "qt") { await answerCb(env, cb.id); const r = await q1(env, `SELECT text, who FROM quotes WHERE chat_id = ? ORDER BY random() LIMIT 1`, chatId); return r ? edit(env, chatId, msgId, `💬 <i>${esc(r.text)}</i>\n— <b>${esc(r.who)}</b>`, [[{ text: "💬 اقتباس تاني", callback_data: "p:xp:qt" }]]).catch(() => {}) : undefined; }
  if (k === "dt") {
    const key = `dt:${chatId}:${tgId}:${todayKey()}`;
    if (await kvGet(env, key)) return answerCb(env, cb.id, "خدت نقاط تحدي النهاردة ✅");
    await kvSet(env, key, "1", 1);
    await addPoints(env, chatId, tgId, 15);
    return answerCb(env, cb.id, "برافو! +15 نقطة 🎯");
  }
  return answerCb(env, cb.id);
}

async function streakBump(env, chatId, uid) {
  await xInit(env);
  const key = `streak:${chatId}:${uid}`;
  const r = await kvGet(env, key);
  const today = todayKey();
  const yest = new Date(Date.parse(today + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
  let n = 1;
  if (r && r.v === today) return { n: r.n, bonus: 0 };
  if (r && r.v === yest) n = (r.n || 0) + 1;
  await kvSet(env, key, today, n);
  const bonus = Math.min(n - 1, 10) * 5;
  if (bonus) await addPoints(env, chatId, uid, bonus);
  return { n, bonus };
}

/* ================= دفعة 3: ألعاب لوحة، مزاد، بطولات، إنجازات، سوق ================= */

const nameOfUser = async (env, uid) => {
  const u = await q1(env, `SELECT first_name FROM users WHERE tg_id = ?`, uid);
  if (u && u.first_name) return u.first_name;
  const c = await q1(env, `SELECT name FROM cpeople WHERE tg_id = ? ORDER BY last_at DESC LIMIT 1`, uid).catch(() => null);
  return (c && c.name) || "عضو";
};
const DXB_KB = (d) => [{ text: "🏳️ انسحاب", callback_data: `p:dl:f:${d.id}` }];
const rowsOf = (s, w) => { const o = []; for (let i = 0; i < s.length; i += w) o.push(s.slice(i, i + w)); return o; };

/* ---- أربعة في صف ---- */
function c4Win(b, r, c, ch) {
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    let n = 1;
    for (const s of [1, -1]) {
      let rr = r + dr * s, cc = c + dc * s;
      while (rr >= 0 && rr < 6 && cc >= 0 && cc < 7 && b[rr * 7 + cc] === ch) { n++; rr += dr * s; cc += dc * s; }
    }
    if (n >= 4) return true;
  }
  return false;
}
const c4Board = (b) => rowsOf(b, 7).map((r) => [...r].map((x) => (x === "." ? "⚪" : x === "1" ? "🔴" : "🟡")).join("")).join("\n");

/* ---- شطرنج مبسّط ---- */
const CH_START = "rnbqkbnr" + "pppppppp" + "........".repeat(4) + "PPPPPPPP" + "RNBQKBNR";
const CH_SYM = { P: "♙", N: "♘", B: "♗", R: "♖", Q: "♕", K: "♔", p: "♟", n: "♞", b: "♝", r: "♜", q: "♛", k: "♚" };
const chW = (c) => c >= "A" && c <= "Z";
function chMoves(b, i, white) {
  const p = b[i];
  if (p === "." || chW(p) !== white) return [];
  const r = Math.floor(i / 8), c = i % 8, out = [];
  const own = (x) => x !== "." && chW(x) === white, enemy = (x) => x !== "." && chW(x) !== white;
  const add = (rr, cc) => { if (rr < 0 || rr > 7 || cc < 0 || cc > 7) return false; const t = b[rr * 8 + cc]; if (own(t)) return false; out.push(rr * 8 + cc); return t === "."; };
  const lp = p.toLowerCase();
  if (lp === "p") {
    const dir = white ? -1 : 1, start = white ? 6 : 1;
    if (r + dir >= 0 && r + dir <= 7 && b[(r + dir) * 8 + c] === ".") {
      out.push((r + dir) * 8 + c);
      if (r === start && b[(r + 2 * dir) * 8 + c] === ".") out.push((r + 2 * dir) * 8 + c);
    }
    for (const dc of [-1, 1]) { const rr = r + dir, cc = c + dc; if (rr >= 0 && rr <= 7 && cc >= 0 && cc <= 7 && enemy(b[rr * 8 + cc])) out.push(rr * 8 + cc); }
  } else if (lp === "n") {
    for (const [dr, dc] of [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]]) add(r + dr, c + dc);
  } else if (lp === "k") {
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) add(r + dr, c + dc);
  } else {
    const diag = [[1, 1], [1, -1], [-1, 1], [-1, -1]], orth = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const dirs = lp === "b" ? diag : lp === "r" ? orth : diag.concat(orth);
    for (const [dr, dc] of dirs) { let rr = r + dr, cc = c + dc; while (add(rr, cc)) { rr += dr; cc += dc; } }
  }
  return out;
}
function chInCheck(b, white) {
  const k = b.indexOf(white ? "K" : "k");
  if (k < 0) return false;
  for (let i = 0; i < 64; i++) if (b[i] !== "." && chW(b[i]) !== white && chMoves(b, i, !white).includes(k)) return true;
  return false;
}
function chText(b) {
  return rowsOf(b, 8).map((r) => [...r].map((x) => CH_SYM[x] || "▫️").join("")).join("\n");
}

/* ---- معركة السفن ٥×٥ ---- */
function shipFleet() {
  for (let tries = 0; tries < 200; tries++) {
    const g = Array(25).fill("."); let ok = true;
    for (const [id, len] of [["a", 3], ["b", 2], ["c", 2]]) {
      let placed = false;
      for (let t = 0; t < 60 && !placed; t++) {
        const horiz = Math.random() < 0.5, r = Math.floor(Math.random() * (horiz ? 5 : 5 - len + 1)), c = Math.floor(Math.random() * (horiz ? 5 - len + 1 : 5));
        const cells = Array.from({ length: len }, (_, k) => (horiz ? r * 5 + c + k : (r + k) * 5 + c));
        if (cells.every((i) => g[i] === ".")) { cells.forEach((i) => (g[i] = id)); placed = true; }
      }
      if (!placed) { ok = false; break; }
    }
    if (ok) return g.join("");
  }
  return "aaa..bb...cc...............";
}
const shipHits = (h) => [...h].filter((x) => x === "x").length;

const DX2 = {
  c4: {
    init: (d, now) => ({ b: ".".repeat(42), turn: 1, at: now, last: "" }),
    view(d, h) {
      const st = d.st;
      const kb = [[0, 1, 2, 3, 4, 5, 6].map((c) => ({ text: ["١", "٢", "٣", "٤", "٥", "٦", "٧"][c], callback_data: `p:dl:m:${d.id}:${c}` })), DXB_KB(d)];
      return { text: `${h}\n🔴 ${esc(d.p1n)}   🟡 ${esc(d.p2n)}\n${c4Board(st.b)}\n١ ٢ ٣ ٤ ٥ ٦ ٧\nالدور على <b>${duelMention(d, st.turn)}</b> ${st.turn === 1 ? "🔴" : "🟡"}`, kb };
    },
    move(d, slot, arg) {
      const st = d.st, col = Number(arg);
      if (!Number.isInteger(col) || col < 0 || col > 6) return { err: "" };
      if (slot !== st.turn) return { err: "استنى دورك" };
      let r = -1;
      for (let i = 5; i >= 0; i--) if (st.b[i * 7 + col] === ".") { r = i; break; }
      if (r < 0) return { err: "العمود ممتلئ" };
      const ch = String(slot), a = st.b.split(""); a[r * 7 + col] = ch; st.b = a.join("");
      if (c4Win(st.b, r, col, ch)) return { done: { slot } };
      if (!st.b.includes(".")) return { done: { slot: 0 } };
      st.turn = slot === 1 ? 2 : 1; return { done: null };
    },
    final: (d) => c4Board(d.st.b),
  },
  chess: {
    init: (d, now) => ({ b: CH_START, turn: 1, sel: -1, at: now, last: "" }),
    view(d, h) {
      const st = d.st, white = st.turn === 1;
      const targets = st.sel >= 0 ? chMoves(st.b, st.sel, white) : [];
      const kb = [];
      for (let r = 0; r < 8; r++) {
        const row = [];
        for (let c = 0; c < 8; c++) {
          const i = r * 8 + c, p = st.b[i];
          let t = p === "." ? ((r + c) % 2 ? "·" : "∙") : CH_SYM[p];
          if (i === st.sel) t = "[" + CH_SYM[p] + "]";
          else if (targets.includes(i)) t = p === "." ? "🟢" : "🔴";
          row.push({ text: t, callback_data: `p:dl:m:${d.id}:${i}` });
        }
        kb.push(row);
      }
      kb.push(DXB_KB(d));
      const chk = chInCheck(st.b, white) ? "\n⚠️ كش على الملك!" : "";
      return { text: `${h}\n⚪ ${esc(d.p1n)} (أبيض)   ⚫ ${esc(d.p2n)} (أسود)\nالدور على <b>${duelMention(d, st.turn)}</b>${chk}\n<i>دوس على قطعتك وبعدين على الخانة. اللي ياكل الملك يكسب. (من غير تبييت وأخذ بالمرور)</i>${st.last ? "\n" + st.last : ""}`, kb };
    },
    move(d, slot, arg) {
      const st = d.st, i = Number(arg);
      if (!Number.isInteger(i) || i < 0 || i > 63) return { err: "" };
      if (slot !== st.turn) return { err: "استنى دورك" };
      const white = slot === 1, p = st.b[i];
      const mine = p !== "." && chW(p) === white;
      if (st.sel >= 0) {
        if (i === st.sel) { st.sel = -1; return { done: null, pop: "اتلغى الاختيار" }; }
        if (chMoves(st.b, st.sel, white).includes(i)) {
          const a = st.b.split(""), mv = a[st.sel], cap = a[i];
          a[i] = mv; a[st.sel] = ".";
          if (mv === "P" && i < 8) a[i] = "Q"; if (mv === "p" && i > 55) a[i] = "q";
          st.b = a.join(""); st.sel = -1;
          st.last = `آخر حركة: ${CH_SYM[mv]}${cap !== "." ? " أكلت " + CH_SYM[cap] : ""}`;
          if (cap === "k" || cap === "K") return { done: { slot } };
          st.turn = slot === 1 ? 2 : 1; return { done: null };
        }
        if (mine && chMoves(st.b, i, white).length) { st.sel = i; return { done: null }; }
        return { err: "حركة مش مسموحة" };
      }
      if (!mine) return { err: "اختار قطعة بتاعتك الأول" };
      if (!chMoves(st.b, i, white).length) return { err: "القطعة دي مش بتتحرك" };
      st.sel = i; return { done: null };
    },
    final: (d) => chText(d.st.b),
  },
  ship: {
    init: (d, now) => ({ f1: shipFleet(), f2: shipFleet(), h1: ".".repeat(25), h2: ".".repeat(25), turn: 1, at: now, last: "" }),
    view(d, h) {
      const st = d.st, hs = st.turn === 1 ? st.h1 : st.h2;
      const kb = rowsOf(hs, 5).map((r, ri) => r.split("").map((x, ci) => ({ text: x === "." ? "🌊" : x === "o" ? "⚪" : "💥", callback_data: `p:dl:m:${d.id}:${ri * 5 + ci}` })));
      kb.push(DXB_KB(d));
      return { text: `${h}\n🚢 كل واحد عنده ٣ سفن مخبية (٣+٢+٢ خانات) في شبكة ٥×٥.\nإصابات ${esc(d.p1n)}: <b>${shipHits(st.h1)}</b>/7 · إصابات ${esc(d.p2n)}: <b>${shipHits(st.h2)}</b>/7\nالدور على <b>${duelMention(d, st.turn)}</b> (بيضرب شبكة الخصم)\n<i>الإصابة بتديك دور تاني.</i>${st.last ? "\n" + st.last : ""}`, kb };
    },
    move(d, slot, arg) {
      const st = d.st, i = Number(arg);
      if (!Number.isInteger(i) || i < 0 || i > 24) return { err: "" };
      if (slot !== st.turn) return { err: "استنى دورك" };
      const hk = slot === 1 ? "h1" : "h2", fleet = slot === 1 ? st.f2 : st.f1;
      if (st[hk][i] !== ".") return { err: "ضربت المكان ده قبل كده" };
      const a = st[hk].split("");
      if (fleet[i] !== ".") {
        a[i] = "x"; st[hk] = a.join("");
        const id = fleet[i], sunk = [...fleet].every((c, k) => c !== id || a[k] === "x");
        st.last = sunk ? `🔥 ${duelName(d, slot)} غرّق سفينة!` : `💥 ${duelName(d, slot)} صاب سفينة`;
        if (shipHits(st[hk]) >= 7) return { done: { slot } };
        return { done: null, pop: sunk ? "غرقت سفينة 🔥" : "إصابة 💥" };
      }
      a[i] = "o"; st[hk] = a.join("");
      st.last = `💦 ${duelName(d, slot)} ماصابش`; st.turn = slot === 1 ? 2 : 1;
      return { done: null, pop: "ماصبتش" };
    },
    final(d) {
      const st = d.st, show = (f, h) => rowsOf(f, 5).map((r, ri) => r.split("").map((c, ci) => (h[ri * 5 + ci] === "x" ? "💥" : c !== "." ? "🚢" : h[ri * 5 + ci] === "o" ? "⚪" : "🌊")).join("")).join("\n");
      return `${esc(d.p2n)}:\n${show(st.f2, st.h1)}\n${esc(d.p1n)}:\n${show(st.f1, st.h2)}`;
    },
  },
};

/* ---- خمّن الكلمة (الجروب كله) ---- */
const HANG_WORDS = WG_WORDS.concat(["قاهرة", "اسكندرية", "مصنع", "مهندس", "طبيب", "معلم", "كتاب", "قلم", "ساعة", "شباك", "سلم", "صاروخ", "دراجة", "مطعم", "شاطئ", "بحيرة", "حصان", "جمل", "أسد", "دولفين"]);
const HANG_FACES = ["😀", "🙂", "😐", "😟", "😨", "😱", "💀"];
function hangText(word, st, pts) {
  const shown = [...word].map((c) => (st.g.includes(normAr(c)) ? c : "＿")).join(" ");
  const wrong = st.g.filter((l) => ![...word].some((c) => normAr(c) === l));
  return [`🔤 <b>خمّن الكلمة</b> ${HANG_FACES[Math.min(st.w, 6)]}`, LINE, `<b>${esc(shown)}</b>`, `الحروف الغلط: ${wrong.length ? esc(wrong.join(" ")) : "—"}  ·  الفرص: <b>${6 - st.w}</b>`, `<i>الإجابة الصح = +${pts || 15} نقاط · اكتب حرف واحد في رسالة، أو الكلمة كلها لو عرفتها.</i>`].join("\n");
}
async function hangStart(env, msg) {
  await xInit(env);
  const chatId = msg.chat.id, old = await q1(env, `SELECT * FROM wg WHERE chat_id = ?`, chatId);
  if (old && Date.now() < old.expires) return xrReply(env, msg, `في سؤال شغال دلوقتي 👆 جاوب عليه، أو اكتب <code>تخطي</code>.`);
  const word = xpick(HANG_WORDS), st = { g: [], w: 0 };
  const hpts = Math.min(60, Math.max(20, 20 + ([...word].length - 4) * 8));
  const r = await send(env, chatId, hangText(word, st, hpts), [[{ text: "⏭ تخطي", callback_data: "p:xp:wskip" }]]).catch(() => null);
  await run(env, `INSERT INTO wg (chat_id, kind, ans, shown, msg_id, pts, expires, started) VALUES (?, 'hang', ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET kind = 'hang', ans = excluded.ans, shown = excluded.shown, msg_id = excluded.msg_id, pts = excluded.pts, expires = excluded.expires, started = excluded.started`,
    chatId, JSON.stringify([word]), JSON.stringify(st), r && r.message_id || null, hpts, Date.now() + 300000, Date.now());
}
async function hangGuess(env, msg, g, t) {
  const word = JSON.parse(g.ans)[0], st = JSON.parse(g.shown), L = normAr(t);
  if (st.g.includes(L)) return true;
  st.g.push(L);
  const hit = [...word].some((c) => normAr(c) === L);
  if (!hit) st.w++;
  const complete = [...word].every((c) => st.g.includes(normAr(c)));
  if (complete || st.w >= 6) {
    const r = await run(env, `DELETE FROM wg WHERE chat_id = ? AND started = ?`, msg.chat.id, g.started);
    if (!(r && r.meta && r.meta.changes > 0)) return true;
    if (complete) {
      await addPoints(env, msg.chat.id, msg.from.id, g.pts).catch(() => {});
      const pl = await pointsLine(env, msg.chat.id, msg.from.id, g.pts);
      if (g.msg_id) await edit(env, msg.chat.id, g.msg_id, hangText(word, st, g.pts), []).catch(() => {});
      await send(env, msg.chat.id, `🏆 <b>${esc(msg.from.first_name || "صاحبي")}</b> كمّل الكلمة: <b>${esc(word)}</b>\n${pl}`, [[{ text: "🔁 كلمة تانية", callback_data: "p:xp:wn:hang" }]]).catch(() => {});
      await achCheck(env, msg.chat.id, msg.from.id).catch(() => {});
    } else {
      if (g.msg_id) await edit(env, msg.chat.id, g.msg_id, hangText(word, st, g.pts), []).catch(() => {});
      await send(env, msg.chat.id, `💀 الفرص خلصت. الكلمة كانت: <b>${esc(word)}</b>`, [[{ text: "🔁 كلمة تانية", callback_data: "p:xp:wn:hang" }]]).catch(() => {});
    }
    return true;
  }
  await run(env, `UPDATE wg SET shown = ?, expires = ? WHERE chat_id = ?`, JSON.stringify(st), Date.now() + 300000, msg.chat.id);
  if (g.msg_id) await edit(env, msg.chat.id, g.msg_id, hangText(word, st, g.pts), [[{ text: "⏭ تخطي", callback_data: "p:xp:wskip" }]]).catch(() => {});
  return true;
}
const cmdHang = (env, msg) => xrGroupOnly(env, msg) || hangStart(env, msg);

/* ---- المزاد ---- */
const aucView = (a) => {
  const left = Math.max(0, Math.ceil((a.ends - Date.now()) / 60000));
  return [`🔨 <b>مزاد</b>`, LINE, `الجايزة: <b>${esc(a.prize)}</b>`, a.top_id ? `أعلى مزايد: <b>${esc(a.top_name)}</b> بـ <b>${a.bid}</b> نقطة` : `لسه محدش زايد (البداية 10 نقاط)`, `⏳ فاضل حوالي <b>${left}</b> دقيقة`, `<i>النقاط بتتحجز لحد ما حد يزايد عليك، وبترجعلك لو اتغلبت.</i>`].join("\n");
};
const aucKb = (a) => [[10, 50, 100, 500].map((n) => ({ text: `+${n}`, callback_data: `p:xp:au:${a.id}:${n}` })), [{ text: "⏹ إنهاء (للأدمن)", callback_data: `p:xp:au:${a.id}:end` }]];
async function cmdAuction(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `المزاد للأدمنز بس.`);
  const m = A2E(String(args || "")).trim().match(/^(\d+)\s+([\s\S]+)$/);
  if (!m || +m[1] < 1 || +m[1] > 1440) return xrReply(env, msg, `مثال: <code>/مزاد 30 جايزة 200 نقطة</code> (الرقم الأول مدة المزاد بالدقايق، من 1 لـ 1440). لو كتبت "N نقطة" الفايز بياخدها.`);
  const prize = m[2].trim().slice(0, 150), pts = /نقط|نقاط/.test(prize) ? xrNum(prize) : 0, id = xrId(), ends = Date.now() + +m[1] * 60000;
  const a = { id, prize, top_id: 0, top_name: "", bid: 0, ends };
  const r = await send(env, msg.chat.id, aucView(a), aucKb(a)).catch(() => null);
  await run(env, `INSERT INTO auctions (id, chat_id, msg_id, creator, prize, pts, top_id, top_name, bid, ends, closed) VALUES (?, ?, ?, ?, ?, ?, 0, '', 0, ?, 0)`, id, msg.chat.id, r && r.message_id || null, msg.from.id, prize, pts, ends);
}
async function aucClose(env, a) {
  const r = await run(env, `UPDATE auctions SET closed = 1 WHERE id = ? AND closed = 0`, a.id);
  if (!(r && r.meta && r.meta.changes > 0)) return;
  let text;
  if (a.top_id) {
    if (a.pts) await addPoints(env, a.chat_id, a.top_id, a.pts);
    text = `🔨 <b>المزاد خلص</b>\n${LINE}\nالجايزة: <b>${esc(a.prize)}</b>\n🏆 الفايز: <a href="tg://user?id=${a.top_id}">${esc(a.top_name)}</a> بـ <b>${a.bid}</b> نقطة${a.pts ? `\n💰 اتضاف ${a.pts} نقطة لرصيده` : "\n<i>الأدمن هيسلّم الجايزة.</i>"}`;
    await xrLog(env, a.chat_id, "auction", a.creator, a.top_id, a.bid, a.prize);
  } else text = `🔨 <b>المزاد خلص</b> من غير مزايدات.\nالجايزة: ${esc(a.prize)}`;
  if (a.msg_id) await edit(env, a.chat_id, a.msg_id, text, []).catch(() => {});
  await send(env, a.chat_id, text).catch(() => {});
}
async function cbAuction(env, cb, chatId, msgId, tgId, parts) {
  const a = await q1(env, `SELECT * FROM auctions WHERE id = ?`, parts[2]);
  if (!a || a.closed) return answerCb(env, cb.id, "المزاد ده خلص");
  if (parts[3] === "end") {
    if (tgId !== a.creator && !(await isStaff(env, chatId, tgId))) return answerCb(env, cb.id, "للأدمن بس");
    await answerCb(env, cb.id, "اتنهى"); return aucClose(env, a);
  }
  if (Date.now() >= a.ends) { await answerCb(env, cb.id, "الوقت خلص"); return aucClose(env, a); }
  const inc = Number(parts[3]); if (![10, 50, 100, 500].includes(inc)) return answerCb(env, cb.id);
  if (a.top_id === tgId) return answerCb(env, cb.id, "انت أعلى مزايد خلاص 👍");
  const nb = Math.max(a.bid, 0) + inc, name = cb.from.first_name || "عضو";
  if (!(await debit(env, chatId, tgId, nb, false))) return answerCb(env, cb.id, "رصيدك مش كفاية للمزايدة دي");
  const r = await run(env, `UPDATE auctions SET top_id = ?, top_name = ?, bid = ? WHERE id = ? AND closed = 0 AND bid = ?`, tgId, name, nb, a.id, a.bid);
  if (!(r && r.meta && r.meta.changes > 0)) { await addPoints(env, chatId, tgId, nb); return answerCb(env, cb.id, "حد سبقك، جرب تاني"); }
  if (a.top_id) await addPoints(env, chatId, a.top_id, a.bid);
  await answerCb(env, cb.id, `زايدت بـ ${nb} ✅`);
  const na = Object.assign({}, a, { top_id: tgId, top_name: name, bid: nb });
  return edit(env, chatId, msgId, aucView(na), aucKb(na)).catch(() => {});
}

/* ---- بطولات ---- */
const trNames = (t) => t.players.map((p, i) => `${i + 1}. ${esc(p.n)}`).join("\n") || "—";
const trLoad = async (env, id) => { const r = await q1(env, `SELECT * FROM tours WHERE id = ?`, id); return r ? Object.assign({}, r, { players: JSON.parse(r.players), matches: JSON.parse(r.matches) }) : null; };
async function trSave(env, t) { const r = await run(env, `UPDATE tours SET players = ?, matches = ?, round = ?, status = ?, ver = ver + 1 WHERE id = ? AND ver = ?`, JSON.stringify(t.players), JSON.stringify(t.matches), t.round, t.status, t.id, t.ver); return !!(r && r.meta && r.meta.changes > 0); }
const trRegText = (t) => `🏆 <b>بطولة ${DUEL_KINDS[t.kind].label}</b> ${DUEL_KINDS[t.kind].icon}\n${LINE}\nالتسجيل مفتوح · لحد <b>${t.size}</b> لاعبين\n${trNames(t)}\n<i>الأول بياخد ${t.size * 25} نقطة والتاني ${t.size * 10}.</i>`;
const trRegKb = (t) => [[{ text: "🙋 سجّلني", callback_data: `p:xp:tr:${t.id}:j` }], [{ text: "▶️ ابدأ (للأدمن)", callback_data: `p:xp:tr:${t.id}:s` }, { text: "❌ إلغاء", callback_data: `p:xp:tr:${t.id}:c` }]];
async function cmdTour(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `البطولة للأدمنز بس.`);
  const running = await q1(env, `SELECT id, status FROM tours WHERE chat_id = ? AND status IN ('reg','play')`, msg.chat.id);
  if (running) return send(env, msg.chat.id, `🏆 في بطولة ${running.status === "reg" ? "بتسجل" : "شغالة"} دلوقتي.\n${LINE}\n${running.status === "reg" ? "استنوا لما تبدأ، أو الأدمن يلغيها ويبدأ واحدة جديدة." : "استنوا لما تخلص، أو الأدمن يلغيها."}`,
    [[{ text: "❌ إلغاء البطولة الشغالة", callback_data: `p:xp:tr:${running.id}:c` }]], { reply_to_message_id: msg.message_id }).catch(() => {});
  const kind = duelKindOf(args) || "xo", size = /8|٨/.test(String(args)) ? 8 : 4, id = xrId();
  const t = { id, kind, size, players: [] };
  const r = await send(env, msg.chat.id, trRegText(t), trRegKb(t)).catch(() => null);
  await run(env, `INSERT INTO tours (id, chat_id, msg_id, kind, size, players, matches, round, status, creator, ver, created_at) VALUES (?, ?, ?, ?, ?, '[]', '[]', 0, 'reg', ?, 0, ?)`, id, msg.chat.id, r && r.message_id || null, kind, size, msg.from.id, Date.now());
}
const TR_KINDS = ["xo", "rps", "dice", "trv", "c4", "ship", "chess"];
// بطولة من الأزرار: اختار اللعبة، وبعدها عدد اللاعبين
async function cbTourPick(env, cb, chatId, msgId, tgId, parts) {
  const act = parts[1];
  if (act === "x") { await answerCb(env, cb.id); return edit(env, chatId, msgId, "اتلغى 👌", []).catch(() => {}); }
  if (!(await isStaff(env, chatId, tgId))) return answerCb(env, cb.id, "البطولة للأدمنز بس");
  if (act === "m") {
    const kb = [];
    for (let i = 0; i < TR_KINDS.length; i += 2)
      kb.push(TR_KINDS.slice(i, i + 2).map((k) => ({ text: `${DUEL_KINDS[k].icon} ${DUEL_KINDS[k].label}`, callback_data: `p:tr:g:${k}` })));
    kb.push([{ text: "❌ إلغاء", callback_data: "p:tr:x" }]);
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, `🏆 <b>بطولة</b>\n${LINE}\nاختار لعبة البطولة:`, kb).catch(() => {});
  }
  if (act === "g") {
    const kind = parts[2];
    if (!DUEL_KINDS[kind]) return answerCb(env, cb.id);
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, `🏆 <b>بطولة ${DUEL_KINDS[kind].label}</b> ${DUEL_KINDS[kind].icon}\n${LINE}\nكام لاعب؟`,
      [[{ text: "👥 ٤ لاعبين", callback_data: `p:tr:n:${kind}:4` }, { text: "👥 ٨ لاعبين", callback_data: `p:tr:n:${kind}:8` }],
       [{ text: "❌ إلغاء", callback_data: "p:tr:x" }]]).catch(() => {});
  }
  if (act === "n") {
    const kind = parts[2], size = Number(parts[3]) === 8 ? 8 : 4;
    if (!DUEL_KINDS[kind]) return answerCb(env, cb.id);
    await answerCb(env, cb.id, "تمام 🏆");
    await edit(env, chatId, msgId, `🏆 <b>بطولة ${DUEL_KINDS[kind].label}</b> — اتفتحت فوق، سجّل نفسك 👆`, []).catch(() => {});
    const msg = { message_id: msgId, from: cb.from, chat: cb.message.chat, date: Math.floor(Date.now() / 1000), text: `/بطولة ${kind} ${size}` };
    return cmdTour(env, msg, `${kind} ${size}`);
  }
  return answerCb(env, cb.id);
}
function trBracket(t) {
  const nm = (id) => { const p = t.players.find((x) => x.id === id); return p ? esc(p.n) : "—"; };
  return t.matches.map((m) => `${m.w ? "✅" : "⚔️"} ${nm(m.a)} ${m.b ? "ضد " + nm(m.b) : "(بدون خصم)"}${m.w ? " ← <b>" + nm(m.w) + "</b>" : ""}`).join("\n");
}
async function trIssue(env, t, m) {
  const a = t.players.find((p) => p.id === m.a), b = t.players.find((p) => p.id === m.b);
  m.r = (m.r || 0) + 1;
  m.d = await duelCreate(env, t.chat_id, null, { id: a.id, first_name: a.n }, { id: b.id, name: b.n }, t.kind, null, t.id);
}
async function trStartRound(env, t, ids) {
  t.round++;
  const arr = ids.slice(); const matches = [];
  for (let i = 0; i < arr.length; i += 2) matches.push(arr[i + 1] ? { a: arr[i], b: arr[i + 1], w: 0 } : { a: arr[i], b: 0, w: arr[i] });
  t.matches = matches;
  await send(env, t.chat_id, `🏆 <b>بطولة ${DUEL_KINDS[t.kind].label} · الجولة ${t.round}</b>\n${LINE}\n${trBracket(t)}\n<i>كل لاعب يقبل تحديه في الرسالة اللي جاية.</i>`).catch(() => {});
  for (const m of t.matches) if (!m.w) await trIssue(env, t, m);
}
async function trFinishIf(env, t) {
  if (t.matches.some((m) => !m.w)) return false;
  const ws = t.matches.map((m) => m.w);
  if (ws.length === 1 && t.players.length < 2) {
    t.status = "cancel";
    await send(env, t.chat_id, `❌ <b>البطولة اتلغت</b>\n${LINE}\nمبقاش فيها لاعبين كفاية.`).catch(() => {});
    return true;
  }
  if (ws.length === 1) {
    const m = t.matches[0], champ = m.w, runner = m.a === champ ? m.b : m.a;
    t.status = "done";
    await addPoints(env, t.chat_id, champ, t.size * 25);
    if (runner) await addPoints(env, t.chat_id, runner, t.size * 10);
    const nm = (id) => { const p = t.players.find((x) => x.id === id); return p ? esc(p.n) : "—"; };
    await send(env, t.chat_id, `🏆 <b>بطولة ${DUEL_KINDS[t.kind].label} خلصت</b>\n${LINE}\n🥇 البطل: <a href="tg://user?id=${champ}">${nm(champ)}</a> +${t.size * 25} نقطة${runner ? `\n🥈 الوصيف: ${nm(runner)} +${t.size * 10} نقطة` : ""}`,
      [[{ text: "🏆 بطولة تانية", callback_data: "p:tr:m" }]]).catch(() => {});
    await achCheck(env, t.chat_id, champ, null, "champ").catch(() => {});
    return true;
  }
  await trStartRound(env, t, ws); return true;
}
async function trUpdate(env, tid, fn) {
  for (let i = 0; i < 4; i++) {
    const t = await trLoad(env, tid); if (!t || t.status !== "play") return;
    const before = JSON.stringify(t.matches);
    await fn(t);
    if (await trSave(env, t)) return;
  }
}
async function tourOnDuel(env, d, slot, tid) {
  await trUpdate(env, tid, async (t) => {
    const m = t.matches.find((x) => x.d === d.id); if (!m || m.w) return;
    if (slot === 0) { await trIssue(env, t, m); await send(env, t.chat_id, `🤝 تعادل بين ${esc(d.p1n)} و${esc(d.p2n)}، هنعيد الماتش.`).catch(() => {}); return; }
    m.w = slot === 1 ? d.p1 : d.p2;
    await trFinishIf(env, t);
  });
}
async function cbTour(env, cb, chatId, msgId, tgId, parts) {
  const t = await trLoad(env, parts[2]);
  if (!t || t.status === "done" || t.status === "cancel") return answerCb(env, cb.id, "البطولة دي خلصت");
  const act = parts[3];
  if (act === "c") {
    if (tgId !== t.creator && !(await isStaff(env, chatId, tgId))) return answerCb(env, cb.id, "للأدمن بس");
    t.status = "cancel"; await trSave(env, t);
    await answerCb(env, cb.id, "اتلغت ❌");
    return edit(env, chatId, msgId, `❌ البطولة اتلغت. اكتب <code>/بطولة</code> لو عايزين واحدة جديدة.`, []).catch(() => {});
  }
  if (t.status !== "reg") return answerCb(env, cb.id, "البطولة بدأت");
  if (act === "j") {
    if (t.players.some((p) => p.id === tgId)) return answerCb(env, cb.id, "انت مسجل خلاص 👍");
    if (t.players.length >= t.size) return answerCb(env, cb.id, "العدد اكتمل");
    t.players.push({ id: tgId, n: cb.from.first_name || "لاعب" });
    if (!(await trSave(env, t))) return answerCb(env, cb.id, "جرب تاني");
    t.ver += 1;
    await answerCb(env, cb.id, "اتسجلت 🏆");
    if (t.players.length < t.size) return edit(env, chatId, msgId, trRegText(t), trRegKb(t)).catch(() => {});
  } else {
    if (tgId !== t.creator && !(await isStaff(env, chatId, tgId))) return answerCb(env, cb.id, "للأدمن بس");
    if (act === "c") { t.status = "cancel"; await trSave(env, t); await answerCb(env, cb.id); return edit(env, chatId, msgId, `❌ البطولة اتلغت.`, []).catch(() => {}); }
    if (t.players.length < 2) return answerCb(env, cb.id, "لازم لاعبين على الأقل");
    await answerCb(env, cb.id, "يلا");
  }
  t.status = "play";
  if (!(await trSave(env, t))) return;
  t.ver += 1;
  await edit(env, chatId, msgId, `🏆 <b>بطولة ${DUEL_KINDS[t.kind].label}</b> بدأت!\n${trNames(t)}`, []).catch(() => {});
  const ids = t.players.map((p) => p.id).sort(() => Math.random() - 0.5);
  await trUpdate(env, t.id, async (x) => { await trStartRound(env, x, ids); await trFinishIf(env, x); });
}
async function tourCron(env) {
  const ts = await qa(env, `SELECT id FROM tours WHERE status = 'play'`);
  for (const r of ts) {
    await trUpdate(env, r.id, async (t) => {
      for (const m of t.matches) {
        if (m.w || !m.d) continue;
        const d = await q1(env, `SELECT status, winner, updated_at FROM duels WHERE id = ?`, m.d);
        if (!d) continue;
        if (d.status === "done") { if (d.winner) m.w = d.winner; else await trIssue(env, t, m); }
        else if (d.status === "declined" || d.status === "expired" || (d.status === "pending" && Date.now() - d.updated_at > 600000)) {
          if (m.r >= 2) { m.w = m.a; await send(env, t.chat_id, `⏭ الماتش اتحسم بالانسحاب (محدش كمّل). عدى ${esc((t.players.find((p) => p.id === m.a) || {}).n || "")}.`).catch(() => {}); }
          else { await run(env, `UPDATE duels SET status = 'expired' WHERE id = ?`, m.d); await trIssue(env, t, m); }
        }
      }
      await trFinishIf(env, t);
    });
  }
}

/* ---- إنجازات ---- */
const ACH = [
  ["d1", "🥊 أول انتصار", "فزت في أول تحدي", (s) => s.dw >= 1],
  ["d5", "⚔️ مقاتل", "٥ انتصارات في التحديات", (s) => s.dw >= 5],
  ["d25", "🛡 محارب", "٢٥ انتصار في التحديات", (s) => s.dw >= 25],
  ["g20", "🎮 لاعب مواظب", "٢٠ لعبة فزت فيها", (s) => s.gw >= 20],
  ["w10", "🔤 سريع البديهة", "١٠ إجابات في ألعاب الكلمات", (s) => s.ww >= 10],
  ["s3", "🔥 ٣ أيام ورا بعض", "سلسلة ٣ أيام", (s) => s.streak >= 3],
  ["s7", "🔥 أسبوع كامل", "سلسلة ٧ أيام", (s) => s.streak >= 7],
  ["s30", "🌟 ٣٠ يوم متواصلين", "سلسلة ٣٠ يوم", (s) => s.streak >= 30],
  ["p500", "💰 جامع نقاط", "٥٠٠ نقطة", (s) => s.pts >= 500],
  ["p2000", "💎 غني", "٢٠٠٠ نقطة", (s) => s.pts >= 2000],
  ["m100", "💬 كلامجي", "١٠٠ رسالة", (s) => s.msgs >= 100],
  ["m1000", "🗣 صوت الجروب", "١٠٠٠ رسالة", (s) => s.msgs >= 1000],
  ["gift", "🎁 كريم", "بعت هدية لعضو", (s) => s.gifts >= 1],
  ["title", "👑 صاحب لقب", "اشتريت لقب", (s) => s.title],
  ["bday", "🎂 عيد ميلاد مسجل", "سجلت عيد ميلادك", (s) => s.bday],
  ["sold", "🛒 تاجر", "بعت حاجة في السوق", (s) => s.sold >= 1],
  ["champ", "🏆 بطل", "كسبت بطولة", (s) => s.champ],
];
async function achStats(env, chatId, uid) {
  const sum = async (where) => ((await q1(env, `SELECT COALESCE(SUM(wins),0) AS n FROM wins WHERE chat_id = ? AND tg_id = ? ${where}`, chatId, uid)) || {}).n || 0;
  const pts = await q1(env, `SELECT points FROM points WHERE chat_id = ? AND tg_id = ?`, chatId, uid);
  const sk = await kvGet(env, `streak:${chatId}:${uid}`);
  const um = await q1(env, `SELECT msg_count FROM users WHERE tg_id = ?`, uid);
  return {
    dw: await sum(`AND kind = 'duel'`), gw: await sum(``), ww: await sum(`AND kind = 'word'`), streak: (sk && sk.n) || 0,
    pts: (pts && pts.points) || 0, msgs: (um && um.msg_count) || 0,
    gifts: ((await q1(env, `SELECT COUNT(*) AS n FROM econ_log WHERE chat_id = ? AND a = ? AND kind = 'gift'`, chatId, uid)) || {}).n || 0,
    title: !!(await q1(env, `SELECT 1 AS x FROM titles WHERE chat_id = ? AND tg_id = ?`, chatId, uid)),
    bday: !!(await q1(env, `SELECT 1 AS x FROM bday WHERE chat_id = ? AND tg_id = ?`, chatId, uid)),
    sold: ((await q1(env, `SELECT COUNT(*) AS n FROM market WHERE chat_id = ? AND seller = ? AND status = 'sold'`, chatId, uid)) || {}).n || 0,
    champ: !!(await q1(env, `SELECT 1 AS x FROM ach WHERE chat_id = ? AND tg_id = ? AND key = 'champ'`, chatId, uid)),
  };
}
async function achCheck(env, chatId, uid, name, force) {
  if (!chatId || !uid || chatId === 0) return [];
  await xInit(env);
  const have = new Set((await qa(env, `SELECT key FROM ach WHERE chat_id = ? AND tg_id = ?`, chatId, uid)).map((r) => r.key));
  const s = await achStats(env, chatId, uid), fresh = [];
  { const lv = levelOf(s.pts), lk = `lvl:${chatId}:${uid}`, prev = await kvGet(env, lk);
    if (!prev || prev.v !== lv) { await kvSet(env, lk, lv, 0);
      if (prev && s.pts > 0) await send(env, chatId, `🚀 <a href="tg://user?id=${uid}">${esc(name || (await nameOfUser(env, uid)))}</a> اترقّى لمستوى <b>${lv}</b>! مبروك 🎉`).catch(() => {}); } }
  for (const [k, t, , f] of ACH) {
    if (have.has(k)) continue;
    if (k === "champ" ? force === "champ" : f(s)) {
      const r = await run(env, `INSERT OR IGNORE INTO ach (chat_id, tg_id, key, ts) VALUES (?, ?, ?, ?)`, chatId, uid, k, Date.now());
      if (r && r.meta && r.meta.changes > 0) { fresh.push(t); await addPoints(env, chatId, uid, 25); }
    }
  }
  if (fresh.length) await send(env, chatId, `🎖 <a href="tg://user?id=${uid}">${esc(name || (await nameOfUser(env, uid)))}</a> فتح ${fresh.length > 1 ? "إنجازات" : "إنجاز"}:\n${fresh.join("\n")}\n💰 +${fresh.length * 25} نقطة`).catch(() => {});
  return fresh;
}
async function cmdAchievements(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  await achCheck(env, msg.chat.id, msg.from.id, msg.from.first_name);
  const have = new Set((await qa(env, `SELECT key FROM ach WHERE chat_id = ? AND tg_id = ?`, msg.chat.id, msg.from.id)).map((r) => r.key));
  return xrReply(env, msg, [`🎖 <b>إنجازاتك</b> (${have.size}/${ACH.length})`, LINE, ...ACH.map(([k, t, desc]) => (have.has(k) ? `✅ ${t}` : `🔒 ${esc(desc)}`)), LINE, `<i>كل إنجاز +25 نقطة.</i>`].join("\n"));
}

/* ---- سوق بين الأعضاء ---- */
const MK_TAX = 0.05;
async function cmdSell(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const m = A2E(String(args || "")).trim().match(/^(\d+)\s+([\s\S]+)$/);
  if (!m || +m[1] < 10 || +m[1] > 100000) return xrReply(env, msg, `مثال: <code>/بيع 100 ملخص مادة الفيزياء</code> (السعر بالنقاط، أقل سعر 10). المشتري بيدفع نقاط وانت بتسلّمه الحاجة بنفسك.`);
  const cnt = await q1(env, `SELECT COUNT(*) AS n FROM market WHERE chat_id = ? AND seller = ? AND status = 'open'`, msg.chat.id, msg.from.id);
  if (cnt && cnt.n >= 3) return xrReply(env, msg, `عندك 3 عروض مفتوحة. الغي واحد الأول بـ /الغاء بيع.`);
  const id = xrId(), text = m[2].trim().slice(0, 200), price = +m[1];
  const r = await send(env, msg.chat.id, `🛒 <b>عرض للبيع</b>\n${LINE}\n${esc(text)}\nالسعر: <b>${price}</b> نقطة\nالبايع: <b>${esc(msg.from.first_name)}</b>`, [[{ text: `🛍 اشتري بـ ${price}`, callback_data: `p:xp:mk:${id}` }]]).catch(() => null);
  await run(env, `INSERT INTO market (id, chat_id, seller, sname, text, price, status, msg_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?)`, id, msg.chat.id, msg.from.id, msg.from.first_name || "", text, price, r && r.message_id || null, Date.now());
}
async function cmdMarket(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const rows = await qa(env, `SELECT id, text, price, sname FROM market WHERE chat_id = ? AND status = 'open' ORDER BY created_at DESC LIMIT 8`, msg.chat.id);
  if (!rows.length) return xrReply(env, msg, `السوق فاضي. اعرض حاجة بـ <code>/بيع 100 وصف</code>.`);
  return xrReply(env, msg, [`🛒 <b>السوق</b>`, LINE, ...rows.map((r) => `• ${esc(r.text.slice(0, 60))} · <b>${r.price}</b> · ${esc(r.sname)}`)].join("\n"), rows.map((r) => [{ text: `${r.text.slice(0, 22)} · ${r.price}`, callback_data: `p:xp:mk:${r.id}` }]));
}
async function cmdCancelSell(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const rows = await qa(env, `SELECT id, chat_id, msg_id FROM market WHERE chat_id = ? AND seller = ? AND status = 'open'`, msg.chat.id, msg.from.id);
  for (const r of rows) { await run(env, `UPDATE market SET status = 'canceled' WHERE id = ?`, r.id); if (r.msg_id) await edit(env, r.chat_id, r.msg_id, `🛒 العرض اتلغى.`, []).catch(() => {}); }
  return xrReply(env, msg, rows.length ? `✅ اتلغت ${rows.length} عروض.` : `مفيش عروض مفتوحة ليك.`);
}
async function cbMarket(env, cb, chatId, msgId, tgId, parts) {
  const m = await q1(env, `SELECT * FROM market WHERE id = ?`, parts[2]);
  if (!m || m.status !== "open") return answerCb(env, cb.id, "العرض ده خلص");
  if (m.seller === tgId) return answerCb(env, cb.id, "ده عرضك 🙂");
  if (!(await debit(env, chatId, tgId, m.price, true))) return answerCb(env, cb.id, "رصيدك مش كفاية");
  const r = await run(env, `UPDATE market SET status = 'sold', buyer = ? WHERE id = ? AND status = 'open'`, tgId, m.id);
  if (!(r && r.meta && r.meta.changes > 0)) { await addPoints(env, chatId, tgId, m.price); return answerCb(env, cb.id, "حد سبقك"); }
  const tax = Math.max(1, Math.floor(m.price * MK_TAX));
  await addPoints(env, chatId, m.seller, m.price - tax);
  await xrLog(env, chatId, "market", m.seller, tgId, m.price, "tax " + tax);
  await answerCb(env, cb.id, "تمت الصفقة ✅");
  await edit(env, chatId, msgId, `🛒 <b>اتباع</b> ✅\n${esc(m.text)}\nالسعر: ${m.price} · المشتري: <a href="tg://user?id=${tgId}">${esc(cb.from.first_name || "عضو")}</a>`, []).catch(() => {});
  await send(env, chatId, `🛍 <a href="tg://user?id=${m.seller}">${esc(m.sname)}</a> اتباع عرضك لـ <b>${esc(cb.from.first_name || "عضو")}</b>، سلّمه الحاجة. وصلك <b>${m.price - tax}</b> نقطة (بعد ضريبة ${tax}).`).catch(() => {});
  await achCheck(env, chatId, m.seller, m.sname).catch(() => {});
}
async function cronMore(env) {
  const due = await qa(env, `SELECT * FROM auctions WHERE closed = 0 AND ends <= ?`, Date.now());
  for (const a of due) await aucClose(env, a);
  await tourCron(env);
}

/* ================= دفعة 4: سلسلة كلمات، قصة، لوحة حيّة، رهانات، خزنة، تقارير ================= */

const kvJ = async (env, k, def) => { const r = await kvGet(env, k); if (!r) return def; try { return JSON.parse(r.v); } catch (_) { return def; } };

/* ---- سلسلة الكلمات ---- */
const lastLetter = (w) => { const s = [...normAr(w).replace(/[^\u0621-\u064A]/g, "")]; let c = s[s.length - 1]; if (c === "ء") c = s[s.length - 2] || c; return c; };
async function chainStart(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const old = await q1(env, `SELECT * FROM wg WHERE chat_id = ?`, msg.chat.id);
  if (old && Date.now() < old.expires) return xrReply(env, msg, `في لعبة شغالة دلوقتي. جاوب عليها، أو اكتب <code>تخطي</code>.`);
  const first = xpick(WG_WORDS), st = { last: lastLetter(first), used: [normAr(first)], by: 0, n: 0, score: {}, names: {} };
  const r = await send(env, msg.chat.id, chainText(first, st), [[{ text: "🛑 إنهاء", callback_data: "p:xp:wskip" }]]).catch(() => null);
  await run(env, `INSERT INTO wg (chat_id, kind, ans, shown, msg_id, pts, expires, started) VALUES (?, 'chain', ?, ?, ?, 3, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET kind = 'chain', ans = excluded.ans, shown = excluded.shown, msg_id = excluded.msg_id, pts = 3, expires = excluded.expires, started = excluded.started`,
    msg.chat.id, JSON.stringify([first]), JSON.stringify(st), r && r.message_id || null, Date.now() + 90000, Date.now());
}
const chainText = (word, st) => [`🔗 <b>سلسلة الكلمات</b>`, LINE, `الكلمة الحالية: <b>${esc(word)}</b>`, `ابدأ بحرف: <b>${esc(st.last)}</b>`, `الكلمات اللي اتقالت: <b>${st.n}</b>`, `<i>كل كلمة صح +3 نقاط · مينفعش نفس الشخص مرتين ورا بعض · بتخلص بعد ٩٠ ثانية من غير كلمة جديدة.</i>`].join("\n");
async function chainWord(env, msg, g, t) {
  const st = JSON.parse(g.shown), w = t.trim();
  if (/\s/.test(w) || !/^[\u0621-\u064A]{3,}$/.test(normAr(w).replace(/[^\u0621-\u064A]/g, "")) ) return false;
  const nw = normAr(w);
  if (normAr(w)[0] !== st.last) return false;
  if (st.by === msg.from.id) return true;
  if (st.used.includes(nw)) { await xrReply(env, msg, `الكلمة دي اتقالت قبل كده 🔁`); return true; }
  st.used.push(nw); st.by = msg.from.id; st.n++; st.last = lastLetter(w);
  st.score[msg.from.id] = (st.score[msg.from.id] || 0) + 1; st.names[msg.from.id] = msg.from.first_name || "عضو";
  await addPoints(env, msg.chat.id, msg.from.id, 3).catch(() => {});
  await run(env, `UPDATE wg SET shown = ?, ans = ?, expires = ? WHERE chat_id = ?`, JSON.stringify(st), JSON.stringify([w]), Date.now() + 90000, msg.chat.id);
  if (g.msg_id) await edit(env, msg.chat.id, g.msg_id, chainText(w, st), [[{ text: "🛑 إنهاء", callback_data: "p:xp:wskip" }]]).catch(() => {});
  await send(env, msg.chat.id, `✅ <b>${esc(msg.from.first_name || "")}</b> +3 · الحرف الجاي: <b>${esc(st.last)}</b>`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}
function chainSummary(g) {
  const st = JSON.parse(g.shown);
  const rows = Object.entries(st.score).sort((a, b) => b[1] - a[1]);
  return [`🔗 <b>السلسلة خلصت</b>`, LINE, `عدد الكلمات: <b>${st.n}</b>`, ...(rows.length ? rows.map(([id, n], i) => `${MEDALS[i] || (i + 1) + "."} ${esc(st.names[id])} · ${n} كلمة (+${n * 3})`) : [`محدش لعب 🙂`])].join("\n");
}
const cmdChain = (env, msg) => chainStart(env, msg);

/* ---- قصة الجروب ---- */
async function cmdStory(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const key = `story:${msg.chat.id}`, a = String(args || "").trim();
  const st = await kvJ(env, key, { s: [] });
  if (!a) {
    return xrReply(env, msg, st.s.length ? `📖 <b>قصة الجروب</b>\n${LINE}\n${st.s.map((x) => esc(x.t)).join(" ")}\n${LINE}\n<i>${st.s.length} جملة · ضيف جملة بـ /قصة جروب جملتك</i>` : `📖 القصة لسه فاضية. ابدأها: <code>/قصة جروب كان يا ما كان...</code>`);
  }
  if (a === "جديدة" || a === "مسح") {
    if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`);
    await kvSet(env, key, JSON.stringify({ s: [] }), 0); return xrReply(env, msg, `📖 بدأنا قصة جديدة.`);
  }
  if (st.s.length && st.s[st.s.length - 1].u === msg.from.id) return xrReply(env, msg, `استنى حد تاني يكمّل 🙂`);
  if (st.s.length >= 25) return xrReply(env, msg, `القصة خلصت (٢٥ جملة). الأدمن يبدأ جديدة بـ <code>/قصة جروب جديدة</code>.`);
  st.s.push({ u: msg.from.id, t: a.slice(0, 200) });
  await kvSet(env, key, JSON.stringify(st), st.s.length);
  return xrReply(env, msg, `📖 اتضافت جملتك (${st.s.length}). اكتب <code>/قصة جروب</code> من غير حاجة تشوف القصة كاملة.`);
}

/* ---- كلمة حلوة / رد مضحك بموافقة ---- */
const NICE = ["ربنا يسعد قلبك زي ما بتسعد اللي حواليك 🌷", "وجودك في الجروب بيفرق فعلاً ✨", "انت من الناس اللي بتحسسنا إن الدنيا لسه بخير 💛", "تعبك مش ضايع، وربنا شايف مجهودك 🤍", "ضحكتك معدية، خليك كده 😄", "انت أكبر من أي يوم صعب بيعدّي 💪", "فخورين بيك، كمّل 🌟"];
const ROAST = ["بيقول إنه هيبدأ بكرة من بدري... من سنة 😅", "لو التأخير كان رياضة كان خد ذهبية 🥇", "عنده ثقة في الله وفي الواي فاي أكتر من اللازم 📶", "لو الكسل كان وظيفة كان اترقى مدير 😴", "بيفتح التلاجة كل ١٠ دقايق يمكن الأكل يتغير 🍕", "ردوده بتيجي بعد ما الكل ينسى السؤال ⏳"];
async function cmdNice(env, msg) {
  const tgt = await duelTarget(env, msg);
  const who = tgt && !tgt.unknown ? ` <b>${esc(tgt.name)}</b>` : "";
  return send(env, msg.chat.id, `💌 <b>كلمة حلوة${who ? " لـ" + who : ""}</b>\n${LINE}\n${esc(xpick(NICE))}`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
}
async function cmdRoast(env, msg) {
  if (xrGroupOnly(env, msg)) return;
  const tgt = await duelTarget(env, msg);
  if (!tgt || tgt.unknown) return xrReply(env, msg, `رد على رسالة العضو اللي عايز تهزر معاه واكتب <code>/هزار</code>. هو لازم يوافق الأول.`);
  return send(env, msg.chat.id, `😄 <b>${esc(msg.from.first_name)}</b> عايز يهزر مع <b>${esc(tgt.name)}</b>.\n${LINE}\n<b>${esc(tgt.name)}</b>، موافق؟ (هزار خفيف ومحترم)`,
    [[{ text: "✅ موافق", callback_data: `p:xp:rs:${tgt.id}` }, { text: "🙅 لا", callback_data: `p:xp:rsn:${tgt.id}` }]], { reply_to_message_id: msg.message_id }).catch(() => {});
}

/* ---- لوحة نتايج حيّة ---- */
async function lbText(env, chatId) {
  const rows = await qa(env, `SELECT p.tg_id, CAST(p.points AS TEXT) AS points, u.first_name FROM points p LEFT JOIN users u ON u.tg_id = p.tg_id WHERE p.chat_id = ? AND p.points > 0 ORDER BY p.points DESC LIMIT 10`, chatId);
  return [`🏆 <b>لوحة النتايج</b>`, LINE, ...(rows.length ? rows.map((r, i) => `${MEDALS[i] || (i + 1) + "."} ${esc(r.first_name || "عضو")} · <b>${nf(r.points)}</b> · ${levelOf(r.points)}`) : [`لسه محدش معاه نقاط.`]), LINE, `<i>بتتحدّث لوحدها كل ٥ دقايق.</i>`].join("\n");
}
async function cmdLive(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`);
  const r = await send(env, msg.chat.id, await lbText(env, msg.chat.id)).catch(() => null);
  if (r) { try { await api(env, "pinChatMessage", { chat_id: msg.chat.id, message_id: r.message_id, disable_notification: true }); } catch (_) {} }
  await kvSet(env, `lb:${msg.chat.id}`, String(r && r.message_id || 0), 0);
}
async function lbCron(env) {
  const rows = await qa(env, `SELECT k, v, updated_at FROM xkv WHERE k LIKE 'lb:%'`);
  for (const r of rows) {
    if (Date.now() - r.updated_at < 300000 || !Number(r.v)) continue;
    const chat = Number(r.k.split(":")[1]);
    const text = await lbText(env, chat);
    try { await edit(env, chat, Number(r.v), text); } catch (e) { if (/not found|can't be edited|deleted/i.test(String(e.message))) { await run(env, `DELETE FROM xkv WHERE k = ?`, r.k); continue; } }
    await run(env, `UPDATE xkv SET updated_at = ? WHERE k = ?`, Date.now(), r.k);
  }
}

/* ---- رهانات على التحديات ---- */
async function cmdBet(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const rp = msg.reply_to_message, n = xrNum(args), side = /(^|\s)([12١٢])(\s|$)/.exec(A2E(String(args || "").replace(/^\s*\d+/, "")));
  const d = rp && await q1(env, `SELECT * FROM duels WHERE chat_id = ? AND msg_id = ?`, msg.chat.id, rp.message_id);
  if (!d || d.status !== "active") return xrReply(env, msg, `رد على رسالة تحدي شغال واكتب: <code>/رهان 50 1</code> (1 = اللاعب الأول، 2 = التاني). أقل رهان 10.`);
  const slot = side ? Number(A2E(side[2])) : 0;
  if (!(n >= 10) || !slot) return xrReply(env, msg, `اكتب المبلغ (من 10 وطالع) ورقم اللاعب 1 أو 2. مثال: <code>/رهان 50 2</code>`);
  if (msg.from.id === d.p1 || msg.from.id === d.p2) return xrReply(env, msg, `اللاعبين مينفعش يراهنوا على تحديهم.`);
  if (await q1(env, `SELECT 1 AS x FROM bets WHERE duel_id = ? AND uid = ?`, d.id, msg.from.id)) return xrReply(env, msg, `راهنت على التحدي ده خلاص.`);
  if (!(await debit(env, msg.chat.id, msg.from.id, n, true, "رهان"))) return xrReply(env, msg, `رصيدك مش كفاية.`);
  await run(env, `INSERT INTO bets (duel_id, chat_id, uid, name, slot, amt) VALUES (?, ?, ?, ?, ?, ?)`, d.id, msg.chat.id, msg.from.id, msg.from.first_name || "", slot, n);
  return xrReply(env, msg, `🎲 رهانك <b>${n}</b> نقطة على <b>${esc(slot === 1 ? d.p1n : d.p2n)}</b>. لو كسب بتاخد نصيبك من رهانات الخسارة.`);
}
async function settleBets(env, d, slot) {
  const bets = await qa(env, `SELECT * FROM bets WHERE duel_id = ? AND settled = 0`, d.id);
  if (!bets.length) return;
  const win = bets.filter((b) => b.slot === slot), lose = bets.filter((b) => b.slot !== slot && slot !== 0);
  const wPool = win.reduce((s, b) => s + b.amt, 0), lPool = lose.reduce((s, b) => s + b.amt, 0);
  await run(env, `UPDATE bets SET settled = 1 WHERE duel_id = ?`, d.id);
  const lines = [`🎲 <b>نتيجة الرهانات</b>`, LINE];
  if (slot === 0 || !win.length || !lose.length) {
    for (const b of bets) await addPoints(env, d.chat_id, b.uid, b.amt);
    lines.push(`مفيش طرف تاني أو التحدي اتعادل، فكل الرهانات اترجعت.`);
  } else {
    for (const b of win) { const gain = Math.floor((b.amt / wPool) * lPool); await addPoints(env, d.chat_id, b.uid, b.amt + gain); lines.push(`🏆 ${esc(b.name)} +${gain}`); }
    lines.push(`خسروا: ${lose.map((b) => esc(b.name) + " (-" + b.amt + ")").join("، ")}`);
  }
  await send(env, d.chat_id, lines.join("\n")).catch(() => {});
}
async function betCron(env) {
  const rows = await qa(env, `SELECT DISTINCT b.duel_id FROM bets b JOIN duels d ON d.id = b.duel_id WHERE b.settled = 0 AND d.status IN ('expired','declined')`);
  for (const r of rows) { const d = await q1(env, `SELECT * FROM duels WHERE id = ?`, r.duel_id); await settleBets(env, d, 0); }
}

/* ---- خزنة الجروب ---- */
async function cmdVault(env, msg, args, mode) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const key = `vault:${msg.chat.id}`, cur = ((await kvGet(env, key)) || {}).n || 0, n = xrNum(args);
  if (mode === "show") return xrReply(env, msg, `🏦 <b>خزنة الجروب</b>\n${LINE}\nالرصيد: <b>${cur}</b> نقطة\n<i>تبرّع بـ /تبرع 50 · والأدمن يصرف بـ /صرف 100 (بالرد على عضو).</i>`);
  if (!n) return xrReply(env, msg, mode === "give" ? `مثال: <code>/تبرع 50</code>` : `رد على عضو واكتب <code>/صرف 100</code>`);
  if (mode === "give") {
    if (n < 10) return xrReply(env, msg, `أقل تبرع 10 نقاط.`);
    if (!(await debit(env, msg.chat.id, msg.from.id, n, false))) return xrReply(env, msg, `رصيدك مش كفاية.`);
    await kvSet(env, key, "", cur + n); await xrLog(env, msg.chat.id, "vault_in", msg.from.id, 0, n);
    return xrReply(env, msg, `💝 شكراً <b>${esc(msg.from.first_name)}</b>! الخزنة بقت <b>${cur + n}</b> نقطة.`);
  }
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `الصرف للأدمنز بس.`);
  const tgt = await duelTarget(env, msg);
  if (!tgt || tgt.unknown) return xrReply(env, msg, `رد على رسالة العضو اللي هياخد.`);
  if (n > cur) return xrReply(env, msg, `الخزنة فيها ${cur} بس.`);
  const r = await run(env, `UPDATE xkv SET n = n - ? WHERE k = ? AND n >= ?`, n, key, n);
  if (!(r && r.meta && r.meta.changes > 0)) return xrReply(env, msg, `استنى لحظة وجرب تاني.`);
  await addPoints(env, msg.chat.id, tgt.id, n); await xrLog(env, msg.chat.id, "vault_out", msg.from.id, tgt.id, n);
  return xrReply(env, msg, `🏦 اتصرف <b>${n}</b> نقطة من الخزنة لـ <b>${esc(tgt.name)}</b>. المتبقي: <b>${cur - n}</b>.`);
}
const cmdVaultShow = (e, m, a) => cmdVault(e, m, a, "show"), cmdDonate = (e, m, a) => cmdVault(e, m, a, "give"), cmdPayout = (e, m, a) => cmdVault(e, m, a, "out");

/* ---- سجل، تقرير، استرداد، تصفير ---- */
const LOG_KINDS = { transfer: "تحويل", gift: "هدية", auction: "مزاد", market: "سوق", lottery: "يانصيب", admin_add: "إضافة أدمن", admin_take: "خصم أدمن", vault_in: "تبرع للخزنة", vault_out: "صرف من الخزنة", spend: "شراء", refund: "استرداد", season_reset: "موسم" };
async function cmdHistory(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const rows = await qa(env, `SELECT kind, a, b, n, note, ts FROM econ_log WHERE chat_id = ? AND (a = ? OR b = ?) ORDER BY id DESC LIMIT 10`, msg.chat.id, msg.from.id, msg.from.id);
  if (!rows.length) return xrReply(env, msg, `مفيش حركات متسجلة لسه.`);
  const me = msg.from.id;
  return xrReply(env, msg, [`🧾 <b>آخر حركاتك</b>`, LINE, ...rows.map((r) => {
    const out = r.a === me && !["admin_add", "refund", "vault_out", "market"].includes(r.kind) || (r.kind === "market" && r.b === me);
    const day = new Date(r.ts + 2 * 3600000).toISOString().slice(5, 10);
    return `${out ? "➖" : "➕"} ${r.n} · ${LOG_KINDS[r.kind] || r.kind}${r.note && r.kind === "spend" ? " (" + esc(r.note) + ")" : ""} · ${day}`;
  })].join("\n"));
}
async function cmdEconReport(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`);
  const c = msg.chat.id;
  const t = await q1(env, `SELECT COUNT(*) AS n, COALESCE(SUM(points),0) AS s, COALESCE(SUM(spent),0) AS sp FROM points WHERE chat_id = ? AND points > 0`, c);
  const top = await qa(env, `SELECT p.points, u.first_name FROM points p LEFT JOIN users u ON u.tg_id = p.tg_id WHERE p.chat_id = ? ORDER BY p.points DESC LIMIT 3`, c);
  const flow = await qa(env, `SELECT kind, COUNT(*) AS c, COALESCE(SUM(n),0) AS s FROM econ_log WHERE chat_id = ? AND ts > ? GROUP BY kind ORDER BY s DESC LIMIT 6`, c, Date.now() - 7 * 86400000);
  const vault = ((await kvGet(env, `vault:${c}`)) || {}).n || 0;
  return xrReply(env, msg, [`📊 <b>تقرير الاقتصاد</b>`, LINE, `لاعبين بنقاط: <b>${t.n}</b>`, `إجمالي النقاط: <b>${t.s}</b> · متوسط: <b>${t.n ? Math.round(t.s / t.n) : 0}</b>`, `اتصرف على المتجر والألعاب: <b>${t.sp}</b>`, `الخزنة: <b>${vault}</b>`, `الأغنى: ${top.map((r) => esc(r.first_name || "عضو") + " " + r.points).join(" · ") || "—"}`,
    ...(flow.length ? [LINE, `<b>حركة آخر ٧ أيام</b>`, ...flow.map((r) => `${LOG_KINDS[r.kind] || r.kind}: ${r.c} عملية · ${r.s} نقطة`)] : [])].join("\n"));
}
async function cmdRefund(env, msg) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `الاسترداد للأدمنز بس.`);
  const tgt = await duelTarget(env, msg);
  if (!tgt || tgt.unknown) return xrReply(env, msg, `رد على رسالة العضو واكتب <code>/استرداد</code>، وهرجّعله آخر عملية شراء.`);
  const r = await q1(env, `SELECT id, n, note FROM econ_log WHERE chat_id = ? AND a = ? AND kind = 'spend' ORDER BY id DESC LIMIT 1`, msg.chat.id, tgt.id);
  if (!r) return xrReply(env, msg, `مفيش عملية شراء متسجلة للعضو ده.`);
  const x = await run(env, `UPDATE econ_log SET kind = 'spend_refunded' WHERE id = ? AND kind = 'spend'`, r.id);
  if (!(x && x.meta && x.meta.changes > 0)) return xrReply(env, msg, `استنى لحظة.`);
  await run(env, `UPDATE points SET points = points + ?, spent = MAX(0, spent - ?) WHERE chat_id = ? AND tg_id = ?`, r.n, r.n, msg.chat.id, tgt.id);
  await xrLog(env, msg.chat.id, "refund", msg.from.id, tgt.id, r.n, r.note);
  return xrReply(env, msg, `↩️ اترجّع <b>${r.n}</b> نقطة لـ <b>${esc(tgt.name)}</b> (${esc(r.note || "شراء")}).`);
}
async function cmdEconReset(env, msg) {
  if (xrGroupOnly(env, msg)) return;
  if (!isOwner(env, msg.from.id)) return xrReply(env, msg, `تصفير الاقتصاد للمالك بس.`);
  return send(env, msg.chat.id, `⚠️ <b>تصفير الاقتصاد</b>\n${LINE}\nده هيمسح <b>كل نقاط</b> الجروب ده والخزنة ومفيش رجوع. متأكد؟`, [[{ text: "⚠️ أيوه، كمّل", callback_data: `p:xp:er1:${msg.from.id}` }, { text: "❌ لا", callback_data: "p:xp:ern" }]], { reply_to_message_id: msg.message_id }).catch(() => {});
}

/* ---- نصيحة السلو مود + أسئلة متكررة ---- */
const cmdSlowTip = (env, msg) => xrReply(env, msg, `🐢 <b>السلو مود</b>\n${LINE}\nتليجرام عنده سلو مود جاهز: افتح إعدادات الجروب ← <b>الأذونات</b> ← <b>الوضع البطيء</b> وحدد المدة.\n• جروب هادي: <b>10 ثواني</b>\n• جروب زحمة أو في سبام: <b>30 ثانية</b>\n• وقت مسابقة: سيبه من غير سلو مود.\nالبوت بيشتغل جنبه، وأدمنز الجروب مش بيتأثروا.`);
async function cmdFaq(env, msg, args) {
  await xInit(env); if (xrGroupOnly(env, msg)) return;
  const key = `faq:${msg.chat.id}`, list = await kvJ(env, key, []), a = String(args || "").trim();
  const n = /^\d+$/.test(A2E(a)) ? parseInt(A2E(a), 10) : 0;
  if (n) return xrReply(env, msg, list[n - 1] ? `❓ <b>${esc(list[n - 1].q)}</b>\n${LINE}\n${esc(list[n - 1].a)}` : `مفيش سؤال بالرقم ده.`);
  if (a.includes("|")) {
    if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `الإضافة للأدمنز بس.`);
    const [q, ...r] = a.split("|"); if (list.length >= 30) return xrReply(env, msg, `وصلت للحد (30 سؤال).`);
    list.push({ q: q.trim().slice(0, 120), a: r.join("|").trim().slice(0, 600) }); await kvSet(env, key, JSON.stringify(list), list.length);
    return xrReply(env, msg, `✅ اتضاف سؤال رقم ${list.length}.`);
  }
  if (a === "مسح") { if (!(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `للأدمنز بس.`); await kvSet(env, key, "[]", 0); return xrReply(env, msg, `🗑 اتمسحت الأسئلة.`); }
  return xrReply(env, msg, list.length ? `❓ <b>الأسئلة المتكررة</b>\n${LINE}\n${list.map((x, i) => `${i + 1}. ${esc(x.q)}`).join("\n")}\n<i>اكتب /اسئلة ورقم السؤال.</i>` : `مفيش أسئلة لسه. الأدمن يضيف: <code>/اسئلة السؤال | الإجابة</code>`);
}

/* ---- كولباك ---- */
async function cbExtras3(env, cb, chatId, msgId, tgId, parts) {
  const k = parts[1];
  if (k === "rs" || k === "rsn") {
    if (String(tgId) !== parts[2]) return answerCb(env, cb.id, "الزر ده للي اتطلب منه الهزار");
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, k === "rs" ? `😄 <b>${esc(cb.from.first_name)}</b> وافق على الهزار\n${LINE}\n${esc(cb.from.first_name)} ${esc(xpick(ROAST))}\n<i>(هزار، من غير زعل 🤍)</i>` : `🙅 ${esc(cb.from.first_name)} مش عايز هزار دلوقتي. احترمنا رأيه.`, []).catch(() => {});
  }
  if (k === "er1") {
    if (String(tgId) !== parts[2] || !isOwner(env, tgId)) return answerCb(env, cb.id, "للمالك بس");
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, `⚠️⚠️ <b>تأكيد أخير</b>\nكل نقاط الجروب هتتمسح دلوقتي.`, [[{ text: "🧨 امسح فعلاً", callback_data: `p:xp:er2:${tgId}` }, { text: "❌ لا", callback_data: "p:xp:ern" }]]).catch(() => {});
  }
  if (k === "er2") {
    if (String(tgId) !== parts[2] || !isOwner(env, tgId)) return answerCb(env, cb.id, "للمالك بس");
    await run(env, `UPDATE points SET points = 0, spent = 0 WHERE chat_id = ?`, chatId);
    await run(env, `UPDATE xkv SET n = 0 WHERE k = ?`, `vault:${chatId}`);
    await xrLog(env, chatId, "season_reset", tgId, 0, 0, "econ_reset");
    await answerCb(env, cb.id, "اتصفّر");
    return edit(env, chatId, msgId, `🧨 اتصفّر الاقتصاد. بداية جديدة 🌱`, []).catch(() => {});
  }
  if (k === "ern") { await answerCb(env, cb.id); return edit(env, chatId, msgId, `اتلغى 👌`, []).catch(() => {}); }
  return answerCb(env, cb.id);
}
async function cronMore3(env) {
  await lbCron(env); await betCron(env);
  const rows = await qa(env, `SELECT * FROM wg WHERE expires < ? AND kind IN ('chain','hang','scr','emo','flag','cap','math','race')`, Date.now() - 5000);
  for (const g of rows) {
    const r = await run(env, `DELETE FROM wg WHERE chat_id = ? AND started = ?`, g.chat_id, g.started);
    if (!(r && r.meta && r.meta.changes > 0)) continue;
    if (g.kind === "chain") await send(env, g.chat_id, chainSummary(g)).catch(() => {});
    else await send(env, g.chat_id, `⏱ الوقت خلص. الإجابة كانت: <b>${esc(JSON.parse(g.ans)[0])}</b>`).catch(() => {});
  }
}

/* ---------- الإنهاء ---------- */

async function cmdEnd(env, msg) {
  const g = await gameGet(env, msg.chat.id);
  if (!g) return send(env, msg.chat.id, "مفيش لعبة شغالة أصلاً 🙂", null, { reply_to_message_id: msg.message_id }).catch(() => {});
  await gameEnd(env, msg.chat.id);
  if (g.msgId) await edit(env, msg.chat.id, g.msgId, `خلصنا اللعبة ✋`, []).catch(() => {});
  return send(env, msg.chat.id, "تمام، قفلتها ✅", null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

async function cbPlay(env, cb, chatId, msgId, tgId, data) {
  const parts = data.slice(2).split(":");
  const action = parts[0];
  if (action === "end") {
    await gameEnd(env, chatId);
    await answerCb(env, cb.id, "اتقفلت");
    return edit(env, chatId, msgId, `خلصنا اللعبة ✋`, []);
  }
  if (action === "tr") return cbTourPick(env, cb, chatId, msgId, tgId, parts);
  if (action === "sl") return cbSalat(env, cb, chatId, msgId, tgId, parts);
  if (action === "rem") return cbRem(env, cb, chatId, msgId, tgId, parts);
  if (action === "file") return cbFile(env, cb, chatId, msgId, tgId, parts);
  if (action === "q") return cbQuranPage(env, cb, chatId, msgId, parts);
  if (action === "tsb") return cbTasbih(env, cb, chatId, msgId, tgId, parts);
  if (action === "lk") return cbLock(env, cb, chatId, msgId, parts);
  if (action === "ub") return cbUnban(env, cb, chatId, msgId, parts);
  if (action === "wy") return cbWarnDo(env, cb, chatId, msgId, parts, true);
  if (action === "wn") return cbWarnDo(env, cb, chatId, msgId, parts, false);
  if (action === "ai") return cbAi(env, cb, chatId, msgId, tgId, parts);
  if (action === "img") return cbImg(env, cb, chatId, msgId, tgId, parts);
  if (action === "aig") return cbAiGroup(env, cb, chatId, msgId, tgId, parts);
  if (action === "pg") {
    if (parts[1] === "no") { await answerCb(env, cb.id, "تمام، بلاش"); return edit(env, chatId, msgId, "خلاص، مسحتش حاجة 👌"); }
    const count = Number(parts[2]) || 0;
    const staff = await isStaff(env, chatId, tgId);
    await answerCb(env, cb.id);
    if (!staff) return edit(env, chatId, msgId, "الحذف بالجملة للأدمنز بس.");
    return cmdPurgeGo(env, chatId, msgId, count, tgId, true);
  }
  if (action === "joke") {
    await answerCb(env, cb.id);
    const c = jokeCard();
    return edit(env, chatId, msgId, c.text, c.kb);
  }
  if (action === "msl") {
    await answerCb(env, cb.id);
    const c = proverbCard();
    return edit(env, chatId, msgId, c.text, c.kb);
  }
  if (action === "fzr") {
    await answerCb(env, cb.id);
    const p1 = parts[1];
    const c = (p1 === "new" || p1 === undefined || p1 === "") ? riddleCard(null) : riddleAnswerCard(p1);
    return edit(env, chatId, msgId, c.text, c.kb);
  }
  if (action === "rq") return cbRecite(env, cb, chatId, msgId, tgId, parts);
  if (action === "inv") return cbInvite(env, cb, chatId, msgId, tgId, parts);
  if (action === "top") return cbTop(env, cb, chatId, msgId, parts);
  if (action === "xp") return cbExtras(env, cb, chatId, msgId, tgId, parts);
  if (action === "shop") return cbShop(env, cb, chatId, msgId, parts);
  if (action === "cap") return cbCaptcha(env, cb, chatId, msgId, parts);
  if (action === "trv") return cbTrivia(env, cb, chatId, msgId, tgId, parts);
  if (action === "trvc") {
    const cat = parts[1] === "-" ? "" : (parts[1] || "");
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId,
      [`<b>تريفيا</b> 🎯`, LINE, `الفئة: <b>${esc(cat || "من كل الفئات")}</b>`, `اختار المستوى:`].join("\n"),
      triviaDiffKb(cat));
  }
  if (action === "trvd") {
    const cat = parts[1] === "-" ? "" : (parts[1] || "");
    const diff = parts[2] === "-" ? "" : (parts[2] || "");
    await answerCb(env, cb.id, "يلا بينا 🎯");
    return startTriviaInto(env, chatId, msgId, tgId, cat, diff);
  }
  if (action === "dl") return cbDuel(env, cb, chatId, msgId, tgId, parts);
  if (action === "mem") {
    if (parts[1] === "new") {
      const st = memNew();
      const v = memView(st);
      await gameSave(env, chatId, "mem", st, msgId);
      await answerCb(env, cb.id);
      return edit(env, chatId, msgId, v.text, v.kb);
    }
    return cbMemory(env, cb, chatId, msgId, tgId, parts);
  }
  if (action === "whl") return cbWheel(env, cb, chatId, msgId, tgId);
  if (action === "bnk") return cbBank(env, cb, chatId, msgId, tgId, parts);
  if (action === "gm") return cbGames(env, cb, chatId, msgId, tgId, parts);
  if (action === "cnt") {
    if (parts[1] === "new") {
      await gameEnd(env, chatId);
      await answerCb(env, cb.id);
      return edit(env, chatId, msgId, `اكتب «عد الايموجي» تبدأ من جديد.`, [[{ text: "◀ رجوع", callback_data: "s:home" }]]);
    }
    return cbCount(env, cb, chatId, msgId, tgId, parts);
  }
  if (action === "rps") return cbRps(env, cb, chatId, msgId, tgId, parts);
  if (action === "xo") {
    if (parts[1] === "new") {
      const privX = cb.message.chat.type === "private";
      const st = privX
        ? { b: ".........", turn: 1, x: tgId, o: "ai", ai: true, note: "انت X والكمبيوتر O — ابدأ انت." }
        : { b: ".........", turn: 1, x: null, o: null, note: "" };
      const v = xoView(st);
      await gameSave(env, chatId, "xo", st, msgId);
      await answerCb(env, cb.id);
      return edit(env, chatId, msgId, v.text, v.kb);
    }
    return cbXo(env, cb, chatId, msgId, tgId, parts);
  }
  if (action === "guess" && parts[1] === "new") {
    const st = { n: 1 + Math.floor(Math.random() * 100), tries: 0, max: 7, last: "" };
    await gameSave(env, chatId, "guess", st, msgId);
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId,
      [`<b>خمّن الرقم</b> 🔢`, LINE, `فكرت في رقم من <b>1</b> لـ <b>100</b>.`, `عندك <b>7</b> محاولات.`].join("\n"),
      [[{ text: "⏹ إنهاء", callback_data: "p:end" }]]);
  }
  return answerCb(env, cb.id);
}

/* ================= القرآن والأذكار ================= */

const AR_DIA = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

function arNorm(s) {
  return String(s || "")
    .replace(AR_DIA, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

const AR_DIGITS = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9",
  "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };

function arDigits(s) {
  return String(s || "").replace(/[٠-٩۰-۹]/g, (d) => AR_DIGITS[d] || d);
}

async function suraByName(env, input) {
  let s = arNorm(input).replace(/^سوره\s+/, "").replace(/^سورة\s+/, "").replace(/\s+/g, " ").trim();
  const asNum = Number(arDigits(s));
  if (Number.isInteger(asNum) && asNum >= 1 && asNum <= 114) {
    return await q1(env, `SELECT * FROM surahs WHERE n = ?`, asNum);
  }
  let row = await q1(env, `SELECT * FROM surahs WHERE name_norm = ?`, s);
  if (row) return row;
  row = await q1(env, `SELECT * FROM surahs WHERE name_norm = ?`, "سوره " + s);
  if (row) return row;
  row = await q1(env, `SELECT * FROM surahs WHERE name_norm LIKE ? LIMIT 1`, "%" + s + "%");
  return row || null;
}

async function suraPage(env, sura, fromAyah) {
  const r = await env.DB.prepare(
    `SELECT ayah, text FROM ayat WHERE sura = ? AND ayah >= ? ORDER BY ayah LIMIT 60`).bind(sura, fromAyah).all();
  const list = (r && r.results) || [];
  const s = await q1(env, `SELECT name, ayah_count FROM surahs WHERE n = ?`, sura);
  const head = `<b>${esc(s ? s.name : "سورة " + sura)}</b>\n${LINE}\n`;
  let body = "";
  let last = fromAyah - 1;
  let more = false;
  for (const a of list) {
    const piece = `<b>${a.ayah}</b> ${esc(a.text)}\n`;
    if ((head + body + piece).length > 3400) { more = true; break; }
    body += piece;
    last = a.ayah;
  }
  const kb = [];
  kb.push([{ text: "🎧 اسمع السورة", callback_data: `p:rq:pick:${sura}` }]);
  if (more) kb.push([{ text: "▶ التالي", callback_data: `p:q:${sura}:${last + 1}` }]);
  if (fromAyah > 1) kb.push([{ text: "◀ السابق", callback_data: `p:q:${sura}:${Math.max(1, fromAyah - 60)}` }]);
  return { text: head + body + (more ? `\n<i>… وكمل لـ ${s ? s.ayah_count : ""} آية</i>` : ""), kb };
}

async function cmdQuran(env, msg, args) {
  const q = (args || "").trim();
  if (!q) {
    const r = await env.DB.prepare(`SELECT n, name, ayah_count FROM surahs ORDER BY n`).all();
    const list = (r && r.results) || [];
    const lines = list.map((s) => `${s.n}. ${esc(s.name)} (${s.ayah_count})`);
    let text = `<b>سور القرآن</b> · 114 سورة\n${LINE}\n`;
    for (const l of lines) {
      if ((text + l).length > 3500) break;
      text += l + "\n";
    }
    text += `\nابعت <code>قرآن 18</code> أو <code>قرآن الكهف</code>`;
    return send(env, msg.chat.id, text);
  }
  const s = await suraByName(env, q);
  if (!s) return send(env, msg.chat.id, `مش لاقي سورة بالاسم ده 🙏 جرّب رقم من 1 لـ 114 أو الاسم.`);
  const page = await suraPage(env, s.n, 1);
  return send(env, msg.chat.id, page.text, page.kb);
}

async function cmdAyah(env, msg, args) {
  const raw = arDigits((args || "").trim());
  if (!raw) {
    const row = await q1(env, `SELECT sura, ayah, text FROM ayat ORDER BY random() LIMIT 1`);
    if (!row) return send(env, msg.chat.id, "مفيش بيانات.");
    const s = await q1(env, `SELECT name FROM surahs WHERE n = ?`, row.sura);
    return send(env, msg.chat.id,
      `<b>${esc(s ? s.name : "سورة " + row.sura)} · ${row.ayah}</b>\n${LINE}\n${esc(row.text)}`);
  }
  const m = raw.match(/^(\d{1,3})\s*[:：]\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?$/);
  if (m) {
    const sura = Number(m[1]), a1 = Number(m[2]), a2 = Number(m[3] || m[2]);
    const s = await q1(env, `SELECT name, ayah_count FROM surahs WHERE n = ?`, sura);
    if (!s) return send(env, msg.chat.id, `مفيش سورة رقم ${sura}. عندنا من 1 لـ 114.`);
    if (a1 < 1 || a1 > s.ayah_count) return send(env, msg.chat.id, `${esc(s.name)} فيها ${s.ayah_count} آية بس، مش ${a1}.`);
    const r = await env.DB.prepare(`SELECT ayah, text FROM ayat WHERE sura = ? AND ayah BETWEEN ? AND ? ORDER BY ayah`)
      .bind(sura, a1, Math.min(a2, s.ayah_count)).all();
    const list = (r && r.results) || [];
    const body = list.map((a) => `<b>${a.ayah}</b> ${esc(a.text)}`).join("\n");
    return send(env, msg.chat.id, `<b>${esc(s.name)} · ${a1}${a2 !== a1 ? "-" + a2 : ""}</b>\n${LINE}\n${body}`.slice(0, 3900));
  }
  const parts = raw.split(/\s+/);
  if (parts.length >= 2) {
    const s = await suraByName(env, parts.slice(0, -1).join(" "));
    const n = Number(parts[parts.length - 1]);
    if (s && Number.isInteger(n)) {
      if (n < 1 || n > s.ayah_count) return send(env, msg.chat.id, `${esc(s.name)} فيها ${s.ayah_count} آية بس، مش ${n}.`);
      const row = await q1(env, `SELECT text FROM ayat WHERE sura = ? AND ayah = ?`, s.n, n);
      if (!row) return send(env, msg.chat.id, "مش لاقي الآية دي.");
      return send(env, msg.chat.id, `<b>${esc(s.name)} · ${n}</b>\n${LINE}\n${esc(row.text)}`);
    }
  }
  return send(env, msg.chat.id, `اكتب الآية كده:\n<code>2:255</code> أو <code>البقرة 255</code>`);
}

async function cmdQSearch(env, msg, args) {
  const q = arNorm(args || "");
  if (q.length < 3) return send(env, msg.chat.id, `اكتب كلمة من 3 حروف على الأقل.\nمثال: <code>/بحث قران صبر</code>`);
  const r = await env.DB.prepare(
    `SELECT a.sura, a.ayah, a.text, s.name FROM ayat a JOIN surahs s ON s.n = a.sura
     WHERE a.norm LIKE ? ORDER BY a.sura, a.ayah LIMIT 6`).bind("%" + q + "%").all();
  const list = (r && r.results) || [];
  if (!list.length) return send(env, msg.chat.id, `مفيش آية فيها «${esc(args)}» — جرّب كلمة تانية.`);
  const text = [`<b>نتايج البحث عن «${esc(args)}»</b>`, LINE]
    .concat(list.map((x) => `<b>${esc(x.name)} ${x.ayah}</b>\n${esc(String(x.text).slice(0, 180))}`)).join("\n\n");
  return send(env, msg.chat.id, text.slice(0, 3900));
}

async function cmdAdhkar(env, msg, args) {
  const q = arNorm(args || "");
  if (!q) {
    const r = await env.DB.prepare(`SELECT n, category FROM adhkar ORDER BY n`).all();
    const list = (r && r.results) || [];
    let text = `<b>الأذكار</b> · ${list.length} باب\n${LINE}\n`;
    for (const c of list) {
      const line = `${c.n}. ${esc(c.category)}`;
      if ((text + line).length > 3300) break;
      text += line + "\n";
    }
    text += `\nابعت <code>/اذكار 29</code> أو <code>/اذكار الصباح</code>`;
    return send(env, msg.chat.id, text);
  }
  const asNum = Number(arDigits(q));
  let row = null;
  if (Number.isInteger(asNum)) row = await q1(env, `SELECT * FROM adhkar WHERE n = ?`, asNum);
  if (!row) {
    const r = await env.DB.prepare(`SELECT * FROM adhkar WHERE category LIKE ? LIMIT 1`).bind("%" + (args || "").trim() + "%").all();
    row = ((r && r.results) || [])[0] || null;
  }
  if (!row) return send(env, msg.chat.id, `مش لاقي باب بالاسم ده.\nابعت <code>/اذكار</code> تشوف القايمة.`);
  let paras = [];
  try { paras = JSON.parse(row.body); } catch (_) { paras = [String(row.body)]; }
  let text = `<b>${esc(row.category)}</b>\n${LINE}\n`;
  for (const p of paras) {
    if ((text + p).length > 3600) { text += "\n<i>… وكمّل باقي الباب</i>"; break; }
    text += p + "\n\n";
  }
  return send(env, msg.chat.id, text.slice(0, 4000));
}

/* ---------- السبحة ---------- */

const TASBIH_DAY_CAP = 300;
const TASBIH_COOLDOWN = 3;

function today() { return new Date().toISOString().slice(0, 10); }

async function tasbihGet(env, tgId, chatId) {
  let row = await q1(env, `SELECT * FROM tasbih WHERE tg_id = ? AND chat_id = ?`, tgId, chatId);
  if (!row) {
    await run(env, `INSERT OR IGNORE INTO tasbih (tg_id, chat_id, count, day, day_count, updated_at) VALUES (?, ?, 0, ?, 0, ?)`,
      tgId, chatId, today(), Date.now());
    row = { tg_id: tgId, chat_id: chatId, count: 0, day: today(), day_count: 0, updated_at: 0 };
  }
  return row;
}

async function cmdTasbih(env, msg) {
  const row = await tasbihGet(env, msg.from.id, msg.chat.id);
  const text = [
    `<b>السبحة</b> ✨`,
    LINE,
    `عدّادك: <b>${row.count || 0}</b>`,
    `النهاردة: <b>${row.day === today() ? row.day_count || 0 : 0}</b> من ${TASBIH_DAY_CAP}`,
    ``,
    `<i>اضغط الزرار تحت وكل ضغطة بحسابها.</i>`,
  ].join("\n");
  return send(env, msg.chat.id, text, [[{ text: "سبّح ✨", callback_data: "p:tsb" }], [{ text: "⏹ خلاص", callback_data: "p:tsb:end" }]]);
}

async function cbTasbih(env, cb, chatId, msgId, tgId, parts) {
  if (parts[1] === "end") {
    await answerCb(env, cb.id, "ربنا يتقبل 🤲");
    return edit(env, chatId, msgId, `ربنا يتقبل منك 🤲`, []);
  }
  const row = await tasbihGet(env, tgId, chatId);
  const now = Date.now();
  if (now - Number(row.updated_at || 0) < TASBIH_COOLDOWN * 1000) {
    return answerCb(env, cb.id, "على مهلك 🙂");
  }
  const sameDay = row.day === today();
  const dayCount = sameDay ? Number(row.day_count || 0) : 0;
  const counted = dayCount < TASBIH_DAY_CAP;
  await run(env, `UPDATE tasbih SET count = count + 1, day = ?, day_count = ?, updated_at = ? WHERE tg_id = ? AND chat_id = ?`,
    today(), counted ? dayCount + 1 : dayCount, now, tgId, chatId);
  const total = Number(row.count || 0) + 1;
  await answerCb(env, cb.id, counted ? `+1 · ${total}` : `+1 · النهاردة خلص ${TASBIH_DAY_CAP}`);
  const text = [
    `<b>السبحة</b> ✨`,
    LINE,
    `عدّادك: <b>${total}</b>`,
    `النهاردة: <b>${counted ? dayCount + 1 : dayCount}</b> من ${TASBIH_DAY_CAP}`,
  ].join("\n");
  return edit(env, chatId, msgId, text, [[{ text: "سبّح ✨", callback_data: "p:tsb" }], [{ text: "⏹ خلاص", callback_data: "p:tsb:end" }]]);
}

async function cbQuranPage(env, cb, chatId, msgId, parts) {
  const sura = Number(parts[2]), from = Number(parts[3]);
  const page = await suraPage(env, sura, from);
  await answerCb(env, cb.id);
  return replyOrEdit(env, cb, chatId, msgId, page.text, page.kb);
}

/* التقاط السؤال بالعربي العادي */
function quranIntent(text) {
  const t = String(text || "").trim();
  if (!t || t.startsWith("/")) return null;
  const n = arDigits(t);
  const m = n.match(/^(\d{1,3})\s*[:：]\s*(\d{1,3})$/);
  if (m) return { kind: "ayah", ref: m[1] + ":" + m[2] };
  if (/^سورة\s+\S+/.test(t) && t.split(/\s+/).length <= 3) return { kind: "quran", arg: t.replace(/^سورة\s+/, "") };
  if (/^(اذكار|أذكار)\s+\S+/.test(t)) return { kind: "adhkar", arg: t.replace(/^(اذكار|أذكار)\s+/, "") };
  return null;
}

/* ================= مكتبة ملفات الجروب ================= */

const FILE_KINDS = { document: "document", video: "video", audio: "audio", voice: "voice", animation: "animation", photo: "photo" };

function pickFile(msg) {
  if (msg.document) return { kind: "document", f: msg.document, name: msg.document.file_name || "" };
  if (msg.video) return { kind: "video", f: msg.video, name: msg.video.file_name || "" };
  if (msg.audio) return { kind: "audio", f: msg.audio, name: msg.audio.file_name || "" };
  if (msg.voice) return { kind: "voice", f: msg.voice, name: "" };
  if (msg.animation) return { kind: "animation", f: msg.animation, name: msg.animation.file_name || "" };
  if (msg.photo && msg.photo.length) return { kind: "photo", f: msg.photo[msg.photo.length - 1], name: "" };
  return null;
}

async function indexFile(env, msg) {
  const got = pickFile(msg);
  if (!got) return false;
  if (!env.DB) return false;
  const caption = msg.caption || "";
  const name = got.name || caption.slice(0, 80) || (got.kind === "photo" ? "صورة" : got.kind === "video" ? "فيديو" : got.kind);
  const norm = arNorm(name + " " + caption).slice(0, 400);
  await run(env, `INSERT OR IGNORE INTO files (chat_id, file_id, uniq, kind, name, norm, size, caption, sender_id, sender_name, msg_id, ts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    msg.chat.id, got.f.file_id, got.f.file_unique_id || "", got.kind, name, norm,
    got.f.file_size || 0, caption.slice(0, 300), msg.from.id, msg.from.first_name || "", msg.message_id, Date.now());
  return true;
}

async function fileSearch(env, chatId, query) {
  const words = arNorm(query).split(/\s+/).filter((w) => w.length >= 2).slice(0, 6);
  if (!words.length) return [];
  let sql = `SELECT id, file_id, kind, name, caption FROM files WHERE chat_id = ?`;
  const args = [chatId];
  for (const w of words) { sql += ` AND norm LIKE ?`; args.push("%" + w + "%"); }
  sql += ` ORDER BY ts DESC LIMIT 5`;
  const r = await env.DB.prepare(sql).bind(...args).all();
  let list = (r && r.results) || [];
  if (!list.length && words.length > 1) {
    const r2 = await env.DB.prepare(`SELECT id, file_id, kind, name, caption FROM files WHERE chat_id = ? AND norm LIKE ? ORDER BY ts DESC LIMIT 5`)
      .bind(chatId, "%" + words[0] + "%").all();
    list = (r2 && r2.results) || [];
  }
  return list;
}

async function sendFile(env, chatId, row, replyTo) {
  const extra = replyTo ? { reply_to_message_id: replyTo } : {};
  const base = { chat_id: chatId, caption: row.caption || row.name, ...extra };
  const map = { document: "sendDocument", video: "sendVideo", audio: "sendAudio", voice: "sendVoice", animation: "sendAnimation", photo: "sendPhoto" };
  const method = map[row.kind] || "sendDocument";
  const field = row.kind === "photo" ? "photo" : row.kind;
  return api(env, method, { ...base, [field]: row.file_id });
}

async function cmdFile(env, msg, args) {
  const q = (args || "").trim();
  if (!q) return send(env, msg.chat.id, `ابعت كلمة من اسم الملف.\nمثال: <code>ملف فيزياء</code>`);
  const list = await fileSearch(env, msg.chat.id, q);
  if (!list.length) {
    return send(env, msg.chat.id, `مفيش ملف بالاسم ده 🙏 المكتبة بتتكوّن من الملفات اللي بتنزل بعد ما البوت يخش الجروب.`, null,
      { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  await sendFile(env, msg.chat.id, list[0], msg.message_id).catch(() => {});
  if (list.length > 1) {
    const kb = list.slice(1, 5).map((x) => [{ text: "📎 " + String(x.name).slice(0, 40), callback_data: `p:file:${x.id}` }]);
    await send(env, msg.chat.id, `فيه كمان ${list.length - 1} ملف قريب — اختار:`, kb).catch(() => {});
  }
}

async function cbFile(env, cb, chatId, msgId, tgId, parts) {
  const id = Number(parts[2]);
  const r = await env.DB.prepare(`SELECT id, file_id, kind, name, caption FROM files WHERE id = ? AND chat_id = ?`).bind(id, chatId).first();
  if (!r) { await answerCb(env, cb.id, "الملف مش موجود"); return; }
  await answerCb(env, cb.id, "بعتّه");
  await sendFile(env, chatId, r, msgId).catch(() => {});
}

const FILE_NOUNS = ["كتاب", "ملف", "مذكره", "مذكرة", "بحث", "ملزمه", "ملزمة", "فيديو", "صوره", "صورة", "ريكورد", "pdf", "محاضره", "محاضرة", "سلايد", "سلايدز", "امتحان", "مذكرات"];
const FILE_MARKS = ["عاوز", "عايز", "محتاج", "فين", "هات", "ابعت", "ممكن", "دور", "اديني", "عندك"];

function fileIntent(text) {
  const t = String(text || "").trim();
  if (!t || t.startsWith("/") || t.length > 120) return null;
  const n = arNorm(t);
  const words = n.split(/\s+/);
  const hasNoun = FILE_NOUNS.some((w) => n.includes(arNorm(w)));
  if (!hasNoun) return null;
  const hasMark = FILE_MARKS.some((w) => words.slice(0, 3).includes(arNorm(w)));
  if (!hasMark) return null;
  let q = t;
  for (const m of FILE_MARKS) q = q.replace(new RegExp("^" + m + "\\s+"), "");
  return { query: q.trim() };
}

async function cmdFiles(env, msg) {
  const r = await env.DB.prepare(`SELECT name, kind, ts FROM files WHERE chat_id = ? ORDER BY ts DESC LIMIT 20`).bind(msg.chat.id).all();
  const list = (r && r.results) || [];
  if (!list.length) return send(env, msg.chat.id, `المكتبة فاضية لسه — أي ملف ينزل في الجروب هيتسجل هنا.`);
  const text = [`<b>آخر ${list.length} ملف</b>`, LINE]
    .concat(list.map((x, i) => `${i + 1}. ${esc(String(x.name).slice(0, 60))}`)).join("\n");
  return send(env, msg.chat.id, text.slice(0, 3900));
}

/* ================= التوجيه ================= */

const COMMANDS = {
  ban: cmdBan, unban: cmdUnban, kick: cmdKick, banned: cmdBanned, "المحظورين": cmdBanned, "المحظورين_مني": cmdBanned,
  mute: cmdMute, unmute: cmdUnmute,
  warn: cmdWarn, warns: cmdWarns, unwarn: cmdUnwarn, resetwarns: cmdResetWarns,
  promote: cmdPromote, demote: cmdDemote,
  pin: cmdPin, unpin: cmdUnpin, del: cmdDel, purge: cmdPurge,
  "تثبيت": cmdPin, "فك_التثبيت": cmdUnpin, "فك_تثبيت": cmdUnpin, "شيل_التثبيت": cmdUnpin, "الغاء_التثبيت": cmdUnpin,
  rules: cmdRules, setrules: cmdSetRules,
  admins: cmdAdmins, info: cmdInfo, id: cmdId, report: cmdReport,
  settings: cmdSettings, warnlimit: cmdSetWarnLimit, warnaction: cmdWarnAction,
  welcome: cmdWelcome, setwelcome: cmdSetWelcome,
  trigger: cmdTrigger, triggers: cmdTriggers, deltrigger: cmdDelTrigger,
  ai: cmdAi,
  trivia: cmdTrivia, dice: cmdDice, rps: cmdRps, xo: cmdXo, guess: cmdGuess, end: cmdEnd,
  duel: cmdDuel, duels: cmdDuels, forfeit: cmdForfeit,
  quran: cmdQuran, ayah: cmdAyah, qsearch: cmdQSearch, adhkar: cmdAdhkar, tasbih: cmdTasbih,
  file: cmdFile, files: cmdFiles,
  lock: cmdLocks, locks: cmdLocks, badwords: cmdBadWords, captcha: cmdLocks, antinuke: cmdLocks,
  rank: cmdRank, ranks: cmdRanks, close: cmdClose, open: cmdOpen,
  menu: cmdMenu, wallet: cmdWallet, me: cmdWallet, نقاطي: cmdWallet, top: cmdTop, shop: cmdShop,
  maxchars: cmdMaxChars, maxemoji: cmdMaxEmoji, protection: cmdLocks,
  نكتة: cmdJoke, فرفشة: cmdFun, فزورة: cmdRiddle, حزورة: cmdRiddle,
  مثل: cmdProverb, امثال: cmdProverb, أمثال: cmdProverb, سوالف: cmdChatty,
  رابط: cmdInvite, لينك: cmdInvite, دعوة: cmdInvite, ضيف: cmdAddMember, "اضافه_عضو": cmdAddMember, addmember: cmdAddMember,
  دعوتي: cmdMyInvite, رابطي: cmdMyInvite, نشرة: cmdNews,
  استمع: cmdListen, سمع: cmdListen, تلاوة: cmdListen, قراء: cmdListen,
};

const AI_TOOL_CMDS = new Set(Object.values(AI_TOOLS).map((t) => t.cmd));
for (const [k, t] of Object.entries(AI_TOOLS)) COMMANDS[t.cmd] = (env, msg, args) => cmdAiTool(env, msg, k, args);
const cmdAbout = (env, msg) => send(env, msg.chat.id, [
  `<b>${esc(title(env))}</b>`, LINE,
  `نسخة <code>${VERSION}</code>`,
  `إدارة جروبات كاملة: حماية، عقوبات، ألعاب وتحديات، نقاط، ذكاء اصطناعي، قرآن وأذكار، مكتبة ملفات.`,
  LINE, `<i>تطوير: ${DEV}</i>`,
].join("\n"), [[{ text: "📋 الأوامر", callback_data: "m:help" }, { text: "🏠 المنيو", callback_data: "m:home" }]], { reply_to_message_id: msg.message_id }).catch(() => {});
COMMANDS["عن_البوت"] = cmdAbout; COMMANDS["عن_بوت"] = cmdAbout; COMMANDS["about"] = cmdAbout;
COMMANDS["ذكاء"] = cmdAi;
COMMANDS["تخيل"] = cmdImagine; COMMANDS["imagine"] = cmdImagine;
COMMANDS["نص"] = cmdOcr; COMMANDS["ocr"] = cmdOcr;
COMMANDS["حل"] = cmdSolve; COMMANDS["اشرح"] = cmdExplain;
COMMANDS["فاتني"] = cmdCatchup; COMMANDS["ماذا_فاتني"] = cmdCatchup;
COMMANDS["بحث"] = cmdSearch; COMMANDS["search"] = cmdSearch;
COMMANDS["تصدير"] = cmdExport; COMMANDS["export"] = cmdExport;
COMMANDS["الخصوصية"] = cmdPrivacy; COMMANDS["privacy"] = cmdPrivacy;
COMMANDS["يومي"] = cmdDaily; COMMANDS["daily"] = cmdDaily;
COMMANDS["إعدادات_الذكاء"] = cmdAiSettings; COMMANDS["ضبط_الذكاء"] = cmdAiSettings;
COMMANDS.duel = cmdDuel; COMMANDS.duels = cmdDuels; COMMANDS.forfeit = cmdForfeit;
COMMANDS["بعثرة"] = cmdScr;
COMMANDS["ايموجي"] = cmdEmo;
COMMANDS["اعلام"] = cmdFlag;
COMMANDS["عواصم"] = cmdCap;
COMMANDS["حسبة"] = cmdMath;
COMMANDS["سباق"] = cmdRace;
COMMANDS["ماكينة"] = cmdSlot;
COMMANDS["سلة"] = cmdBasket;
COMMANDS["سهام"] = cmdDarts;
COMMANDS["كورة"] = cmdFootball;
COMMANDS["عملة"] = cmdCoin;
COMMANDS["صراحة"] = cmdTruthDare;
COMMANDS["تفضل"] = cmdWyr;
COMMANDS["عمري_ما"] = cmdNever;
COMMANDS["استفتاء"] = cmdPoll;
COMMANDS["حول"] = cmdTransfer;
COMMANDS["هدية"] = cmdGift; COMMANDS["هديتي"] = cmdGift; COMMANDS["هديه"] = cmdGift;
COMMANDS["بنك"] = cmdBank; COMMANDS["البنك"] = cmdBank; COMMANDS["حسابي"] = cmdBank; COMMANDS["حساب"] = cmdBank;
COMMANDS["استثمار"] = cmdInvest; COMMANDS["استثمر"] = cmdInvest;
COMMANDS["سرقه"] = cmdSteal; COMMANDS["سرقة"] = cmdSteal; COMMANDS["اسرق"] = cmdSteal;
COMMANDS["شغل"] = cmdWork; COMMANDS["اشتغل"] = cmdWork;
COMMANDS["حظ"] = cmdLuckBet; COMMANDS["حظي"] = cmdLuckBet; COMMANDS["حظك"] = cmdLuckBet;
COMMANDS["رصيد"] = cmdSetBal; COMMANDS["ضبط_الرصيد"] = cmdSetBal;
COMMANDS["كنز"] = cmdTreasure;
COMMANDS["العاب"] = cmdGames; COMMANDS["ألعاب"] = cmdGames; COMMANDS["الالعاب"] = cmdGames;
COMMANDS["اضف"] = cmdAdd;
COMMANDS["خصم"] = cmdTake;
COMMANDS["فلوسي"] = cmdWallet; COMMANDS["فلوسى"] = cmdWallet;
COMMANDS["ذاكرة"] = cmdMemory; COMMANDS["عجلة"] = cmdWheel; COMMANDS["عد_الايموجي"] = cmdCountGame;
COMMANDS["صندوق"] = cmdBox;
COMMANDS["يانصيب"] = cmdLottery;
COMMANDS["سحب"] = cmdGiveaway;
COMMANDS["لقب"] = cmdTitle;
COMMANDS["موسم"] = cmdSeason;
COMMANDS["ملاحظة"] = cmdNote;
COMMANDS["ملاحظات"] = cmdNotes;
COMMANDS["مسح_ملاحظة"] = cmdDelNote;
COMMANDS["اقتباس"] = cmdQuote;
COMMANDS["اعلان"] = cmdAnnounce;
COMMANDS["اعلان_متكرر"] = cmdAnnounceRep;
COMMANDS["الاعلانات"] = cmdSchedList;
COMMANDS["عد"] = cmdCountdown;
COMMANDS["ميلادي"] = cmdBday;
COMMANDS["تحدي_اليوم"] = cmdDailyTask;
COMMANDS["سلسلة"] = cmdStreak;
COMMANDS["كارت"] = cmdGroupCard;
COMMANDS["يومية"] = cmdDailyPost;
COMMANDS["خمن_كلمة"] = cmdHang;
COMMANDS["مزاد"] = cmdAuction;
COMMANDS["بطولة"] = cmdTour;
COMMANDS["انجازات"] = cmdAchievements;
COMMANDS["بيع"] = cmdSell;
COMMANDS["سوق"] = cmdMarket;
COMMANDS["الغاء_بيع"] = cmdCancelSell;
COMMANDS["سلسلة_كلمات"] = cmdChain;
COMMANDS["قصة_جروب"] = cmdStory;
COMMANDS["كلمة_حلوة"] = cmdNice;
COMMANDS["هزار"] = cmdRoast;
COMMANDS["لوحة"] = cmdLive;
COMMANDS["رهان"] = cmdBet;
COMMANDS["خزنة"] = cmdVaultShow; COMMANDS["ولد_فيديو"] = cmdVideo; COMMANDS["video"] = cmdVideo; COMMANDS["ايموجي_اسمي"] = cmdEmoji;
COMMANDS["رد_جزئي"] = cmdTrigPartial; COMMANDS["احصاء_الردود"] = cmdTrigStats; COMMANDS["سعر_المتجر"] = cmdPrice;
COMMANDS["تبرع"] = cmdDonate;
COMMANDS["صرف"] = cmdPayout;
COMMANDS["سجلي"] = cmdHistory;
COMMANDS["تقرير_الاقتصاد"] = cmdEconReport;
COMMANDS["استرداد"] = cmdRefund;
COMMANDS["تصفير_الاقتصاد"] = cmdEconReset;
COMMANDS["سلو_مود"] = cmdSlowTip;
COMMANDS["رتبتي"] = cmdMyRank; COMMANDS["رتبتى"] = cmdMyRank; COMMANDS["myrank"] = cmdMyRank; COMMANDS["rankme"] = cmdMyRank;

COMMANDS["اسئلة"] = cmdFaq;COMMANDS["اسئلة"] = cmdFaq;
COMMANDS["مواقيت"] = cmdPrayerTimes; COMMANDS["مواقيت_الصلاة"] = cmdPrayerTimes; COMMANDS["salat"] = cmdPrayerTimes; COMMANDS["prayer"] = cmdPrayerTimes;
COMMANDS["مدينتي"] = cmdCity; COMMANDS["المدينة"] = cmdCity; COMMANDS["city"] = cmdCity;
COMMANDS["تنبيه_الصلاة"] = cmdPrayerAlert; COMMANDS["تنبيه"] = cmdPrayerAlert;
COMMANDS["طقس"] = cmdWeather; COMMANDS["weather"] = cmdWeather;
COMMANDS["فكرني"] = cmdRemind; COMMANDS["ذكرني"] = cmdRemind; COMMANDS["remind"] = cmdRemind;
COMMANDS["تذكيراتي"] = cmdRemindList; COMMANDS["reminders"] = cmdRemindList;
COMMANDS["مذاكرة"] = cmdStudy; COMMANDS["بومودورو"] = cmdStudy; COMMANDS["study"] = cmdStudy; COMMANDS["pomo"] = cmdStudy;

function parseCommand(text) {
  const m = String(text || "").match(/^\/([^\s@]+)(?:@([^\s]+))?(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const raw = m[1].toLowerCase();
  let name = raw;
  let args = (m[3] || "").trim();
  const live = (n) => !!(COMMANDS[n] || n === "start" || n === "menu" || n === "help");
  // «/فك حظر» = «/فك_حظر»: نضم أول كلمة (أو كلمتين أو تلات) من الوسيط على اسم الأمر
  if (args) {
    const w = args.split(/\s+/);
    for (let n = Math.min(3, w.length); n >= 1; n--) {
      const joined = raw + "_" + w.slice(0, n).join("_");
      let found = null;
      for (const c of [joined, normAr(joined), normAr(joined).replace(/^ال/, "")]) {
        const hit = AR_ALIASES[c] || (live(c) ? c : null);
        if (hit && live(hit)) { found = hit; break; }
      }
      if (found) { name = found; args = w.slice(n).join(" ").trim(); break; }
    }
  }
  if (name === raw && AR_ALIASES[name]) name = AR_ALIASES[name];
  // نفس الأمر بأي شكل للهمزة/التاء المربوطة/الياء، وبـ«ال» التعريف، وبمسافة بدل الشرطة: /قرآن = /قران = /الطقس = /طقس
  if (!live(name)) {
    const base = normAr(name);
    const cands = [base, base.replace(/^ال/, ""), base.replace(/\s+/g, "_"), base.replace(/^ال/, "").replace(/\s+/g, "_")];
    for (const c of cands) {
      const hit = AR_ALIASES[c] || (live(c) ? c : null);
      if (hit && live(hit)) { name = hit; break; }
    }
  }
  return { name, args };
}

function privateMenu(env, tgId) {
  const rows = [];
  for (const s of SECTIONS) {
    if (!rows[s.row]) rows[s.row] = [];
    rows[s.row].push({ text: `${s.icon} ${s.label}`, callback_data: `s:${s.id}` });
  }
  const clean = rows.filter(Boolean);
  if (isOwner(env, tgId)) clean.push([{ text: "◆ لوحة التحكم", callback_data: "s:admin" }]);
  return clean;
}

function privateHome(env, firstName) {
  return [
    `◆ <b>${esc(title(env))}</b> ◆`,
    LINE,
    `أهلاً ${esc(firstName || "صاحبي")} 👋`,
    ``,
    `كل حاجة تحت بأزرار — من غير أوامر.`,
    LINE,
    `<i>تطوير: ${esc(DEV)}</i>`,
  ].join("\n");
}


/* ================= أوامر من غير سلاش ================= */
// تطبيع العربي: شيل التشكيل والتطويل، ووحّد الهمزات والتاء المربوطة والياء
const normAr = (x) => String(x == null ? "" : x)
  .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
  .replace(/[أإآٱ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
  .trim().toLowerCase();

let PLAIN_INDEX = null;
function plainIndex() {
  if (PLAIN_INDEX) return PLAIN_INDEX;
  const m = new Map();
  for (const k of Object.keys(COMMANDS)) if (/[\u0600-\u06FF]/.test(k)) m.set(normAr(k), k);
  for (const [k, v] of Object.entries(AR_ALIASES)) m.set(normAr(k), v);
  m.set(normAr("الاوامر"), "help"); m.set(normAr("اوامر"), "help");
  m.set(normAr("عن_البوت"), "about");
  PLAIN_INDEX = m;
  return m;
}

// أوامر بتاخد كلام بعدها (كتم 10m / قرآن الكهف / تنظيف 20)
const PLAIN_ARG = new Set(["تحدي","تحدى","كتم","تنظيف","قرآن","ايه","بحث_قران","ملف","رتبة","اقصى_حروف","اقصى_ايموجي","كلمات",
  "استمع","سمع","تلاوة","قراء","صراحة","استفتاء","ميلادي","مدينتي","المدينة","فكرني","ذكرني","city","remind","تنبيه","تنبيه_الصلاة","طقس","مذاكرة","بومودورو","study","pomo","حظ","حظي","حظك","استثمار","استثمر","هدية","هديه","هديتي","حول","تحويل","تبرع","مزاد","بيع","رهان","رصيد","ضبط_الرصيد","اضف","خصم","اضافه","اضافة"].map(normAr));

// كلمة عربية في أول الرسالة = نفس الأمر. مطابقة تامة على الكلمة الأولى، ومفيش أي تدخل في الكلام العادي.
function plainCommand(text) {
  const raw = String(text || "").trim().replace(/[؟?!.,،؛:]+$/g, "").trim();
  if (!raw || raw.startsWith("/")) return null;
  const parts = raw.split(/\s+/);
  const first = parts[0];
  if (!/^[\u0600-\u06FF_]+$/.test(first)) return null;
  const hit = plainIndex().get(normAr(first));
  if (!hit) return null;
  // أدوات الذكاء (لخص/ترجم/فكرة...) بتفضل بالسلاش أو بجملة عادية، عشان ما تتقفش من كلمة في الشات
  if (AI_TOOL_CMDS.has(hit)) return null;
  const rest = parts.slice(1).join(" ").trim();
  if (rest && !PLAIN_ARG.has(normAr(first))) return null;
  if (hit === "menu" || hit === "start" || hit === "help" || hit === "about") return rest ? null : { name: hit, args: "" };
  if (!COMMANDS[hit]) return null;
  return { name: hit, args: rest };
}

/* أي أمر فيه «_» بيتقبل بمسافة بدالها: «فك حظر» = «فك_حظر»، والشرطة شغالة زي ما هي */
let SPACE_CMD = null;
function spaceCmdIndex() {
  if (SPACE_CMD) return SPACE_CMD;
  const m = new Map();
  const add = (key, val) => {
    if (String(key).indexOf("_") < 0) return;
    const sp = String(key).split("_").map((w) => normAr(w).replace(/^ال/, "")).filter(Boolean).join(" ");
    if (sp && sp.indexOf(" ") > 0 && !m.has(sp)) m.set(sp, val);
  };
  const cmdLive = (n) => !!(COMMANDS[n] || AR_ALIASES[n] || n === "start" || n === "menu" || n === "help");
  for (const k of Object.keys(COMMANDS)) add(k, k);
  // الأسماء البديلة بتتحل بعد كده في plainIndex، فبنحتفظ بالاسم نفسه مش باللي بيشاور عليه
  for (const k of Object.keys(AR_ALIASES)) if (cmdLive(AR_ALIASES[k])) add(k, k);
  SPACE_CMD = m;
  return m;
}

// لو أول كلمتين/تلات من الرسالة = اسم أمر فيه «_» مكتوب بمسافة، نرجّع الرسالة بالشرطة عشان باقي التحليل يشتغل زي ما هو
function spaceFormFix(text) {
  const raw = String(text || "").trim().replace(/[؟?!.,،؛:]+$/g, "").trim();
  if (!raw || raw.startsWith("/")) return null;
  const words = raw.split(/\s+/);
  if (words.length < 2) return null;
  const idx = spaceCmdIndex();
  for (let n = Math.min(4, words.length); n >= 2; n--) {
    const head = words.slice(0, n).map((w) => normAr(w).replace(/^ال/, "")).join(" ");
    const hit = idx.get(head);
    if (hit) return [hit].concat(words.slice(n)).join(" ");
  }
  return null;
}

// مقارنة اسم أمر: بتتجاهل الهمزات/التاء/الياء وشيل «ال» التعريف من أي ناحية
function sameName(a, b) {
  const forms = (x) => {
    const n = normAr(x);
    const out = new Set([n]);
    const st = n.replace(/^ال/, "");
    if (st) out.add(st);
    return out;
  };
  const fa = forms(a), fb = forms(b);
  for (const x of fa) if (fb.has(x)) return true;
  return false;
}

// أوامر إدارة/حماية بتشتغل جوه الجروب بس (مش في الخاص)
const GROUP_ONLY = new Set(["قفل","فتح","اقفل","افتح","مسح","حذف","ترحيب","قوانين","انذار","انزار","كتم","طرد","رفع","تنزيل","ترقيه","ادمن","اعدادات","حمايه","تفعيل","تعطيل","ردود","منشور","تثبيت","الغاء","فحص","اذاعه","اعلان","مجموعه","اعضاء","دعوه","دعوات","تصفير","تصفيه","حظر","بان","قنوات","بوتات","اوتو","سبام"].map((x) => normAr(x).replace(/^ال/, "")));

async function handlePrivate(env, msg) {
  const text = (msg.text || "").trim();
  if (await cannedReply(env, msg).catch(() => false)) return;
  if (voiceOf(msg) && await handleVoice(env, msg)) return;
  if (photoOf(msg)) {
    const cap = String(msg.caption || msg.text || "").trim();
    if (/^\/نص|^\/ocr/.test(cap)) return cmdOcr(env, msg, "");
    if (/^\/اشرح|^\/حل/.test(cap)) return cmdExplain(env, msg, "");
    return send(env, msg.chat.id, `الذكاء متوقف — مش بقرا صور دلوقتي 🙏\nاكتب <code>اوامر</code> تشوف الأوامر.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  if (docOf(msg) && await handleDoc(env, msg)) return;
  // سؤال شغال في الخاص؟ أي رسالة تتحسب إجابة قبل أي أمر
  if (await wgInput(env, msg).catch(() => false)) return;
  const fixedText = spaceFormFix(text) || text;
  const pc = plainCommand(fixedText);
  const cmd = parseCommand(pc ? "/" + pc.name + (pc.args ? " " + pc.args : "") : fixedText);

  if (cmd) {
    if (cmd.name === "start" || cmd.name === "menu") {
      await touchUser(env, msg.from);
      return cmdMenu(env, msg);
    }
    if (cmd.name === "help") {
      await touchUser(env, msg.from);
      const staffHere = isOwner(env, msg.from.id) || await anyRank(env, msg.from.id);
      return send(env, msg.chat.id, staffHere ? HELP_MOD : HELP_USER);
    }
    if (cmd.name === "ai") {
      return cmdAi(env, msg, cmd.args);
    }
    if (cmd.name === "id") {
      return send(env, msg.chat.id, `<b>رقمك</b>\n<code>${msg.from.id}</code>`);
    }
    if (cmd.name === "about") {
      return send(env, msg.chat.id, [
        `<b>${esc(title(env))}</b>`, LINE,
        `نسخة <code>${VERSION}</code>`,
        `إدارة جروبات كاملة: عقوبات، إنذارات، قوانين، ترحيب، أوتوماتيك.`,
        LINE, `<i>تطوير: ${esc(DEV)}</i>`,
      ].join("\n"));
    }
    if (AI_TOOL_CMDS.has(cmd.name) && COMMANDS[cmd.name]) {
      await touchUser(env, msg.from);
      return COMMANDS[cmd.name](env, msg, cmd.args);
    }
    const PLAY = ["trivia","dice","rps","xo","guess","end","quran","ayah","qsearch","adhkar","tasbih","file","files",
      "ذاكرة","عجلة","عد_الايموجي","فلوسي","فلوسى","بنك","البنك","استثمار","استثمر","سرقه","سرقة","اسرق","شغل","اشتغل","حظي","حظ","كنز","هديتي","العاب","ألعاب","حسابي","حساب","تريفيا","اكس","حجر","نرد","خمن","عجلة","ذاكرة","عد_الايموجي","تحدي","بعثرة","اعلام","عواصم","حسبة","سباق","ايموجي","مشنقة","hang","تخمين","تحديات","سلسلة","ماكينة","سلة","سهام","كورة","عملة","صراحة","تفضل","عمري_ما","صندوق","يانصيب","سلسلة_كلمات","قصة_جروب",
      "تخيل","نص","حل","اشرح","wallet","top","shop","rank","ranks","بحث","search","تصدير","export","فاتني",
      "ماذا_فاتني","إعدادات_الذكاء","الخصوصية","privacy","يومي","daily",
      "استمع","سمع","تلاوة","قراء",
      "نكتة","فرفشة","فزورة","حزورة","مثل","امثال","أمثال",
      "مواقيت","مواقيت_الصلاة","salat","prayer","مدينتي","المدينة","city","تنبيه_الصلاة","تنبيه","طقس","weather",
      "فكرني","ذكرني","remind","تذكيراتي","reminders","مذاكرة","بومودورو","study","pomo",
      "رصيد","تصفير","رتبتي","رتبتى","myrank","rankme"];
    // المقارنة بعد تطبيع الهمزات/التاء/الياء وشيل «ال» التعريف: «الالعاب» = «الألعاب» = «العاب»
    const hit = Object.keys(COMMANDS).find((x) => sameName(x, cmd.name) && PLAY.some((p) => sameName(p, x)));
    if (hit) {
      await touchUser(env, msg.from);
      return COMMANDS[hit](env, msg, cmd.args);
    }
    if ([...GROUP_ONLY].some((g) => sameName(g, cmd.name))) {
      return send(env, msg.chat.id, "الأمر ده بيشتغل جوه الجروب — ضيفني في جروب وأنا أوريك.");
    }
    return send(env, msg.chat.id, `الأمر ده مش متاح هنا 🙂\n${LINE}\nاكتب <code>اوامر</code> تشوف اللي أقدر أعمله.`);
  }

  await touchUser(env, msg.from);
  // المالك: «رصيد 100000000000000» أو «تصفير» بيشتغلوا في الخاص كمان
  {
    const raw = (msg.text || "").trim();
    const bm = raw.match(/^(?:رصيد|تصفير|صفر)\s*(.*)$/);
    if (bm && isOwner(env, msg.from.id)) return cmdSetBal(env, msg, /^(تصفير|صفر)/.test(raw) ? "0" : bm[1]);
  }
  // لعبة شغالة في الخاص؟ كلامه بيروح للعبة الأول، والذكاء مش بيتدخل
  if (await gameInput(env, msg).catch(() => false)) return;
  const plain = (msg.text || "").trim();
  if (plain.length >= 2 && !plain.startsWith("/")) {
    const nm = normAr(plain).replace(/\s+/g, "_").replace(/^ال/, "");
    const P2 = new Set(["العاب","بنك","فلوسي","حسابي","يومي","صراحة","تفضل","عمري_ما","صندوق","يانصيب","تحدي","اكس","حجر","نرد","خمن","عجلة","ذاكرة","عد_الايموجي","تريفيا","بعثرة","اعلام","عواصم","حسبة","سباق","ماكينة","سلة","سهام","كورة","عملة","نكتة","فرفشة","فزورة","حزورة","مثل","امثال","مواقيت","طقس","تذكيراتي","ترتيب","متجر","نقاطي","استثمار","سرقه","شغل","حظ","كنز","هديتي"]);
    if (P2.has(nm)) {
      const k = Object.keys(COMMANDS).find((x) => normAr(x).replace(/_/g, "") === nm.replace(/_/g, ""));
      if (k) { await touchUser(env, msg.from); return COMMANDS[k](env, msg, ""); }
    }
    return cmdAi(env, msg, plain);
  }
  return send(env, msg.chat.id, privateHome(env, msg.from.first_name), privateMenu(env, msg.from.id));
}

/* ================= فلتر شتيمة محدد ================= */
/* استثناء واحد بس على قاعدة «مفيش حاجة أوتوماتيك»: طرد اللي بيقول كلمة من القايمة دي.
   كل القايمة هنا — عدّل من المكان ده وبس. مفيش كتم ولا تحذير ولا خصم نقاط ولا مسح رسالة. */
const SWEAR_KICK_WORDS = [
  "احا",
  "يعرص",
  "يخول",
  "يمتناك",
  "يا ابن المتناكة",
  "يا ابن الزانية",
  "يا ابن الشرموطة",
  "يا لبوه",
  "يا شرموطة",
  "يا عاهرة",
  "يا فاجر",
  // الصيغ المجردة (من غير «يا»)
  "متناكة",
  "ابن الكلب",
  "يا ابن الكلب",
  "شرموطة",
  "عاهرة",
  "لبوه",
  "فاجر",
];

// «يخول» ليها استخدام فصيح عادي: يخول له / يخول لك / يخول لنا / يخول لهم / يخول بـ
const SWEAR_SKIP_AFTER = { "يخول": "(?!\\s*(?:له|لك|لنا|لهم|ب))" };

// نفس الكلمات مكتوبة بحروف إنجليزي (فرانكو)
const SWEAR_KICK_FRANKO = [
  "sharmota", "sharmoota", "sharmota", "shrmota", "sharmota",
  "3ars", "3rs", "a7a", "ahaa",
  "khawal", "5awal", "khwl", "5wl",
  "metnak", "metnaak", "mtnak", "metnaka", "mtnaka",
  "labwa", "labwah", "lbwa",
  "fager", "fagir", "faager",
  "3ahra", "3ahira",
];

const swearNorm = (x) => String(x == null ? "" : x)
  .replace(/[\u064B-\u0652\u0670\u0640]/g, "")   // تشكيل ومد
  .replace(/[أإآٱ]/g, "ا")
  .replace(/ى/g, "ي")
  .replace(/ة/g, "ه")
  .replace(/ؤ/g, "و")
  .replace(/ئ/g, "ي")
  .replace(/(.)\1+/g, "$1")                        // ااااحا → احا
  .toLowerCase();

let SWEAR_RE = null;
let SWEAR_FRANKO_RE = null;

const frankoNorm = (x) => String(x == null ? "" : x)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, " ")
  .replace(/(.)\1+/g, "$1");

function swearFrankoRegex() {
  if (SWEAR_FRANKO_RE) return SWEAR_FRANKO_RE;
  SWEAR_FRANKO_RE = SWEAR_KICK_FRANKO.map((w) => {
    const n = frankoNorm(w).replace(/ /g, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp("(?<![a-z0-9])" + n + "(?![a-z0-9])");
  });
  return SWEAR_FRANKO_RE;
}

function swearRegex() {
  if (SWEAR_RE) return SWEAR_RE;
  SWEAR_RE = SWEAR_KICK_WORDS.map((w) => {
    const parts = swearNorm(w).split(/\s+/).filter(Boolean)
      .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const skip = SWEAR_SKIP_AFTER[swearNorm(w)] || "";
    // (?:ال)? عشان «الشرموطة» و«المتناكة» كمان
    return new RegExp("(?:^|[^\\p{L}])(?:ال)?" + parts.join("[\\s\\u0640_\\-]*") + skip + "(?![\\p{L}])", "u");
  });
  return SWEAR_RE;
}

function swearHit(text) {
  const t = swearNorm(text);
  if (t) for (const re of swearRegex()) if (re.test(t)) return re.source;
  const f = frankoNorm(text);
  if (f) for (const re of swearFrankoRegex()) if (re.test(f)) return re.source;
  return null;
}

/* قبل الطرد: موديل ذكي يحدد إذا كانت الرسالة شتيمة موجّهة لشخص ولا لأ.
   لو الموديل وقع أو مش متأكد: مفيش طرد (الأمان أهم). */
function parseSwearVerdict(out) {
  const t = swearNorm(String(out || "")).replace(/[`"'*_]/g, " ").trim();
  if (!t) return null;
  if (/مش شتيمه|ليست شتيمه|عادي|هزار|تعجب|مش موجه|مش موجهه|لا\b/.test(t)) return "ok";
  if (/شتيمه|سبه|قلة ادب/.test(t)) return "insult";
  if (/\bok\b/.test(t)) return "ok";
  if (/\binsult\b/.test(t)) return "insult";
  return null;
}

async function swearClassify(env, text) {
  const prompt = [
    "انت مصري وبتفهم العامية المصرية والشتيمة كويس.",
    "هتلاقي تحت رسالة مكتوبة في جروب تيليجرام.",
    "السؤال: هل الرسالة دي شتيمة موجّهة لشخص معيّن؟",
    "شتيمة موجّهة = سبّ حد بذاته، أو إهانة لشخص موجود في الكلام.",
    "مش شتيمة موجّهة: تعجّب، هزار بين أصحاب، ضحك، اقتباس، كلام عن الكلمة نفسها، أو كلام عام مش موجّه لحد.",
    "أمثلة:",
    "«احا» ← عادي",
    "«احا يا عم انت بتقول ايه 😂😂» ← عادي",
    "«احا انت بتعمل ايه يا حيوان» ← شتيمة",
    "«يا ابن الكلب» ← شتيمة",
    "«سلام عليكم» ← عادي",
    "«انت يا شرموطة ايه الوساخة دي» ← شتيمة",
    "«احنا بنتكلم عن الكلمة دي معناها ايه» ← عادي",
    "لو فيها ضحك أو هزار واضح (😂، هههه، يا عم، يا جدع) فهي عادي غالبًا.",
    "رد بكلمة واحدة بس، بالعربي: شتيمة — أو — عادي",
    "متكتبش أي حاجة تانية.",
    "",
    "الرسالة:",
    String(text || "").slice(0, 500),
  ].join("\n");
  const deadline = Date.now() + 9000;
  for (const id of ["q", "c", "g"]) {
    if (Date.now() >= deadline) break;
    const prov = AI_PROVIDERS.find((x) => x.id === id);
    if (!prov) continue;
    try {
      const out = await prov.fn(env, prompt, deadline);
      const v = parseSwearVerdict(out);
      if (v) return v;
    } catch (_) {}
  }
  return "unknown";
}

async function swearGuard(env, msg) {
  const text = [msg.text, msg.caption].filter(Boolean).join(" \n ");
  if (!text) return false;
  const hit = swearHit(text);
  if (!hit) return false;
  const from = msg.from || {};
  if (from.is_bot) return false;
  if (isOwner(env, from.id)) return false;
  // فحص الأدمنز بعد المطابقة بس، عشان مفيش نداء API في كل رسالة
  try { if (await isStaff(env, msg.chat.id, from.id)) return false; } catch (_) {}
  const verdict = await swearClassify(env, text).catch(() => "unknown");
  if (verdict !== "insult") {
    run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, msg.chat.id,
      "swear:skip " + from.id + " " + verdict).catch(() => {});
    return false;
  }
  try {
    await api(env, "banChatMember", { chat_id: msg.chat.id, user_id: from.id });
    await api(env, "unbanChatMember", { chat_id: msg.chat.id, user_id: from.id, only_if_banned: true });
  } catch (e) {
    run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, msg.chat.id,
      "swear:fail " + String((e && e.message) || e).slice(0, 120)).catch(() => {});
    return false;
  }
  run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, msg.chat.id, "swear:kick " + from.id).catch(() => {});
  return true;
}

/* هل الرسالة موجّهة للبوت نفسه؟ (منشن / رد على رسالته / عبر البوت)
   أي تصرف على كلام عادي مش موجّه للبوت ممنوع — محمد، 8 ديسمبر */
function botAddressed(env, msg) {
  const me = String(env.BOT_USERNAME || "MoFaragBot").toLowerCase();
  const txt = String(msg.text || msg.caption || "").toLowerCase();
  if (me && txt.includes("@" + me)) return true;
  const botId = String(env.BOT_ID || "9066409106");
  const rep = msg.reply_to_message;
  if (rep && rep.from && String(rep.from.id) === botId) return true;
  if (msg.via_bot && String(msg.via_bot.id) === botId) return true;
  return false;
}

/* ================= ردود جاهزة للكلام المتكرر ================= */
/* بتشتغل على رسالة قصيرة standalone بس (مش جوه كلام)، وفيه فاصل زمني لكل نوع
   عشان ما نغرقش الجروب بالردود. القايمة كلها هنا — عدّل من المكان ده. */
const CANNED_REPLIES = [
  { keys: ["سلام عليكم", "السلام عليكم", "سلام عليكم ورحمة الله", "السلام عليكم ورحمة الله وبركاته", "سلام عليكم ورحمه الله وبركاته"], reply: "وعليكم السلام ورحمة الله وبركاته 🌸", gap: 120 },
  { keys: ["صلي على النبي", "صلوا على النبي", "صلى على النبي", "اللهم صل على محمد", "اللهم صلي على محمد", "اللهم صل وسلم على نبينا محمد"], reply: "اللهم صلِّ وسلّم على سيدنا محمد ﷺ", gap: 180 },
  { keys: ["صباح الخير", "صباح الفل", "صباح النور"], reply: "صباح الفل والياسمين ☀️", gap: 300 },
  { keys: ["مساء الخير", "مساء الفل", "مساء النور"], reply: "مساء الفل والياسمين 🌙", gap: 300 },
  { keys: ["تصبح على خير", "تصبحوا على خير", "تصبح علي خير"], reply: "وأنت من أهله، تصبح على خير 🌙", gap: 300 },
  { keys: ["جزاك الله خيرا", "جزاكم الله خيرا", "جزاك الله خير"], reply: "وإياك يا رب، جزاك الله كل خير 🤍", gap: 300 },
  { keys: ["بارك الله فيك", "بارك الله فيكم"], reply: "وفيك بارك الله 🤍", gap: 300 },
  { keys: ["الحمد لله", "الحمدلله"], reply: "الحمد لله دائمًا وأبدًا 🤍", gap: 600 },
  { keys: ["سبحان الله"], reply: "سبحان الله وبحمده، سبحان الله العظيم", gap: 600 },
  { keys: ["استغفر الله", "استغفرالله"], reply: "أستغفر الله العظيم وأتوب إليه", gap: 600 },
  { keys: ["لا اله الا الله", "لا إله إلا الله"], reply: "لا إله إلا الله وحده لا شريك له، له الملك وله الحمد 🤍", gap: 600 },
  { keys: ["رمضان كريم", "رمضان مبارك"], reply: "رمضان كريم، تقبل الله منا ومنكم 🤲", gap: 600 },
  { keys: ["عيد مبارك", "كل سنة وانت طيب", "كل سنة وانتم طيبين", "عيد سعيد"], reply: "وأنت طيب، كل سنة وأنت بخير 🎉", gap: 600 },
  { keys: ["مبروك", "الف مبروك", "ألف مبروك"], reply: "الله يبارك فيك، عقبال كل حاجة حلوة 🎉", gap: 600 },
  { keys: ["بالتوفيق", "بالتوفيق للجميع"], reply: "وياك يا رب، ربنا يوفقك 🤍", gap: 300 },
  { keys: ["تسلم", "تسلم ايدك", "تسلم إيدك"], reply: "ربنا يخليك 🙏", gap: 600 },
];

function cannedKeyNorm(x) {
  return swearNorm(x).replace(/[^\p{L}\s]/gu, " ").replace(/\s+/g, " ").trim();
}

function cannedMatch(text) {
  const t = cannedKeyNorm(text);
  if (!t || t.length > 60) return null;
  for (const c of CANNED_REPLIES) {
    for (const k of c.keys) if (t === cannedKeyNorm(k)) return c;
  }
  return null;
}

async function cannedReply(env, msg) {
  const from = msg.from || {};
  if (from.is_bot || !msg.text) return false;
  const c = cannedMatch(msg.text);
  if (!c) return false;
  const key = `can:${msg.chat.id}:${cannedKeyNorm(c.keys[0])}`;
  const last = await kvGet(env, key).catch(() => null);
  const gapMs = (c.gap || 300) * 1000;
  if (last && Date.now() - Number(last.updated_at || 0) < gapMs) return true;
  await kvSet(env, key, "", Number((last && last.n) || 0) + 1).catch(() => {});
  await send(env, msg.chat.id, c.reply, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}

/* أمر من غير سلاش: مسموح لو الرسالة موجّهة للبوت، أو من أدمن وورا الأمر وسيط واضح
   (زي «حظر @user» أو «قفل 12 ساعة»). «قفل» لوحدها أو كلام عادي = مفيش أي حاجة. */
/* نفس فكرة plainCommand بس بتقبل وسيط واضح (منشن/آي دي/مدة) مع أي أمر */
function plainCommandLoose(text) {
  const raw = String(text || "").trim().replace(/[؟?!.,،؛:]+$/g, "").trim();
  if (!raw || raw.startsWith("/")) return null;
  const parts = raw.split(/\s+/);
  const first = parts[0];
  if (!/^[\u0600-\u06FF_]+$/.test(first)) return null;
  const hit = plainIndex().get(normAr(first));
  if (!hit || !COMMANDS[hit]) return null;
  const rest = parts.slice(1).join(" ").trim();
  if (!rest) return { name: hit, args: "" };
  if (!/^(@[A-Za-z0-9_]{3,32}|\d{4,}|\d{1,3}\s*(دقيقه|دقيقة|دقايق|ساعه|ساعة|ساعات|يوم|ايام|أيام))$/.test(rest)) return null;
  return { name: hit, args: rest };
}

function stripBotMention(env, text) {
  const me = String(env.BOT_USERNAME || "MoFaragBot");
  return String(text || "").replace(new RegExp("@" + me, "gi"), " ").replace(/\s+/g, " ").trim();
}

function strictPlainArg(text) {
  const parts = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return false;
  const rest = parts.slice(1).join(" ").trim();
  // أي رقم بأي عدد خانات (5 أو 50 أو 1000) وسيط واضح — عربي أو إنجليزي
  return /^(@[A-Za-z0-9_]{3,32}|\d+|\d{1,3}\s*(دقيقه|دقيقة|دقايق|ساعه|ساعة|ساعات|يوم|ايام|أيام))$/.test(A2E(rest));
}

async function handleGroup(env, msg) {
  if (await swearGuard(env, msg)) return;
  const chatId = msg.chat.id;
  if (await cannedReply(env, msg).catch(() => false)) return;
  const ADDRESSED = botAddressed(env, msg);
  const bareRaw = msg.text ? stripBotMention(env, msg.text) : "";
  // «فك حظر» = «فك_حظر»: أي أمر فيه شرطة سفلية بيتقبل بمسافة
  const bareText = bareRaw ? (spaceFormFix(bareRaw) || bareRaw) : "";
  const pc0 = bareText ? (plainCommand(bareText) || plainCommandLoose(bareText)) : null;
  // الرسالة كلها = اسم الأمر لوحده، أو اسم الأمر + وسيط واضح → تتنفذ من غير منشن
  const wholeCommand = !!pc0 && (bareText.split(/\s+/).filter(Boolean).length === 1 || strictPlainArg(bareText));
  // «حظر @user» من غير منشن = أمر كامل بوسيطه
  const PLAIN_OK = ADDRESSED || wholeCommand;
  const grp = await getGroup(env, chatId);
  await touchPerson(env, chatId, msg.from).catch(() => {});

  // مؤقتات: التحقق البشري والقفل المجدول بيتنفذوا مع أول حركة في الجروب
  await captchaSweep(env, chatId).catch(() => {});
  await closeSweep(env, chatId, grp).catch(() => {});
  // فتح/قفل الجروب بمؤقت: «افتح الجروب 12 ساعة» / «اقفل الجروب 12 ساعة»
  if (PLAIN_OK && msg.from && !msg.from.is_bot && msg.text) {
    const gtReq = groupTimerPhrase(msg.text);
    if (gtReq) return cmdGroupTimer(env, msg, gtReq);
  }

  // نداء بالاسم: «يا بوت …» = رد مباشر (والبوت ما بيردش على كل رسالة)
  if (msg.from && !msg.from.is_bot && msg.text) {
    const call = botCall(msg.text);
    if (call) return cmdBotCall(env, msg, call.rest);
  }

  // قفل رسائل الخدمة
  const serviceish = msg.pinned_message || msg.new_chat_title || msg.new_chat_photo || msg.delete_chat_photo ||
    msg.group_chat_created || msg.supergroup_chat_created || msg.channel_chat_created ||
    msg.left_chat_member || msg.new_chat_members;
  if (serviceish && grp.lock_service) {
    await del(env, chatId, msg.message_id).catch(() => {});
    if (msg.new_chat_members && msg.new_chat_members.length) {
      for (const u of msg.new_chat_members.slice(0, 3)) {
        if (u.is_bot) continue;
        if (grp.captcha) await startCaptcha(env, chatId, u, grp);
      }
    }
    return;
  }

  // عضو جديد
  if (msg.new_chat_members && msg.new_chat_members.length) {
    for (const u of msg.new_chat_members.slice(0, 3)) {
      if (u.is_bot) continue;
      if (grp.captcha) { await startCaptcha(env, chatId, u, grp); continue; }
      await welcomeNew(env, { from: u, chat: msg.chat }, grp);
    }
    return;
  }
  if (msg.text && !msg.text.startsWith("/") && await wgInput(env, msg).catch(() => false)) return;
  const pc = PLAIN_OK ? pc0 : null;
  const cmd = msg.text ? parseCommand(pc ? "/" + pc.name + (pc.args ? " " + pc.args : "") : msg.text) : null;

  if (cmd) {
    let fn = COMMANDS[cmd.name];
    if (!fn) { // آخر محاولة: طابق الاسم بعد توحيد الحروف وشيل الشرطات
      const k = Object.keys(COMMANDS).find((x) => normAr(x).replace(/_/g, "") === normAr(cmd.name).replace(/_/g, ""));
      if (k) { cmd.name = k; fn = COMMANDS[k]; }
    }
    if (fn) return fn(env, msg, cmd.args);
    if (cmd.name === "start" || cmd.name === "menu") return cmdMenu(env, msg);
    if (cmd.name === "help") {
      const staffHere = await isStaff(env, chatId, msg.from.id);
      return send(env, chatId, staffHere ? HELP_MOD : HELP_USER, [[{ text: "◀ المنيو", callback_data: "m:home" }]]);
    }
    return send(env, chatId, `الأمر ده مش موجود 🤷\n${LINE}\nاكتب <code>/الأوامر</code> تشوف كل اللي البوت بيعمله.`, [[{ text: "📋 الأوامر", callback_data: "m:help" }]], { reply_to_message_id: msg.message_id }).catch(() => {});
  }

  // أوامر تشغيل/إيقاف بالعربي: "قفل الجروب"، "قفل الشات 30 دقيقة"
  if (msg.text && !msg.text.startsWith("/")) {
    const tg2 = PLAIN_OK ? togglePhrase(msg.text) : null;
    if (tg2 && COMMANDS[tg2.cmd]) {
      const okStaff = await isStaff(env, chatId, msg.from.id);
      if (!okStaff) return send(env, chatId, `الأمر ده للأدمنز بس 🙂`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
      const synth = Object.assign({}, msg, { text: "/" + tg2.cmd + (tg2.args ? " " + tg2.args : "") });
      return COMMANDS[tg2.cmd](env, synth, tg2.args || "");
    }
  }

  // حذف بالجملة: "حذف 500 رسالة"
  if (msg.text && !msg.text.startsWith("/")) {
    const pi = PLAIN_OK ? purgeIntent(msg.text) : null;
    if (pi) {
      const staff = await isStaff(env, chatId, msg.from.id);
      if (!staff) return send(env, chatId, `الحذف بالجملة للأدمنز بس 🙂`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
      if (pi.count > 50 || pi.plain) {
        return send(env, chatId, [
          `🧹 هحذف <b>${pi.count}</b> رسالة من هنا ورايح.`,
          LINE,
          `تيليجرام بيمسح آخر 48 ساعة بس، والرسايل اللي البوت شافها. متأكد؟`,
        ].join("\n"), [[
          { text: `أيوه امسح ${pi.count}`, callback_data: `p:pg:go:${pi.count}` },
          { text: "لا بلاش", callback_data: "p:pg:no" },
        ]]).catch(() => {});
      }
      return cmdPurgeGo(env, chatId, msg.message_id, pi.count, msg.from.id, true);
    }
  }

  // أوامر عربية بالعامية: رد على العضو واكتب الفعل
  if (PLAIN_OK && msg.text && !msg.text.startsWith("/")) {
    const ph = adminPhrase(msg.text);
    if (ph) {
      const okStaff = await isStaff(env, chatId, msg.from.id);
      if (!okStaff) return send(env, chatId, `الأمر ده للأدمنز بس 🙂`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
      const phArgs = ph.args || "";
      const tgt = await adminTarget(env, msg, phArgs);
      if (tgt.err) return send(env, chatId, tgt.err, null, { reply_to_message_id: msg.message_id }).catch(() => {});
      if (ph.ambiguous) {
        const rows = ph.ambiguous.map((a) => [{ text: PHRASE_LABEL[a] || a, callback_data: `m:do:${a}:${tgt.id}` }]);
        return send(env, chatId, `قصدك إيه؟ اختار:`, rows, { reply_to_message_id: msg.message_id }).catch(() => {});
      }
      if (tgt.is_bot) return send(env, chatId, `مش هعمل ده في بوت 🙂`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
      const synth = Object.assign({}, msg, { text: "/" + ph.act + (phArgs ? " " + phArgs : "") });
      return COMMANDS[ph.act](env, synth, phArgs);
    }
  }

  // سؤال قرآن/أذكار بالعربي العادي
  const qi = ADDRESSED ? quranIntent(msg.text) : null;
  if (qi) {
    if (qi.kind === "ayah") return cmdAyah(env, msg, qi.ref);
    if (qi.kind === "quran") return cmdQuran(env, msg, qi.arg);
    if (qi.kind === "adhkar") return cmdAdhkar(env, msg, qi.arg);
  }

  // مكتبة الملفات: تسجيل + سؤال بالعربي
  if (pickFile(msg)) { await indexFile(env, msg).catch(() => {}); }
  else {
    const fi = ADDRESSED ? fileIntent(msg.text) : null;
    if (fi && fi.query) {
      const list = await fileSearch(env, chatId, fi.query).catch(() => []);
      if (list && list.length) {
        await sendFile(env, chatId, list[0], msg.message_id).catch(() => {});
        if (list.length > 1) {
          const kb = list.slice(1, 5).map((x) => [{ text: "📎 " + String(x.name).slice(0, 40), callback_data: `p:file:${x.id}` }]);
          await send(env, chatId, `فيه كمان ${list.length - 1} ملف قريب — اختار:`, kb).catch(() => {});
        }
        return;
      }
    }
  }

  // لعبة تخمين الرقم بتقرا الأرقام قبل أي حاجة
  if (msg.text && /^\d{1,3}$/.test(msg.text.trim())) {
    const g = await gameGet(env, chatId);
    if (g && g.kind === "guess") return guessStep(env, msg, g);
  }

  if (Math.random() < 0.1) await dataSweep(env).catch(() => {});
  await logMsg(env, msg).catch(() => {});

  if (await fireTrigger(env, msg)) return;

  // صور وصوت وملفات
  const rep = msg.reply_to_message;
  if (voiceOf(msg) && (msg.chat.type === "private" || (rep && rep.from && String(rep.from.id) === String(env.BOT_ID || "9066409106")))) {
    if (await handleVoice(env, msg)) return;
  }
  const cap = String(msg.caption || "").trim();
  if (photoOf(msg) && (cap === "ما هذا" || cap === "ما هذا؟" || cap === "اشرح" || cap === "/اشرح")) {
    return visionAnswer(env, msg, photoOf(msg), "اشرح اللي في الصورة بالتفصيل وبالعامية المصرية: إيه اللي فيها، ولو فيها نص اقرأه.");
  }
  if (docOf(msg) && (await handleDoc(env, msg))) return;

  // نية واضحة من كلام عادي (ارسم/لخص/ترجم...) من غير أمر
  if (msg.text && !msg.text.startsWith("/")) {
    const agNL = await aiGroupGet(env, chatId).catch(() => null);
    if (ADDRESSED && agNL && agNL.enabled && await nlRoute(env, msg, msg.text).catch(() => false)) return;
  }

  // المنشن أو الرد على رسالة البوت = سؤال للذكاء
  const me = String(env.BOT_USERNAME || "MoFaragBot").toLowerCase();
  const txt = msg.text || "";
  const mentioned = txt.toLowerCase().includes("@" + me);
  const repliedToMe = !!(msg.reply_to_message && msg.reply_to_message.from &&
    String(msg.reply_to_message.from.id) === String(env.BOT_ID || "9066409106"));
  if (mentioned || repliedToMe) {
    const ag = await aiGroupGet(env, chatId);
    if (!ag.enabled) return;
    const clean = txt.replace(new RegExp("@" + me, "gi"), "").trim();
    if (clean) return cmdAi(env, msg, clean);
  }

  if (msg.chat.title && grp && grp.title !== msg.chat.title) {
    await setGroup(env, chatId, "title", msg.chat.title).catch(() => {});
  }

  if (await egChatter(env, msg, grp).catch(() => false)) return;
  if (await autoTranslate(env, msg).catch(() => false)) return;
}

async function handleCallback(env, cb) {
  const data = cb.data || "";
  const chatId = cb.message.chat.id;
  const msgId = cb.message.message_id;
  const tgId = cb.from.id;
  const isGroupChat = cb.message.chat.type === "group" || cb.message.chat.type === "supergroup";

  if (data === "s:home") {
    await answerCb(env, cb.id);
    if (isGroupChat) {
      const grp = await getGroup(env, chatId);
      return edit(env, chatId, msgId, panelText(env, grp, cb.message.chat.title), panelKeyboard(grp));
    }
    return edit(env, chatId, msgId, privateHome(env, cb.from.first_name), privateMenu(env, tgId));
  }

  if (data.startsWith("m:")) {
    return cbMenu(env, cb, chatId, msgId, tgId, data.split(":"));
  }

  if (data.startsWith("bk:") || data === "s:books" || data === "m:s:books") {
    return answerCb(env, cb.id, "القسم ده اتشال من البوت");
  }

  if (data.startsWith("p:")) {
    return cbPlay(env, cb, chatId, msgId, tgId, data);
  }

  if (data.startsWith("g:")) {
    const grp = await getGroup(env, chatId);
    const action = data.slice(2);

    if (!isOwner(env, tgId)) {
      const m = await memberOf(env, chatId, tgId);
      if (!canRestrict(m)) return answerCb(env, cb.id, "الأمر ده للأدمن بس");
    }

    if (action === "antilink" || action === "antiflood") {
      return answerCb(env, cb.id, "الميزة دي اتشالت — البوت مش بيتصرف تلقائي");
    }
    else if (action === "welcome") await setGroup(env, chatId, "welcome_on", grp.welcome_on ? 0 : 1);
    else if (action === "wl") {
      const next = (grp.warn_limit || 3) >= 5 ? 2 : (grp.warn_limit || 3) + 1;
      await setGroup(env, chatId, "warn_limit", next);
    } else if (action === "wa") {
      return answerCb(env, cb.id, "مفيش عقوبة تلقائية — الإنذارات بتتسجل بس");
    }
    const fresh = await getGroup(env, chatId);
    await answerCb(env, cb.id, "اتغير");
    return edit(env, chatId, msgId, panelText(env, fresh, cb.message.chat.title), panelKeyboard(fresh));
  }

  if (data.startsWith("s:")) {
    const id = data.slice(2);
    await answerCb(env, cb.id);
    if (id === "mod") return edit(env, chatId, msgId, HELP_MOD, [[{ text: "◀ رجوع", callback_data: "s:home" }]]);
    if (id === "locks") {
      if (!isGroupChat) return edit(env, chatId, msgId, "الأقفال بتتظبط جوه الجروب.", [[{ text: "◀ رجوع", callback_data: "s:home" }]]);
      return edit(env, chatId, msgId, locksText(), [[{ text: "◀ رجوع", callback_data: "s:settings" }]]);
    }
    if (id === "settings") {
      if (isGroupChat) {
        const grp = await getGroup(env, chatId);
        return edit(env, chatId, msgId, panelText(env, grp, cb.message.chat.title), panelKeyboard(grp));
      }
      return edit(env, chatId, msgId, "إعدادات الجروب بتظهر جوه الجروب. ضيفني وارفعني أدمن.", [[{ text: "◀ رجوع", callback_data: "s:home" }]]);
    }
    if (id === "channels" || id === "channels:refresh") {
      if (id === "channels:refresh") {
        const chs = await qa(env, `SELECT cid FROM yt_channels WHERE active = 1 AND cid != ''`).catch(() => []);
        for (const ch of chs) await run(env, `DELETE FROM xkv WHERE k = ?`, "ytc:" + ch.cid).catch(() => {});
      }
      const p = await ytPanel(env);
      return edit(env, chatId, msgId, p.text, p.kb);
    }
    if (id === "fun") {
      const c = funCard();
      return edit(env, chatId, msgId, c.text, c.kb);
    }
    if (id === "stats") {
      const u = await q1(env, `SELECT msg_count, created_at FROM users WHERE tg_id = ?`, tgId);
      return edit(env, chatId, msgId, [
        `<b>إحصائياتك</b>`, LINE,
        `الرسايل: <b>${(u && u.msg_count) || 0}</b>`,
        `من أول زيارة: <code>${(u && u.created_at) ? esc(String(u.created_at).slice(0, 10)) : "—"}</code>`,
        LINE, `<i>تطوير: ${DEV}</i>`,
      ].join("\n"), [[{ text: "◀ رجوع", callback_data: "s:home" }]]);
    }
    if (id === "about") {
      return edit(env, chatId, msgId, [
        `<b>${esc(title(env))}</b>`, LINE,
        `نسخة <code>${VERSION}</code>`,
        `شغال على Cloudflare، مفيش سيرفر بيقف ومفيش نوم.`,
        LINE, `<i>تطوير: ${esc(DEV)}</i>`,
      ].join("\n"), [[{ text: "◀ رجوع", callback_data: "s:home" }]]);
    }
    if (id === "admin" && isOwner(env, tgId)) {
      const g = await q1(env, `SELECT COUNT(*) AS c FROM groups`);
      const u = await q1(env, `SELECT COUNT(*) AS c FROM users`);
      return edit(env, chatId, msgId, [
        `<b>لوحة التحكم</b>`, LINE,
        `الجروبات: <b>${(g && g.c) || 0}</b>`,
        `المستخدمين: <b>${(u && u.c) || 0}</b>`,
        `نسخة البوت: <code>${VERSION}</code>`,
        LINE,
      ].join("\n"), [[{ text: "◀ رجوع", callback_data: "s:home" }]]);
    }
    return edit(env, chatId, msgId, privateHome(env, cb.from.first_name), privateMenu(env, tgId));
  }

  return answerCb(env, cb.id);
}


/* ================= الأوامر العربية والمنيو ================= */

const AR_ALIASES = {
  "اقفال":"lock","قفل":"close","فتح":"open","نقاطي":"wallet","محفظتي":"wallet",
  "الترتيب":"top","ترتيب":"top","الرتبة":"rank","رتبة":"rank","الرتب":"ranks","رتب":"ranks",
  "متجر":"shop","تريفيا":"trivia","نرد":"dice","حجر":"rps","اكس":"xo","خمن":"guess",
  "انهاء":"end","قران":"quran","ايه":"ayah","اذكار":"adhkar","سبحة":"tasbih","ملف":"file",
  "ملفات":"files","حماية":"protection","كلمات":"badwords","قوانين":"rules","وضع":"setrules",
  "ترحيب":"welcome","اعدادات":"settings","مساعدة":"help","بداية":"start","معلومات":"info",
  "المشرفين":"admins","حظر":"ban","فك_الحظر":"unban","كتم":"mute","انذار":"warn","تحذير":"warn",
  "تثبيت":"pin","مسح":"del","طرد":"kick","ترقية":"promote","تنزيل":"demote","قائمة":"menu",
  "منيو":"menu","انذارات":"warns","تقرير":"report",
  "تلخيص":"لخص","ترجمة":"ترجم","تدقيق":"دقق","صياغه":"صياغة","سيره":"سيرة","قصه":"قصة",
  "مقابله":"مقابلة","تحدي":"duel","تحدى":"duel","تحديات":"duels","انسحاب":"forfeit","انسحب":"forfeit","اقتراحات":"اقترح","مقارنه":"قارن","افكار":"فكرة",
  // أوامر إدارية بالعربي
  "فك_الحظر":"unban","فك_حظر":"unban","شيل_الحظر":"unban","الغاء_الحظر":"unban","الغاء_حظر":"unban","رفع_الحظر":"unban","فك_الكتم":"unmute","فك_كتم":"unmute","شيل_الكتم":"unmute","الغاء_الكتم":"unmute","مسح_انذار":"unwarn","تصفير_الانذارات":"resetwarns",
  "الغاء_التثبيت":"unpin","فك_التثبيت":"unpin","فك_تثبيت":"unpin","شيل_التثبيت":"unpin","الغاء_تثبيت":"unpin","تنظيف":"purge","وضع_القوانين":"setrules","ايدي":"id","معلومات_عضو":"info",
  "اقصى_حروف":"maxchars","اقصى_ايموجي":"maxemoji","وضع_الترحيب":"setwelcome","تحقق":"captcha",
  "مضاد_التخريب":"antinuke","حد_الانذارات":"warnlimit","اجراء_الانذار":"warnaction",
  "بحث_قران":"qsearch","رد_تلقائي":"trigger","الردود":"triggers","مسح_رد":"deltrigger",
  // مرادفات عربية شائعة (بأشكال الكتابة المختلفة) — 8 ديسمبر
  "بان":"ban","بلوك":"ban","حجب":"ban","اطرد":"kick","كيك":"kick","طرده":"kick",
  "ميوت":"mute","اسكت":"mute","اسكته":"mute","كتمه":"mute","كتم_العضو":"mute",
  "فك_كتم":"unmute","شيل_كتم":"unmute","الغاء_كتم":"unmute","رفع_الكتم":"unmute","الغاء_الكتم":"unmute",
  "شيل_حظر":"unban","رفع_حظر":"unban","فك_البان":"unban","الغاء_البان":"unban",
  "انزار":"warn","اندار":"warn","ورن":"warn","تحذيرات":"warns","انزارات":"warns","الانذارات":"warns",
  "مسح_تحذير":"unwarn","شيل_انذار":"unwarn","شيل_تحذير":"unwarn","الغاء_انذار":"unwarn",
  "تصفير_التحذيرات":"resetwarns","مسح_كل_الانذارات":"resetwarns","تصفير_انذارات":"resetwarns",
  "ترقيه":"promote","رفع_ادمن":"promote","ترقيه_مشرف":"promote","ترقية_مشرف":"promote",
  "انزال":"demote","شيل_مشرف":"demote","تنزيل_مشرف":"demote","الغاء_الادمن":"demote",
  "ثبت":"pin","ثبت_الرساله":"pin","تثبيت_الرساله":"pin",
  "شيل_تثبيت":"unpin","الغاء_تثبيت_الرساله":"unpin",
  "حذف":"del","امسح":"del","امسح_الرساله":"del","شيل_الرساله":"del",
  "تصفيه":"purge","مسح_بالجمله":"purge",
  "قوانين_الجروب":"rules","القوانين":"rules",
  "ادمنز":"admins","الادمنز":"admins","الادمنه":"admins","المشرفون":"admins",
  "معلوماتي":"info","ايديهاتي":"id",
  "المحظورين_مني":"banned","المحظورين_كلهم":"banned","لستة_المحظورين":"banned",
  "ضيف_عضو":"addmember","اضف_عضو":"addmember","دعوه_للعضو":"addmember",
  "مهام":"report","تقرير_عضو":"report",
  "الأوامر":"help","الاوامر":"help","أوامر":"help","اوامر":"help","الاوامر_كلها":"help",
};

async function anyRank(env, tgId) {
  const r = await q1(env, `SELECT rank FROM ranks WHERE tg_id = ? LIMIT 1`, tgId).catch(() => null);
  return !!(r && r.rank);
}

/* ================= قنوات يوتيوب (خلاصة RSS مجانية) ================= */
const YT_SEED = [
  { id: "polyglot", name: "Polyglot Pro", cid: "UCLc0hl-jeYvJomaYPgZrLxw", active: 1, sort: 1 },
  { id: "islamic",  name: "حكايات إسلامية", cid: "UCEuz41xpUgXRYJp3p-IXEog", active: 0, sort: 2 },
];
function ytDec(t) {
  return String(t || "")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&").trim();
}
async function ytInit(env) {
  await run(env, `CREATE TABLE IF NOT EXISTS yt_channels (id TEXT PRIMARY KEY, name TEXT, cid TEXT, active INTEGER DEFAULT 1, sort INTEGER DEFAULT 0, added_at INTEGER)`);
  const seeded = await kvGet(env, "yt:seeded").catch(() => null);
  if (seeded && seeded.v) return;
  const n = await q1(env, `SELECT count(*) AS c FROM yt_channels`).catch(() => null);
  if (n && Number(n.c) === 0) {
    for (const c of YT_SEED) await run(env, `INSERT INTO yt_channels (id, name, cid, active, sort, added_at) VALUES (?, ?, ?, ?, ?, ?)`, c.id, c.name, c.cid, c.active, c.sort, Date.now()).catch(() => {});
  }
  await kvSet(env, "yt:seeded", "1", 0).catch(() => {});
}
async function ytFeed(env, cid) {
  const r = await withTimeout(fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(cid)}`, { headers: { "user-agent": "Mozilla/5.0 (compatible; InstinctBot/1.0)", accept: "application/xml,text/xml,*/*" } }), 12000);
  if (!r.ok) throw new Error("feed " + r.status);
  const xml = await r.text();
  const chan = ytDec((xml.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
  const videos = [];
  const re = /<entry>([\s\S]*?)<\/entry>/g; let m;
  while ((m = re.exec(xml)) && videos.length < 6) {
    const e = m[1];
    const vid = (e.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1] || "";
    const t = ytDec((e.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "");
    const pub = (e.match(/<published>([^<]+)<\/published>/) || [])[1] || "";
    if (vid) videos.push({ vid, title: t, pub });
  }
  return { chan, videos };
}
async function ytGet(env, cid, maxAgeMs) {
  const key = "ytc:" + cid;
  const c = await kvGet(env, key).catch(() => null);
  let f = null; try { f = c && c.v ? JSON.parse(c.v) : null; } catch (_) {}
  if (f && Date.now() - (f.at || 0) < (maxAgeMs || 300000)) return f;
  try {
    const g = await ytFeed(env, cid);
    const fresh = { at: Date.now(), chan: g.chan, videos: g.videos };
    await kvSet(env, key, JSON.stringify(fresh), 0).catch(() => {});
    return fresh;
  } catch (e) {
    if (f) return f;
    throw e;
  }
}
function ytClean(t, chanName) {
  let x = String(t || "").trim();
  if (chanName) {
    const esc2 = String(chanName).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    x = x.replace(new RegExp("\\s*[|\u2013-]\\s*" + esc2 + "\\s*$", "i"), "").trim();
  }
  return x || String(t || "");
}
function ytShort(t, n) {
  const x = String(t || "").trim();
  if (x.length <= n) return x;
  const cut = x.slice(0, n);
  const sp = cut.lastIndexOf(" ");
  return (sp > n * 0.55 ? cut.slice(0, sp) : cut).trim() + "\u2026";
}
async function ytPanel(env) {
  await ytInit(env);
  const chs = await qa(env, `SELECT * FROM yt_channels ORDER BY sort, id`).catch(() => []);
  const lines = ["📺 <b>القنوات</b>", LINE, "<i>كل فيديو جديد بينزل هنا لوحده.</i>"];
  const kb = [];
  if (!chs.length) return { text: "📺 <b>القنوات</b>\n" + LINE + "\n<i>مفيش قنوات مربوطة دلوقتي.</i>", kb: [[{ text: "◀ رجوع", callback_data: "s:home" }]] };
  for (const ch of chs) {
    if (!ch.active) { lines.push("", `• <b>${esc(ch.name)}</b> — <i>قريبًا</i>`); continue; }
    if (!ch.cid) { lines.push("", `• <b>${esc(ch.name)}</b> — <i>مستنية اللينك</i>`); continue; }
    let f = null;
    try { f = await ytGet(env, ch.cid); } catch (_) { lines.push("", `• <b>${esc(ch.name)}</b> — <i>مش قادر أجيب الفيديوهات دلوقتي</i>`); continue; }
    const vids = (f.videos || []).slice(0, 3);
    lines.push("", `<b>${esc(ch.name)}</b>`);
    if (!vids.length) { lines.push("<i>لسه مفيش فيديوهات منشورة</i>"); continue; }
    for (const v of vids) {
      const t = ytClean(v.title, ch.name);
      lines.push(`▸ ${esc(t.slice(0, 90))}`);
      kb.push([{ text: "▶️ " + ytShort(t, 36), url: `https://youtu.be/${v.vid}` }]);
    }
  }
  kb.push([{ text: "🔄 تحديث", callback_data: "s:channels:refresh" }, { text: "◀ رجوع", callback_data: "s:home" }]);
  return { text: lines.join("\n"), kb };
}
async function ytCron(env) {
  await ytInit(env);
  const chs = await qa(env, `SELECT * FROM yt_channels WHERE active = 1 AND cid != ''`).catch(() => []);
  for (const ch of chs) {
    const key = "ytc:" + ch.cid;
    const c = await kvGet(env, key).catch(() => null);
    let old = null; try { old = c && c.v ? JSON.parse(c.v) : null; } catch (_) {}
    if (old && Date.now() - (old.at || 0) < 5 * 60000) continue;
    let g = null;
    try { g = await ytFeed(env, ch.cid); } catch (_) { continue; }
    await kvSet(env, key, JSON.stringify({ at: Date.now(), chan: g.chan, videos: g.videos }), 0).catch(() => {});
    if (!old) continue;
    const seen = new Set((old.videos || []).map((v) => v.vid));
    const fresh = (g.videos || []).filter((v) => !seen.has(v.vid));
    for (const v of fresh.slice(0, 3)) {
      const msg = `📺 <b>فيديو جديد</b> — ${esc(ch.name)}\n${esc(v.title)}\nhttps://youtu.be/${v.vid}`;
      for (const admin of String(env.ADMIN_IDS || "").split(",").map((x) => Number(x.trim())).filter(Boolean)) {
        await send(env, admin, msg).catch(() => {});
      }
    }
  }
}

function menuKb(staff) {
  const rows = [
    [{ text: "📖 القرآن الكريم", callback_data: "m:s:quran" }, { text: "🎮 الألعاب", callback_data: "m:s:games" }],
    [{ text: "💰 النقاط والترتيب", callback_data: "m:s:points" }, { text: "🤖 الذكاء الاصطناعي", callback_data: "m:s:ai" }],
    [{ text: "🧰 الأدوات", callback_data: "m:s:tools" }],
    [{ text: "📺 القنوات", callback_data: "s:channels" }],
  ];
  if (staff) rows.push([{ text: "🛡 الإدارة والحماية", callback_data: "m:s:admin" }]);
  rows.push([{ text: "📋 الأوامر", callback_data: "m:help" }, { text: "🔒 الخصوصية", callback_data: "m:priv" }, { text: "ℹ️ عن البوت", callback_data: "m:s:about" }]);
  return rows;
}

const MENU_SECTIONS = {
  quran: { title: "القرآن الكريم", icon: "📖", rows: [
    [{ text: "🎧 استماع لقارئ", callback_data: "p:rq" }, { text: "📖 نص السورة", callback_data: "m:c:quran" }],
    [{ text: "🤲 الأذكار", callback_data: "m:c:adhkar" }, { text: "📿 السبحة", callback_data: "m:c:tasbih" }],
    [{ text: "🔎 آية معينة", callback_data: "m:c:quran" }],
  ] },
  games: { title: "الألعاب", icon: "🎮", rows: [
    [{ text: "🎯 تريفيا", callback_data: "m:c:trivia" }, { text: "🔢 خمّن الرقم", callback_data: "m:c:guess" }],
    [{ text: "🎲 نرد", callback_data: "m:c:dice" }, { text: "✊ حجر ورقة مقص", callback_data: "m:c:rps" }],
    [{ text: "❌ إكس أو", callback_data: "m:c:xo" }, { text: "⏹ إنهاء اللعبة", callback_data: "m:c:end" }],
    [{ text: "⚔️ تحدي عضو", callback_data: "m:c:duel" }, { text: "🏅 ترتيب التحديات", callback_data: "m:c:duels" }],
    [{ text: "🏆 بطولة", callback_data: "p:tr:m" }],
  ] },
  points: { title: "النقاط والترتيب", icon: "💰", rows: [
    [{ text: "👛 محفظتي", callback_data: "m:c:wallet" }, { text: "🏆 الترتيب", callback_data: "m:c:top" }],
    [{ text: "🛍 المتجر", callback_data: "m:c:shop" }],
  ] },
  ai: { title: "الذكاء الاصطناعي", icon: "🤖", rows: [
    [{ text: "💬 اسألني حاجة", callback_data: "m:ai:go" }, { text: "🎛 لوحة الذكاء", callback_data: "p:ai:panel" }],
    [{ text: "🎭 الشخصية", callback_data: "p:ai:persona" }, { text: "🧽 امسح الذاكرة", callback_data: "p:ai:clear" }],
    [{ text: "📊 حدّي اليومي", callback_data: "p:ai:quota" }, { text: "📌 ماذا فاتني", callback_data: "m:c:فاتني" }],
    [{ text: "🎨 تخيّل صورة", callback_data: "m:c:تخيل" }, { text: "📄 تصدير المحادثة", callback_data: "m:c:تصدير" }],
  ] },
  tools: { title: "الأدوات", icon: "🧰", rows: [
    [{ text: "📖 القرآن", callback_data: "m:c:quran" }, { text: "🤲 الأذكار", callback_data: "m:c:adhkar" }],
    [{ text: "📿 السبحة", callback_data: "m:c:tasbih" }, { text: "📎 مكتبة الملفات", callback_data: "m:c:files" }],
    [{ text: "🕌 مواقيت الصلاة", callback_data: "m:c:salat" }, { text: "⏰ فكّرني", callback_data: "m:c:remind" }],
    [{ text: "🍅 مؤقت مذاكرة", callback_data: "m:c:study" }],
    [{ text: "🌤 الطقس", callback_data: "m:c:weather" }, { text: "🆔 رقمي", callback_data: "m:c:id" }],
  ] },
  admin: { title: "الإدارة والحماية", icon: "🛡", rows: [
    [{ text: "🛡 الأقفال", callback_data: "m:a:locks" }, { text: "🚫 الكلمات الممنوعة", callback_data: "m:a:badwords" }],
    [{ text: "🏅 الرتب", callback_data: "m:a:ranks" }, { text: "⚙️ إعدادات الجروب", callback_data: "m:a:settings" }],
    [{ text: "🔒 قفل الجروب", callback_data: "m:a:close" }, { text: "🔓 فتح الجروب", callback_data: "m:a:open" }],
  ] },
  about: { title: "عن البوت", icon: "ℹ️", rows: [] },
};

function menuHomeText(env, isGroup, firstName) {
  const who = firstName ? `، ${esc(firstName)}` : "";
  return [
    `◆ <b>${esc(title(env))}</b> ◆`,
    `───────────────`,
    isGroup
      ? `أهلاً${who} 👋 كل حاجة بأزرار تحت.`
      : `أهلاً${who} 👋 مساعدك في الجروبات — ألعاب، نقاط، ذكاء، وأدوات.`,
    ``,
    `🎮 العب · 💰 اجمع نقاط · 😄 فرفشة`,
    `⌨️ أو اكتب الكلمة لوحدها من غير سلاش`,
    `🛡 الإدارة للأدمنز جوه الجروب`,
  ].join("\n");
}

async function menuStaff(env, chatId, tgId, isGroup) {
  if (isGroup) return await isStaff(env, chatId, tgId);
  return isOwner(env, tgId) || await anyRank(env, tgId);
}

function privacyText(env) {
  return [
    `🔒 <b>الخصوصية في ${esc(title(env))}</b>`,
    `───────────────`,
    `<b>بيتخزن إيه؟</b>`,
    `• كلام الجروبات: <b>مقفول افتراضيًا</b>. لو الأدمن شغّل «تسجيل الرسايل»، بيتخزن نص الرسالة واسم صاحبها <b>36 ساعة وبس</b>، عشان أمر «ماذا فاتني».`,
    `• محادثات الذكاء: آخر 8 رسايل بينك وبين البوت، تخصك لوحدك، وبتتمسح بعد <b>30 يوم</b> أو لما تضغط «امسح الذاكرة».`,
    `• الألعاب والنقاط والإنذارات: أسماء وأرقام، مفيش كلام.`,
    ``,
    `<b>بيطلع بره البوت؟</b>`,
    `• سؤالك للذكاء الاصطناعي بيتبعت لمزوّد الذكاء عشان يرد عليك — من غير كلام حد تاني.`,
    `• «ماذا فاتني» بيبعت آخر رسايل الجروب للمزوّد وقت ما حد يستخدمه، عشان كده هو <b>مقفول</b> لحد ما الأدمن يشغّله.`,
    `• الترجمة التلقائية والفلتر الذكي: مقفولين افتراضيًا، ولما يتشغّلوا بيتبعت نص الرسالة للمزوّد.`,
    ``,
    `<b>مين بيشوف؟</b>`,
    `• «تصدير المحادثة» بيطلّع محادثتك انت بس. مفيش عضو يقدر يقرا محادثة غيره.`,
    ``,
    `<b>تقفله إزاي؟</b>`,
    `الأدمن: الإدارة والحماية ← إعدادات الجروب ← تسجيل الرسايل (اقفله).`,
    `أي حد: <code>/الخصوصية</code> في أي وقت.`,
    `───────────────`,
    `<i>مفيش بيع بيانات ولا إعلانات.</i>`,
  ].join("\n");
}

async function cmdPrivacy(env, msg) {
  return send(env, msg.chat.id, privacyText(env), null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

function homeKb(isGroup, staff) {
  return menuKb(staff);
}

async function cmdMenu(env, msg) {
  const isGroup = msg.chat.type !== "private";
  const staff = await menuStaff(env, msg.chat.id, msg.from.id, isGroup);
  return send(env, msg.chat.id, menuHomeText(env, isGroup, msg.from.first_name), homeKb(isGroup, staff));
}

async function runAsCommand(env, cb, chatId, name, args) {
  const fn = COMMANDS[name];
  if (!fn) return;
  const msg = { message_id: cb.message && cb.message.message_id, from: cb.from, chat: cb.message.chat,
    date: Math.floor(Date.now() / 1000), text: "/" + name + (args ? " " + args : "") };
  return fn(env, msg, args || "");
}

async function cbMenu(env, cb, chatId, msgId, tgId, parts) {
  const kind = parts[1], val = parts[2];
  const isGroup = cb.message.chat.type !== "private";
  const staff = await menuStaff(env, chatId, tgId, isGroup);
  await answerCb(env, cb.id);
  const back = [[{ text: "◀ رجوع", callback_data: "m:home" }]];

  if (kind === "home") return edit(env, chatId, msgId, menuHomeText(env, isGroup, cb.from.first_name), homeKb(isGroup, staff));
  if (kind === "help") {
    return edit(env, chatId, msgId, staff ? HELP_MOD : HELP_USER,
      [[{ text: "◀ رجوع", callback_data: "m:home" }]]);
  }

  if (kind === "priv") return edit(env, chatId, msgId, privacyText(env), back);

  if (kind === "s") {
    const sec = MENU_SECTIONS[val];
    if (!sec) return;
    if (val === "admin" && !staff) return edit(env, chatId, msgId, `القسم ده للأدمنز بس.`, menuKb(false));
    if (val === "about") {
      return edit(env, chatId, msgId, [
        `<b>${esc(title(env))}</b>`, LINE,
        `نسخة <code>${VERSION}</code>`,
        `إدارة جروبات كاملة: حماية، عقوبات، ألعاب، نقاط، ذكاء اصطناعي، قرآن وأذكار، مكتبة ملفات.`,
        LINE, `<i>تطوير: ${DEV}</i>`,
      ].join("\n"), back);
    }
    return edit(env, chatId, msgId, [`${sec.icon} <b>${sec.title}</b>`, LINE, `اختار:`].join("\n"), [...sec.rows, ...back]);
  }

  if (kind === "ai") {
    const msg = { message_id: cb.message.message_id, from: cb.from, chat: cb.message.chat, date: Math.floor(Date.now() / 1000), text: "/ai" };
    return cmdAi(env, msg, "عرّفني بنفسك في سطر");
  }

  if (kind === "c") {
    const ok = ["trivia","guess","dice","rps","xo","duel","duels","بطولة","end","wallet","top","shop","quran","adhkar","tasbih","files","id",
      "فاتني","تخيل","تصدير","بحث","salat","remind","weather","study","مواقيت","تذكيراتي","طقس","مذاكرة"];
    if (ok.includes(val)) return runAsCommand(env, cb, chatId, val);
    return;
  }

  if (kind === "a") {
    if (!isGroup) return edit(env, chatId, msgId, `الأوامر دي بتشتغل جوه الجروب. ضيفني وارفعني أدمن.`, back);
    if (!staff) return edit(env, chatId, msgId, `القسم ده للأدمنز بس.`, back);
    const map = { locks: "lock", badwords: "badwords", ranks: "ranks", settings: "settings", close: "close", open: "open" };
    if (map[val]) return runAsCommand(env, cb, chatId, map[val]);
    return;
  }

  if (kind === "do") {
    const act = val, uid = Number(parts[3]);
    if (!isGroup || !staff || !uid) return;
    if (!COMMANDS[act]) return;
    const msg = { message_id: cb.message.message_id, from: cb.from, chat: cb.message.chat,
      date: Math.floor(Date.now() / 1000), text: "/" + act,
      reply_to_message: { message_id: cb.message.message_id, from: { id: uid }, chat: cb.message.chat } };
    return COMMANDS[act](env, msg, "");
  }
}


/* ================= الحذف بالجملة ================= */

const PURGE_BATCH = 35;          // حد آمن تحت سقف الطلبات في النسخة المجانية
const PURGE_MAX = 1000;
const PURGE_PAUSE_MS = 300;      // تهدئة بين المجموعات عشان تيليجرام ما يزعّلناش
const PURGE_CHUNK = 7;           // 7 حذف مع بعض ≈ 23 في الثانية، تحت حد تيليجرام

const AR_DIGIT_MAP = { "٠": "0", "١": "1", "٢": "2", "٣": "3", "٤": "4", "٥": "5", "٦": "6", "٧": "7", "٨": "8", "٩": "9", "۰": "0", "۱": "1", "۲": "2", "۳": "3", "۴": "4", "۵": "5", "۶": "6", "۷": "7", "۸": "8", "۹": "9" };

const AR_NUM_WORDS = {
  "عشره": 10, "عشرين": 20, "تلاتين": 30, "ثلاثين": 30, "اربعين": 40, "أربعين": 40, "خمسين": 50,
  "ستين": 60, "سبعين": 70, "تمانين": 80, "ثمانين": 80, "تسعين": 90,
  "ميه": 100, "مية": 100, "مئه": 100, "مئه": 100, "مئتين": 200, "ميتين": 200,
  "تلتميه": 300, "تلتمية": 300, "ربعميه": 400, "ربعمية": 400,
  "خمسميه": 500, "خمسمية": 500, "خمسمايه": 500, "خمسمائة": 500,
  "ستميه": 600, "ستميه": 600, "سبعميه": 700, "تمنميه": 800, "تسعميه": 900, "الف": 1000, "ألف": 1000,
};

function purgeDigits(s) {
  return String(s || "").replace(/[٠-٩۰-۹]/g, (d) => AR_DIGIT_MAP[d] || d);
}

function purgeIntent(text) {
  const raw = purgeDigits(String(text || ""));
  const n = phraseNorm(raw);
  if (!n) return null;
  const words = n.split(" ");
  if (words.length > 4) return null;
  const verb = words[0];
  if (!["احذف", "حذف", "امسح", "مسح", "مسحلي", "نضف", "شيل"].includes(verb)) return null;
  const hasNoun = words.some((w) => ["رساله", "رسايل", "رسائل", "رسله", "messages"].includes(w));
  let count = null;
  for (const w of words.slice(1)) {
    if (/^\d+$/.test(w)) { count = Number(w); break; }
    if (AR_NUM_WORDS[w]) { count = AR_NUM_WORDS[w]; break; }
  }
  if (count === null && !hasNoun) return { count: 20, plain: true };  // "مسح" لوحدها: نسأل الأول
  if (count === null) count = 20;                // الافتراضي
  count = Math.max(1, Math.min(PURGE_MAX, count));
  return { count, plain: false };
}

async function apiTry(env, method, payload) {
  try { await api(env, method, payload); return "ok"; } catch (e) {
    const d = String((e && e.message) || "");
    if (/429|Too Many Requests|retry after/i.test(d)) return "429";
    return "fail";
  }
}

async function purgeStart(env, msg, count) {
  const chatId = msg.chat.id;
  const job = await q1(env, `INSERT INTO purge_jobs (chat_id, next_id, remaining, deleted, failed, status, by_id, created_at)
    VALUES (?, ?, ?, 0, 0, 'running', ?, ?) RETURNING id`,
    chatId, msg.message_id, count, msg.from.id, Date.now()).catch(() => null);
  let id = job && job.id;
  if (!id) {
    const row = await q1(env, `SELECT max(id) id FROM purge_jobs WHERE chat_id = ?`, chatId);
    id = row && row.id;
  }
  return id;
}

async function purgeRun(env, jobId, origin) {
  const job = await q1(env, `SELECT * FROM purge_jobs WHERE id = ?`, jobId);
  if (!job || job.status !== "running") return;
  const batch = Math.min(PURGE_BATCH, Number(job.remaining));
  let deleted = 0, failed = 0, cursor = Number(job.next_id);
  const ids = [];
  for (let i = 0; i < batch; i++) {
    const mid = cursor - 1;
    if (mid <= 0) break;
    cursor = mid;
    ids.push(mid);
  }
  // مجموعات صغيرة متوازية: أسرع من واحدة واحدة، وأهدى من 35 مرة واحدة
  for (let i = 0; i < ids.length; i += PURGE_CHUNK) {
    const slice = ids.slice(i, i + PURGE_CHUNK);
    const res = await Promise.all(slice.map((mid) =>
      apiTry(env, "deleteMessage", { chat_id: job.chat_id, message_id: mid })));
    for (const r of res) {
      if (r === "ok") deleted++;
      else if (r === "429") { failed++; }
      else failed++;
    }
    if (res.includes("429")) await new Promise((r) => setTimeout(r, 1200));
    else await new Promise((r) => setTimeout(r, PURGE_PAUSE_MS));
  }
  const remaining = Math.max(0, Number(job.remaining) - batch);
  const totalDeleted = Number(job.deleted) + deleted;
  const totalFailed = Number(job.failed) + failed;
  if (remaining <= 0) {
    await run(env, `UPDATE purge_jobs SET status = 'done', next_id = ?, remaining = 0, deleted = ?, failed = ?, finished_at = ? WHERE id = ?`,
      cursor, totalDeleted, totalFailed, Date.now(), jobId);
    await send(env, job.chat_id, [
      `🧹 <b>خلصت</b>`,
      LINE,
      `اتمسح <b>${totalDeleted}</b> رسالة.`,
      totalFailed ? `فيه ${totalFailed} رسالة تيليجرام رفض يمسحها (أقدم من 48 ساعة أو مش موجودة).` : ``,
    ].filter(Boolean).join("\n")).catch(() => {});
    return;
  }
  await run(env, `UPDATE purge_jobs SET next_id = ?, remaining = ?, deleted = ?, failed = ? WHERE id = ?`,
    cursor, remaining, totalDeleted, totalFailed, jobId);
  // نكمّل في نداء جديد: كل نداء ليه سقف طلبات لوحده
  const next = `${origin}/purge/tick?job=${jobId}&k=${encodeURIComponent(env.WEBHOOK_SECRET || "")}`;
  const p = fetch(next, { method: "POST" }).catch(() => {});
  if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(p);
  else await p;
}

async function cmdPurgeGo(env, chatId, msgId, count, fromId, staffOk) {
  if (!staffOk) return edit(env, chatId, msgId, `الحذف بالجملة للأدمنز بس.`);
  const b = await botCan(env, chatId, "delete");
  if (!b.ok) return edit(env, chatId, msgId, b.why);
  const jobId = await purgeStart(env, { chat: { id: chatId }, message_id: msgId, from: { id: fromId } }, count);
  if (!jobId) return edit(env, chatId, msgId, `مش قادر أبدأ الحذف دلوقتي، جرّب تاني.`);
  await edit(env, chatId, msgId, `🧹 بمسح <b>${count}</b> رسالة... هستغرق أقل من دقيقة.`);
  const origin = env.__origin || "";
  const p = purgeRun(env, jobId, origin);
  if (env.__ctx && env.__ctx.waitUntil) env.__ctx.waitUntil(p);
  else await p;
}


/* ---------- أوامر تشغيل/إيقاف بالعربي من غير رد ---------- */

const TOGGLE_PHRASES = [
  { cmd: "close", words: ["قفل الجروب", "اقفل الجروب", "قفل الدردشه", "قفل الشات", "اقفل الشات", "غلق الجروب", "قفل", "اقفل"] },
  { cmd: "open", words: ["فتح الجروب", "افتح الجروب", "فتح الدردشه", "فتح الشات", "افتح الشات", "فتح", "افتح"] },
  { cmd: "lock", words: ["الاقفال", "اقفال", "الاقفال", "لوك"] },
  { cmd: "badwords", words: ["الكلمات الممنوعه", "كلمات ممنوعه", "الممنوعه"] },
  { cmd: "warns", words: ["التحذيرات", "الانذارات", "الانذارات"] },
  { cmd: "ranks", words: ["الرتب", "رتب"] },
  { cmd: "settings", words: ["الاعدادات", "اعدادات"] },
  { cmd: "rules", words: ["القوانين", "قوانين"] },
];

const UNIT_MIN = { "دقيقه": 1, "دقايق": 1, "دقائق": 1, "ساعه": 60, "ساعات": 60, "يوم": 1440, "ايام": 1440 };

function parseMinutes(words) {
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    let n = null;
    if (/^\d+$/.test(w)) n = Number(w);
    else if (AR_NUM_WORDS[w]) n = AR_NUM_WORDS[w];
    if (n === null) continue;
    const unit = UNIT_MIN[words[i + 1]] || 1;
    return n * unit;
  }
  return null;
}

function togglePhrase(text) {
  const raw = purgeDigits(String(text || ""));
  const n = phraseNorm(raw);
  if (!n) return null;
  const words = n.split(" ");
  if (words.length > 4) return null;
  for (const t of TOGGLE_PHRASES) {
    for (const w of t.words) {
      const wn = phraseNorm(w);
      if (n === wn) return { cmd: t.cmd, args: "" };
      if (n.startsWith(wn + " ")) {
        const rest = words.slice(wn.split(" ").length);
        const mins = parseMinutes(rest);
        const okRest = rest.every((x) => /^\d+$/.test(x) || UNIT_MIN[x] || ["دقيقه", "دقايق", "دقائق"].includes(x));
        if (mins !== null && okRest) return { cmd: t.cmd, args: String(mins) };
      }
    }
  }
  return null;
}

/* ---------- راوتر الأوامر العربية بالعامية ---------- */

const PHRASE_LABEL = {
  promote: "رفع مشرف", pin: "تثبيت", demote: "تنزيل مشرف", unpin: "إلغاء التثبيت", del: "مسح الرسالة",
};

const PHRASES = [
  ["kick", ["طرد","اطرد","اطرده","طرده","برا"]],
  ["mute", ["كتم","اكتم","اكتمه","اسكت","اسكته"]],
  ["unmute", ["فك الكتم","الغاء الكتم","اتكلم"]],
  ["ban", ["حظر","احظر","باند","احظره","حظره"]],
  ["unban", ["فك الحظر","الغاء الحظر"]],
  ["promote", ["رفع مشرف","رفع ادمن","ارفع مشرف","ارفع ادمن","خليه مشرف","خليه ادمن","ترقيه"]],
  ["demote", ["تنزيل مشرف","تنزيل ادمن","سحب الادمن","اسحب الادمن","شيل الاشراف","شيل الادمن","انزل مشرف","عزل","شيله مشرف"]],
  ["warn", ["تحذير","انذار","حذر","حذره"]],
  ["del", ["امسح","امسح الرساله","مسح الرساله"]],
  ["pin", ["ثبت","تثبيت","ثبت الرساله"]],
  ["unpin", ["الغاء التثبيت","شيل التثبيت"]],
];

const PHRASE_AMBIG = [
  ["رفع", ["promote", "pin"]],
  ["تنزيل", ["demote", "unpin"]],
  ["شيل", ["demote", "del", "unpin"]],
];

function phraseNorm(text) {
  return arNorm(String(text || ""))
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function adminPhrase(text) {
  const n = phraseNorm(text);
  if (!n) return null;
  const rawWords = String(text || "").trim().split(/\s+/).filter(Boolean);
  if (rawWords.length > 5) return null;
  for (const [act, list] of PHRASES) {
    for (const p of list) {
      const pn = phraseNorm(p);
      if (!pn) continue;
      if (n === pn) return { act, args: "" };
      if (n.startsWith(pn + " ")) {
        const rest = rawWords.slice(pn.split(" ").length).join(" ").trim();
        if (rest && /^(\d{4,}|@[A-Za-z][A-Za-z0-9_]{2,31}|[A-Za-z][A-Za-z0-9_]{3,31}|\d+[smhd])(\s+\d+[smhd])?$/i.test(rest))
          return { act, args: rest };
      }
    }
  }
  for (const [word, opts] of PHRASE_AMBIG) {
    if (phraseNorm(word) === n) return { ambiguous: opts };
  }
  return null;
}


/* ================= الفرفشة المصرية ================= */
const EG_JOKES = [
  "واحد راح للدكتور قاله: يا دكتور أنا بحس إني بقيت دجاجة. قاله: وده من إمتى؟ قاله: من وأنا كتكوت.",
  "واحد دخل مطعم قاله: عندكم فراخ؟ قاله: أيوه. قاله: طيب هات واحدة تشوف صحابها.",
  "قالوا للغبي: لو معاك عشرين جنيه وخدت منهم عشرة يبقى فاضل كام؟ قال: عشرين. قالوا: ليه؟ قال: أصلهم مش معايا.",
  "واحد بيقول لصاحبه: عملت رجيم وشيلت ٥ كيلو. قاله: منين؟ قاله: من شنطة السوبر ماركت.",
  "الأب: إنت ليه راسب في الرياضة؟ الابن: أصل المدرس بيقول لي اجري، وأنا بجري في دماغي.",
  "واحد اشترى كتاب اسمه «إزاي تبقى غني»، دفعه بالتقسيط.",
  "المدرس: ليه جاي متأخر؟ التلميذ: أصل الطريق كان مكتوب عليه ممنوع المرور، فأنا استنيت.",
  "واحد قال لمراته: أنا هعمل حاجة كبيرة النهاردة. قالتله: إيه هي؟ قالها: هغسل الأطباق.",
  "واحد دخل على الدكتور قاله: يا دكتور أنا بنسى كل حاجة. قاله: من إمتى؟ قاله: من إمتى إيه؟",
  "الأم: إنت سرحان في إيه؟ الابن: في حاجة مهمة. الأم: زي إيه؟ الابن: مش فاكر.",
  "واحد بيقول لصاحبه: أنا مش بفهم في الطبخ. قاله: طيب بتاكل إزاي؟ قاله: بالراحة.",
  "واحد بيشتكي: كل ما أفتح الكتاب أنام. قاله صاحبه: جرب تقرا وانت واقف. قال: جربت، نمت على الأرض.",
  "المدرس: إعراب «أكل الولد التفاحة»؟ التلميذ: الولد جعان.",
  "واحد بيقول لصاحبه: أنا بقيت رياضي. قاله: بتلعب إيه؟ قاله: بتابع.",
  "واحد ركب تاكسي قاله: خدني أسرع طريق. السواق مشي في الاتجاه المعاكس. قاله: ليه؟ قاله: أهو مفيش زحمة.",
  "الأب: خدت كام في الامتحان؟ الابن: ٥ من ١٠. الأب: ليه؟ الابن: أصل النص التاني كان صعب.",
  "واحد بيقول: أنا بعرف أقرا أفكار الناس. قاله صاحبه: طيب أنا بفكر في إيه؟ قاله: بفكر إنك بتكدب.",
  "قالوا للغبي: إيه أحلى حاجة في الشتا؟ قال: الغطا. قالوا: وإيه أوحش حاجة؟ قال: إن الغطا بيصحى قبلك.",
  "واحد راح يشتري نظارة قاله: عايز نظارة شمس. البائع: وإيه تاني؟ قاله: وعايز الشمس لوحدها.",
  "المدرس: ليه واقف يا واد؟ التلميذ: أصل حضرتك قلت «قوموا».",
  "واحد بيقول لصاحبه: أنا عندي ذاكرة حديد. قاله: طيب فاكر اسمي؟ قاله: أيوه… بعدين.",
  "الأم: كل الأكل ده لوحدك؟ الابن: لأ، أنا واخد معايا حاجة أشربها.",
  "واحد بيشتكي للدكتور: أنا بحلم إني بشتغل. الدكتور: ده كويس. قاله: المشكلة إني بصحى تعبان من الشغل.",
  "واحد قال لصاحبه: أنا هبدأ رياضة من بكرة. صاحبه قاله: وده كلام إمتى؟ قاله: من بكرة.",
  "قالوا للغبي: إنت بتحب البحر ولا الجبل؟ قال: بحب الطريق اللي بينهم.",
  "المدرس: إنت ليه بتنام في الحصة؟ التلميذ: عشان أحلم بالإجازة.",
  "واحد بيقول: أنا مش بخاف من حاجة. قاله صاحبه: طيب إطلع السطوح. قاله: لأ، أنا بخاف من السلالم بس.",
  "واحد دخل البنك قاله: عايز أفتح حساب. قاله الموظف: معاك كام؟ قاله: أنا جاي أفتح حساب مش أفتح قلبي.",
  "الأب: إيه اللي في جيبك؟ الابن: إيدي.",
  "واحد بيقول لصاحبه: أنا محتاج إجازة. قاله: من إيه؟ قاله: من التفكير في الإجازة.",
  "قالوا للغبي: إيه أطول حاجة في البيت؟ قال: الكلام.",
  "واحد راح للدكتور النفسي قاله: أنا بحس إني مش موجود. الدكتور قاله: طيب اللي جاي ده مين؟ قاله: أنا اللي مش موجود.",
  "واحد بيقول لصاحبه: أنا بعمل كل حاجة بإيديّا. قاله: طيب اعمل لي شاي. قاله: أيوه بس أنا أقصد بعمل المشاكل.",
  "الأم: يابني إنت ليه بتاكل بسرعة كده؟ الابن: أصل الأكل بيبرد وأنا مش بحب البرد.",
  "واحد جاب ميزان جديد ووقف عليه، الميزان قاله: ياللا سلامة.",
  "واحد بيقول لصاحبه: أنا هشتري عربية. قاله: معاك فلوس؟ قاله: لأ، بس أنا هشتري واحدة صغيرة أوي.",
];

const EG_RIDDLES = [
  { q: "حاجة كل ما تاخد منها بتزيد. إيه هي؟", a: "الحفرة" },
  { q: "عندها سنان ومش بتعض. إيه هي؟", a: "المشط" },
  { q: "بيمشي معاك، ولو وقفت بيقف. إيه هو؟", a: "الظل" },
  { q: "عنده أوراق ومش شجرة. إيه هو؟", a: "الكتاب" },
  { q: "بيشرب مية وبيتكلم. إيه هو؟", a: "القلم" },
  { q: "بيطير من غير جناح وبيصبّ من غير عين. إيه هو؟", a: "السحاب" },
  { q: "بيبان في الليل ومحدش يقدر يلمسه. إيه هو؟", a: "النجوم" },
  { q: "كل ما اشتعل صغر. إيه هو؟", a: "الشمعة" },
  { q: "بيرد عليك وبيقول نفس كلامك. إيه هو؟", a: "الصدى" },
  { q: "بيجري ومش بيلهث، وبياخد من عمرك ومش بيرجع. إيه هو؟", a: "الوقت" },
  { q: "كل ما تقرب منه يبعد. إيه هو؟", a: "الأفق" },
  { q: "بيدخل المية ومبيتبلش. إيه هو؟", a: "النور" },
  { q: "كل ما تدي منه بيزيد. إيه هو؟", a: "العلم" },
  { q: "بيتكلم كل لغات الدنيا ومش فاهم حاجة. إيه هو؟", a: "التليفون" },
  { q: "له بيت وملهوش سقف، وبيشيل بيته على ضهره. إيه هو؟", a: "الحلزون" },
  { q: "بيبيض ومش طير، وبيتصنع منه حلويات. إيه هو؟", a: "اللبن" },
];

const EG_PROVERBS = [
  { p: "اللي استحوا ماتوا", m: "يعني اللي بيستحي يطلب حقه بيضيع حقه." },
  { p: "القرش الأبيض لليوم الأسود", m: "يعني وفّر النهاردة لليوم اللي هتحتاجه فيه." },
  { p: "اللي على راسه بطحه يحسس عليها", m: "يعني اللي عنده غلطة بيلاقي نفسه بيتكلم عنها الأول." },
  { p: "الجمل ما يشوفش حدبة نفسه", m: "يعني بنشوف عيوب الناس ومش بنشوف عيوبنا." },
  { p: "إن غاب القط العب يا فار", m: "يعني لو الرقيب مش موجود الناس بتعمل اللي هي عايزاه." },
  { p: "الطيور على أشكالها تقع", m: "يعني كل واحد بيميل للي شبهه." },
  { p: "ادّي العيش لخبازه", m: "يعني سيب الشغل لأهله اللي بيفهموا فيه." },
  { p: "العجلة من الشيطان", m: "يعني الاستعجال بيجيب غلط." },
  { p: "الصبر مفتاح الفرج", m: "يعني الصبر بيفتح الباب في الآخر." },
  { p: "اللي فات مات", m: "يعني متفضلش عايش في الماضي." },
  { p: "إيد واحدة ما تصقفش", m: "يعني لازم تعاون، محدش بيعمل حاجة لوحده." },
  { p: "اللي يخاف من العفريت يطلعله", m: "يعني الخوف نفسه هو اللي بيجيب اللي بتخاف منه." },
  { p: "القرد في عين أمه غزال", m: "يعني كل واحد شايف اللي بتاعه أحلى من الكل." },
  { p: "بكرة في المشمش", m: "يعني وعد مش هيحصل، أو حاجة مؤجلة للأبد." },
  { p: "على قد لحافك مد رجليك", m: "يعني متصرفش أكتر من اللي معاك." },
  { p: "ابن الوز عوام", m: "يعني الولد بيطلع على أصله." },
  { p: "ضربني وبكى وسبقني واشتكى", m: "يعني اللي يغلط فيك وبعدين يعمل نفسه المظلوم." },
  { p: "المال السايب يعلم السرقة", m: "يعني اللي تسيبه مفتوح، حد هياخده." },
  { p: "كل تأخيرة فيها خيرة", m: "يعني اللي بيتأخر بييجي في الوقت الصح." },
  { p: "القرد بيتشطر في عين أمه", m: "يعني الأم شايفة ابنها أحسن واحد في الدنيا." },
];

const EG_CHAT_RAW = {
  "آه": ["آه يا صاحبي، سامعك 👂", "آه؟ قول كمل، أنا معاك 😄", "آه دي كلمة كبيرة عندنا 😄"],
  "إيوه": ["إيوه يا معلم، كمل 👍", "إيوه كده، تمام 👌"],
  "تمام": ["تمام التمام ✨", "تمام يا باشا 👌", "تمام، كمل كلامك 😄"],
  "ماشي": ["ماشي يا معلم، أنا وراك 🫡", "ماشي، بس بالراحة علينا 😄"],
  "خلاص": ["خلاص كده، صفا 💚", "خلاص يا صاحبي، متزعلش 🤝"],
  "طيب": ["طيب يا سيدي، قول 😌", "طيب، بس قولي إيه الحكاية 😄"],
  "حاضر": ["حاضر يا باشا 🫡", "حاضر، من عيني 👌"],
  "بص": ["بص أنا سامعك 👀", "بص يا معلم، قول الحكاية 😄"],
  "يسطا": ["أيوه يا يسطا، قول 🫡", "يسطا أنا موجود، اتفضل 😄"],
  "يا جماعة": ["أنا هنا يا جماعة 👋", "جماعة إيه الحلاوة دي 😄"],
  "صباح الخير": ["صباح الفل والياسمين ☀️", "صباح النور والسرور ☀️"],
  "مساء الخير": ["مساء الفل 🌙", "مساء الجمال ده كله 🌙"],
  "الحمد لله": ["الحمد لله دايماً 🤍", "الحمد لله على كل حال 🤍"],
  "تصبح على خير": ["وانت من أهله يا غالي 🌙", "تصبح على خير، أحلام سعيدة 🌙"],
  "شكرا": ["العفو يا صاحبي 🤝", "ولا يهمك، ده واجب 💚"],
  "مبروك": ["مبروك عليك يا معلم 🎉", "مبروك يا باشا، تستاهل 🎉"],
  "بجد": ["بجد والله 😄", "بجد، مش بهزر معاك 👌"],
  "تعبان": ["سلامتك يا غالي، ارتاح شوية 🤍", "ماتتعبش نفسك، خد نفس 🤍"],
  "جعان": ["روح كُل يا معلم قبل ما الكلام يطول 😄", "كُل وارجع، أنا مستنيك 🍽"],
  "سلام": ["سلام يا صاحبي، في رعاية الله 🤝", "سلام، مستنيين رجوعك 👋"],
  "ايه ده": ["ده إيه؟ ده أنا 😄", "ده حاجة حلوة، أكيد 😄"],
  "يارب": ["يارب 🤍", "آمين يا رب 🤍"],
};

const EG_CHATTY_COOLDOWN = 90; // ثانية بين كل رد ورد في نفس الجروب
let EG_CHAT_MAP = null;
function egChatMap() {
  if (EG_CHAT_MAP) return EG_CHAT_MAP;
  EG_CHAT_MAP = {};
  for (const k of Object.keys(EG_CHAT_RAW)) EG_CHAT_MAP[phraseNorm(k)] = EG_CHAT_RAW[k];
  return EG_CHAT_MAP;
}
const egPick = (a) => a[Math.floor(Math.random() * a.length)];
const egBack = [[{ text: "◀ رجوع", callback_data: "s:fun" }]];

function jokeCard() {
  return { text: [`😄 <b>نكتة مصرية</b>`, LINE, esc(egPick(EG_JOKES))].join("\n"),
    kb: [[{ text: "😄 كمان واحدة", callback_data: "p:joke" }]].concat(egBack) };
}
function riddleCard(idx) {
  const n = EG_RIDDLES.length;
  const i = (idx === null || idx === undefined || isNaN(Number(idx))) ? Math.floor(Math.random() * n) : (Number(idx) % n);
  const r = EG_RIDDLES[i];
  return { text: [`🧩 <b>فزورة</b>`, LINE, esc(r.q), ``, `<i>فكر شوية… وبعدين شوف الحل.</i>`].join("\n"),
    kb: [[{ text: "👀 شوف الحل", callback_data: "p:fzr:" + i }], [{ text: "🧩 فزورة تانية", callback_data: "p:fzr:new" }]].concat(egBack) };
}
function riddleAnswerCard(idx) {
  const n = EG_RIDDLES.length;
  const r = EG_RIDDLES[(Number(idx) || 0) % n];
  return { text: [`🧩 <b>فزورة</b>`, LINE, esc(r.q), ``, `✅ الحل: <b>${esc(r.a)}</b>`].join("\n"),
    kb: [[{ text: "🧩 فزورة تانية", callback_data: "p:fzr:new" }]].concat(egBack) };
}
function proverbCard() {
  const pv = egPick(EG_PROVERBS);
  return { text: [`📜 <b>مثل مصري</b>`, LINE, `<b>${esc(pv.p)}</b>`, ``, `<i>${esc(pv.m)}</i>`].join("\n"),
    kb: [[{ text: "📜 مثل تاني", callback_data: "p:msl" }]].concat(egBack) };
}
function funCard() {
  return {
    text: [`😄 <b>فرفشة مصرية</b>`, LINE, `نكت وفزازير وأمثال — من غير نت ومن غير حساب.`, ``,
      `اختار اللي يعجبك 👇`].join("\n"),
    kb: [[{ text: "😄 نكتة", callback_data: "p:joke" }], [{ text: "🧩 فزورة", callback_data: "p:fzr:new" }],
      [{ text: "📜 مثل مصري", callback_data: "p:msl" }], [{ text: "◀ رجوع", callback_data: "s:home" }]],
  };
}

async function cmdJoke(env, msg) {
  const c = jokeCard();
  return send(env, msg.chat.id, c.text, c.kb, { reply_to_message_id: msg.message_id }).catch(() => {});
}
async function cmdRiddle(env, msg) {
  const c = riddleCard(null);
  return send(env, msg.chat.id, c.text, c.kb, { reply_to_message_id: msg.message_id }).catch(() => {});
}
async function cmdProverb(env, msg) {
  const c = proverbCard();
  return send(env, msg.chat.id, c.text, c.kb, { reply_to_message_id: msg.message_id }).catch(() => {});
}
async function cmdFun(env, msg) {
  const c = funCard();
  return send(env, msg.chat.id, c.text, c.kb, { reply_to_message_id: msg.message_id }).catch(() => {});
}

async function cmdChatty(env, msg) {
  if (msg.chat.type === "private") return send(env, msg.chat.id, `الأمر ده جوه الجروب بس 🙂`);
  const ok = await isStaff(env, msg.chat.id, msg.from.id);
  if (!ok) return send(env, msg.chat.id, `الأمر ده للأدمنز بس 🙂`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const grp = await getGroup(env, msg.chat.id);
  const on = Number(grp.chatty) === 0 ? 1 : 0;
  await setGroup(env, msg.chat.id, "chatty", on);
  return send(env, msg.chat.id, on
    ? `✅ السوالف شغالة — هرد على الناس بالعامية المصرية لما حد يقول حاجة زي «آه» أو «تمام».`
    : `🔇 السوالف مقفولة — مش هرد غير لما حد يطلب مني حاجة.`,
    null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

async function egChatter(env, msg, grp) {
  if (!msg || !msg.text || msg.text.startsWith("/")) return false;
  if (!msg.chat || (msg.chat.type !== "group" && msg.chat.type !== "supergroup")) return false;
  if (grp && Number(grp.chatty) === 0) return false;
  const t = phraseNorm(msg.text);
  if (!t || t.split(" ").length > 4) return false;
  const lines = egChatMap()[t];
  if (!lines || !lines.length) return false;
  const now = Date.now();
  const row = await q1(env, `SELECT last_ts FROM chatty WHERE chat_id = ?`, msg.chat.id).catch(() => null);
  if (row && now - Number(row.last_ts || 0) < EG_CHATTY_COOLDOWN * 1000) return false;
  await run(env, `INSERT INTO chatty (chat_id, last_ts) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET last_ts = excluded.last_ts`,
    msg.chat.id, now).catch(() => {});
  await send(env, msg.chat.id, esc(egPick(lines)), null, { reply_to_message_id: msg.message_id }).catch(() => {});
  return true;
}


/* ================= النمو: روابط الدعوة والإحالات ================= */
const INVITE_REWARD = 100;   // نقاط لصاحب الدعوة
const JOIN_REWARD = 50;      // نقاط للعضو الجديد

async function chatLinkInfo(env, chatId, tgId) {
  return await q1(env, `SELECT link, created_at FROM invite_links WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
}
async function makeInviteLink(env, chatId, name, limit) {
  const p = { chat_id: chatId, name: String(name).slice(0, 32) };
  if (limit) p.member_limit = limit;
  return api(env, "createChatInviteLink", p);
}
async function inviteCount(env, chatId, tgId) {
  const r = await q1(env, `SELECT COUNT(*) AS c FROM invites WHERE chat_id = ? AND inviter = ?`, chatId, tgId);
  return (r && r.c) || 0;
}

/* ---- «ضيف @user»: تيليجرام مش بتسمح للبوت يضيف عضو لوحده، فبنطلع لينك دخول مرة واحدة ---- */
async function cmdAddMember(env, msg, args) {
  const g = await guard(env, msg, "invite"); if (!g.ok) return send(env, msg.chat.id, g.why);
  if (msg.chat.type === "private") return send(env, msg.chat.id, "الأمر ده بيشتغل جوه الجروب بس.");
  const rep = (msg.reply_to_message && msg.reply_to_message.from) || null;
  let raw = String(args || "").trim().replace(/^@/, "");
  let nm = null;
  if (!raw && rep && !rep.is_bot) { raw = String(rep.id); nm = rep.first_name || null; }
  if (!raw) {
    return send(env, msg.chat.id, [
      `<b>إضافة عضو</b> ➕`, LINE,
      `الأشكال اللي بشتغل بيها:`,
      `• <code>/ضيف 123456789</code> — آي دي رقمي`,
      `• <code>/ضيف @username</code> — يوزرنيم`,
      `• بالرد على رسالة العضو وتكتب <code>/ضيف</code>`,
      ``,
      `ملاحظة بصراحة: تيليجرام مش بتسمح للبوت يضيف حد للجروب لوحده.`,
      `اللي هعمله: لينك دخول <b>مرة واحدة</b> للعضو ده، صالح 24 ساعة، تبعتهوله وهو يدخل بيه.`,
    ].join("\n"));
  }
  let id = 0;
  if (/^\d{5,}$/.test(raw)) { id = Number(raw); }
  else {
    const row = await q1(env, `SELECT tg_id, first_name FROM users WHERE lower(username) = lower(?) LIMIT 1`, raw).catch(() => null);
    if (row && row.tg_id) { id = Number(row.tg_id); nm = row.first_name || null; }
  }
  if (id) {
    const m = await memberOf(env, msg.chat.id, id).catch(() => null);
    const st = m && m.status;
    if (st === "member" || st === "administrator" || st === "creator") {
      return send(env, msg.chat.id, `👌 <b>${esc(nm || raw)}</b> موجود في الجروب أصلاً.`);
    }
    if (st === "kicked") {
      await api(env, "unbanChatMember", { chat_id: msg.chat.id, user_id: id, only_if_banned: true }).catch(() => {});
    }
  }
  const b = await botCan(env, msg.chat.id, "invite"); if (!b.ok) return send(env, msg.chat.id, b.why);
  let link = null;
  try {
    const r = await api(env, "createChatInviteLink", {
      chat_id: msg.chat.id,
      name: ("add-" + (id || raw)).slice(0, 32),
      member_limit: 1,
      expire_date: Math.floor(Date.now() / 1000) + 86400,
    });
    link = r && r.invite_link;
  } catch (e) {
    const d = String((e && e.message) || e).slice(0, 160);
    return send(env, msg.chat.id, `مش قادر أطلع لينك دعوة.\n<code>${esc(d)}</code>`);
  }
  if (!link) return send(env, msg.chat.id, "مش قادر أطلع لينك دعوة دلوقتي 🙏");
  const who = id ? `<a href="tg://user?id=${id}">${esc(nm || raw)}</a>` : `@${esc(raw)}`;
  const unknown = (!id && !/^\d{5,}$/.test(raw)) ? `\n<i>مش عارف آي دي @${esc(raw)} (البوت لازم يكون شافه قبل كده) — خد اللينك وابعتهوله.</i>` : "";
  return send(env, msg.chat.id, [
    `➕ <b>دعوة ${who}</b>`, LINE,
    `تيليجرام مش بتسمح للبوت يضيف عضو لوحده، فأقصى حاجة شغالة:`,
    `<b>لينك دخول مرة واحدة</b> للعضو ده بس، صالح 24 ساعة:`,
    link + unknown, ``,
    `<i>ابعتهوله وهو يدخل بيه — بعد أول استخدام اللينك بيقف.</i>`,
  ].join("\n"));
}

async function cmdInvite(env, msg) {
  if (msg.chat.type === "private") return send(env, msg.chat.id, `الأمر ده جوه الجروب 🙂`);
  const ok = await isStaff(env, msg.chat.id, msg.from.id);
  if (!ok) return send(env, msg.chat.id, `رابط الجروب للأدمنز بس 🙂`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  let link = null;
  try {
    const r = await makeInviteLink(env, msg.chat.id, "main", 0);
    link = r && r.invite_link;
  } catch (e) {
    const d = String((e && e.message) || e);
    if (/not enough rights|CHAT_ADMIN_REQUIRED/i.test(d)) return send(env, msg.chat.id, `محتاج صلاحية «دعوة مستخدمين» الأول 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
    return send(env, msg.chat.id, `مش قادر أطلع الرابط دلوقتي 🙏 جرّب تاني.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  if (!link) return send(env, msg.chat.id, `مش قادر أطلع الرابط دلوقتي 🙏`);
  return send(env, msg.chat.id, [
    `🔗 <b>رابط الجروب</b>`, LINE, link, ``,
    `<i>ابعت الرابط لأصحابك، وأي حد بيدخل بيه بيكسب ${JOIN_REWARD} نقطة.</i>`,
  ].join("\n"), [[{ text: "🤝 رابطي الشخصي", callback_data: "p:inv:me" }]], { reply_to_message_id: msg.message_id }).catch(() => {});
}

async function cmdMyInvite(env, msg) {
  if (msg.chat.type === "private") return send(env, msg.chat.id, `الأمر ده جوه الجروب 🙂`);
  let row = await chatLinkInfo(env, msg.chat.id, msg.from.id);
  let link = row && row.link;
  if (!link) {
    try {
      const r = await makeInviteLink(env, msg.chat.id, "ref" + msg.from.id, 0);
      link = r && r.invite_link;
    } catch (e) {
      const d = String((e && e.message) || e);
      if (/not enough rights|CHAT_ADMIN_REQUIRED/i.test(d)) return send(env, msg.chat.id, `محتاج صلاحية «دعوة مستخدمين» الأول 🙏`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
      return send(env, msg.chat.id, `مش قادر أطلع رابطك دلوقتي 🙏 جرّب تاني.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
    }
    if (!link) return send(env, msg.chat.id, `مش قادر أطلع رابطك دلوقتي 🙏`);
    await run(env, `INSERT INTO invite_links (chat_id, tg_id, link, created_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(chat_id, tg_id) DO UPDATE SET link = excluded.link`, msg.chat.id, msg.from.id, link, Date.now()).catch(() => {});
  }
  const n = await inviteCount(env, msg.chat.id, msg.from.id);
  return send(env, msg.chat.id, [
    `🤝 <b>رابطك الشخصي</b>`, LINE, link, ``,
    `الناس اللي دخلت منك: <b>${n}</b>`,
    `<i>كل واحد يدخل برابطك تاخد ${INVITE_REWARD} نقطة، وهو ياخد ${JOIN_REWARD}.</i>`,
  ].join("\n"), [[{ text: "🏆 أكثر الناس دعوة", callback_data: "p:top:inv" }]], { reply_to_message_id: msg.message_id }).catch(() => {});
}

async function onJoinByLink(env, cm, grp) {
  const link = cm.invite_link;
  if (!link || !link.name) return false;
  const m = String(link.name).match(/^ref(\d+)$/);
  if (!m) return false;
  const inviter = Number(m[1]);
  const invited = cm.new_chat_member && cm.new_chat_member.user;
  if (!invited || invited.is_bot) return false;
  if (String(invited.id) === String(inviter)) return false;
  await run(env, `INSERT INTO invites (chat_id, inviter, invited, ts) VALUES (?, ?, ?, ?)
    ON CONFLICT(chat_id, invited) DO NOTHING`, cm.chat.id, inviter, invited.id, Date.now()).catch(() => {});
  await addPoints(env, cm.chat.id, inviter, INVITE_REWARD).catch(() => {});
  await addPoints(env, cm.chat.id, invited.id, JOIN_REWARD).catch(() => {});
  if (grp && Number(grp.welcome_on) === 1) {
    const inv = await q1(env, `SELECT first_name FROM users WHERE tg_id = ?`, inviter).catch(() => null);
    const who = (inv && inv.first_name) || "صاحب الدعوة";
    await send(env, cm.chat.id, `🎉 ${esc(invited.first_name || "عضو جديد")} دخل بدعوة <b>${esc(who)}</b> — +${INVITE_REWARD} نقطة ليه و+${JOIN_REWARD} للجديد.`).catch(() => {});
  }
  return true;
}

async function cmdNews(env, msg) {
  if (msg.chat.type === "private") return send(env, msg.chat.id, `نشرة الجروب بتتنشر جوه الجروب 🙂`);
  const ok = await isStaff(env, msg.chat.id, msg.from.id);
  if (!ok) return send(env, msg.chat.id, `الأمر ده للأدمنز بس 🙂`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  const j = egPick(EG_JOKES), r = egPick(EG_RIDDLES), pv = egPick(EG_PROVERBS);
  return send(env, msg.chat.id, [
    `🗞 <b>نشرة الجروب</b>`, LINE,
    `😄 <b>نكتة</b>`, esc(j), ``,
    `🧩 <b>فزورة</b>`, esc(r.q), `<i>الحل مستخبي — اضغط الزرار.</i>`, ``,
    `📜 <b>مثل النهاردة</b>`, `<b>${esc(pv.p)}</b> — <i>${esc(pv.m)}</i>`,
  ].join("\n"), [[{ text: "🧩 عايز فزورة", callback_data: "p:fzr:new" }], [{ text: "🔗 رابط الجروب", callback_data: "p:inv:link" }]]).catch(() => {});
}

async function cbInvite(env, cb, chatId, msgId, tgId, parts) {
  const what = parts[1] || "me";
  if (what === "link") {
    await answerCb(env, cb.id);
    let link = null;
    try { const r = await makeInviteLink(env, chatId, "main", 0); link = r && r.invite_link; } catch (_) {}
    return edit(env, chatId, msgId, link ? [`🔗 <b>رابط الجروب</b>`, LINE, link].join("\n")
      : `مش قادر أطلع الرابط دلوقتي 🙏`, []);
  }
  await answerCb(env, cb.id);
  const synth = { chat: { id: chatId, type: "group" }, from: { id: tgId, first_name: cb.from.first_name }, message_id: msgId };
  return cmdMyInvite(env, synth);
}

/* ================= القرآن: استماع ================= */
// مصدر عام مجاني (everyayah) — البوت بيبعت اللينك لتيليجرام، مش بيخزّن ولا بيعيد نشر حاجة
const RECITERS = [
  { id: "afasy",    name: "مشاري راشد العفاسي",  short: "العفاسي",  dir: "Alafasy_128kbps" },
  { id: "husary",   name: "محمود خليل الحصري",   short: "الحصري",   dir: "Husary_128kbps" },
  { id: "minshawi", name: "محمد صديق المنشاوي",  short: "المنشاوي", dir: "Minshawy_Murattal_128kbps" },
];
const REC_BY_ID = {};
for (const r of RECITERS) REC_BY_ID[r.id] = r;
const pad3 = (n) => String(n).padStart(3, "0");
const ayahAudioUrl = (rec, surah, ayah) => `https://everyayah.com/data/${rec.dir}/${pad3(surah)}${pad3(ayah)}.mp3`;
const QURAN_PAGE = 12;

async function sendAyahAudio(env, chatId, rec, surah, ayah) {
  const s = await q1(env, `SELECT name, ayah_count FROM surahs WHERE n = ?`, surah);
  if (!s) return send(env, chatId, `مفيش سورة رقم ${surah}. عندنا من 1 لـ 114.`);
  const n = Math.max(1, Math.min(Number(ayah) || 1, s.ayah_count));
  const a = await q1(env, `SELECT text FROM ayat WHERE sura = ? AND ayah = ?`, surah, n);
  const kb = [
    [{ text: "⏮ اللي قبله", callback_data: `p:rq:${rec.id}:s:${surah}:${Math.max(1, n - 1)}` },
     { text: "▶️ اللي بعده", callback_data: `p:rq:${rec.id}:s:${surah}:${Math.min(s.ayah_count, n + 1)}` }],
    [{ text: "🔁 سمّعها تاني", callback_data: `p:rq:${rec.id}:s:${surah}:${n}` },
     { text: "📖 نص السورة", callback_data: `p:q:${surah}:1` }],
    [{ text: "🎙 قارئ تاني", callback_data: `p:rq:pick:${surah}` }],
  ];
  const title = `${s.name} · آية ${n}`;
  const caption = `<b>${esc(s.name)} · آية ${n} من ${s.ayah_count}</b>\n${esc(((a && a.text) || "").slice(0, 700))}`;
  const kbJson = JSON.stringify({ inline_keyboard: kb });
  const key = `${rec.id}:${surah}:${n}`;

  const cached = await q1(env, `SELECT file_id FROM quran_audio WHERE k = ?`, key).catch(() => null);
  if (cached && cached.file_id) {
    try {
      if (env.DEBUG_OUT === "1" && env.DB) {
        await run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId, `AYAH-CACHE ${key}`).catch(() => {});
      }
      return await api(env, "sendAudio", {
        chat_id: chatId, audio: cached.file_id, caption, parse_mode: "HTML",
        title, performer: rec.name, reply_markup: { inline_keyboard: kb },
      });
    } catch (_) {}
  }

  try {
    const res = await fetch(ayahAudioUrl(rec, surah, n));
    if (!res || !res.ok) throw new Error("audio fetch " + (res ? res.status : "fail"));
    const buf = await res.arrayBuffer();
    if (!buf || buf.byteLength < 1000) throw new Error("audio empty");
    const fd = new FormData();
    fd.append("chat_id", String(chatId));
    fd.append("title", title);
    fd.append("performer", rec.name);
    fd.append("caption", caption);
    fd.append("parse_mode", "HTML");
    fd.append("reply_markup", kbJson);
    fd.append("audio", new Blob([buf], { type: "audio/mpeg" }), `${s.name} - آية ${n}.mp3`);
    const out = await apiForm(env, "sendAudio", fd);
    if (env.DEBUG_OUT === "1" && env.DB) {
      await run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId,
        `AYAH ${key} bytes=${buf.byteLength} title=${title}`).catch(() => {});
    }
    const fid = out && out.audio && out.audio.file_id;
    if (fid) {
      await run(env, `INSERT INTO quran_audio (k, file_id, created_at) VALUES (?, ?, ?)
        ON CONFLICT(k) DO UPDATE SET file_id = excluded.file_id`, key, fid, Date.now()).catch(() => {});
    }
    return out;
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/429|too many requests/i.test(msg)) {
      return send(env, chatId, `استنى ثانية واحدة وكمّل 🙏`, kb).catch(() => {});
    }
    return send(env, chatId, `مش قادر أجيب الصوت دلوقتي 🙏 جرّب تاني.`, kb).catch(() => {});
  }
}


/* ============ السورة كاملة أو أجزاء منها ============ */
const QB_MAX_AYAHS = 40;                 // أقصى عدد آيات في الملف الواحد (حد الـ subrequests)
const QB_MAX_BYTES = 24 * 1024 * 1024;   // أقصى حجم للملف الواحد (24 ميجا، وتيليجرام بيقبل 50)
const QB_BATCH = 10;                     // تنزيل متوازي

async function qbGather(rec, surah, from, maxAyahs, maxBytes) {
  const bufs = [];
  let bytes = 0, last = from - 1;
  const end = from + maxAyahs - 1;
  let a = from;
  while (a <= end) {
    const batch = [];
    for (let i = 0; i < QB_BATCH && a + i <= end; i++) batch.push(a + i);
    const got = await Promise.all(batch.map(async (n) => {
      try {
        const r = await fetch(ayahAudioUrl(rec, surah, n));
        if (!r || !r.ok) return null;
        const ab = await r.arrayBuffer();
        return ab && ab.byteLength ? { n, u8: new Uint8Array(ab) } : null;
      } catch (_) { return null; }
    }));
    for (const g of got) {
      if (!g) return { bufs, bytes, last };
      if (bufs.length && bytes + g.u8.byteLength > maxBytes) return { bufs, bytes, last };
      bufs.push(g.u8); bytes += g.u8.byteLength; last = g.n;
    }
    a += batch.length;
  }
  return { bufs, bytes, last };
}

// شيل الهيدر اللي بيخلي تليجرام يقرا مدة غلط (ID3 أو إطار Info/Xing في أول ملف)
function qbStripHead(buf) {
  try {
    const b = new Uint8Array(buf);
    if (b.length < 200) return b;
    if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
      const sz = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
      const skip = 10 + sz;
      return skip > 0 && skip < b.length ? b.subarray(skip) : b;
    }
    if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0) {
      let tagAt = -1;
      const lim = Math.min(64, b.length - 4);
      for (let i = 4; i < lim; i++) {
        if ((b[i] === 0x58 && b[i+1] === 0x69 && b[i+2] === 0x6e && b[i+3] === 0x67) ||
            (b[i] === 0x49 && b[i+1] === 0x6e && b[i+2] === 0x66 && b[i+3] === 0x6f)) { tagAt = i; break; }
      }
      if (tagAt >= 0) {
        const brIdx = (b[2] >> 4) & 0x0f, srIdx = (b[2] >> 2) & 0x03, pad = (b[2] >> 1) & 0x01;
        const BR = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320,0][brIdx] * 1000;
        const SR = [44100,48000,32000][srIdx];
        if (BR && SR) {
          const len = Math.floor(144 * BR / SR) + pad;
          if (len > 60 && len < b.length) return b.subarray(len);
        }
      }
    }
    return b;
  } catch (_) { return new Uint8Array(buf); }
}

function qbJoin(bufs, bytes) {
  const first = bufs.length ? qbStripHead(bufs[0]) : null;
  const total = bytes - (first && bufs.length ? bufs[0].byteLength - first.byteLength : 0);
  const out = new Uint8Array(total);
  let off = 0;
  if (first) { out.set(first, 0); off = first.byteLength; }
  for (let i = 1; i < bufs.length; i++) { out.set(bufs[i], off); off += bufs[i].byteLength; }
  return out;
}

async function sendSurahPart(env, chatId, rec, surah, from, opts) {
  const o = opts || {};
  const maxAyahs = o.maxAyahs || QB_MAX_AYAHS;
  const maxBytes = o.maxBytes || QB_MAX_BYTES;
  const s = await q1(env, `SELECT name, ayah_count FROM surahs WHERE n = ?`, surah);
  if (!s) return send(env, chatId, `مفيش سورة رقم ${surah}. عندنا من 1 لـ 114.`);
  const start = Math.max(1, Math.min(Number(from) || 1, s.ayah_count));
  const key = `${rec.id}:${surah}:${start}`;
  const cached = await q1(env, `SELECT file_id, to_ayah FROM quran_parts WHERE k = ?`, key).catch(() => null);

  let fileId = cached && cached.file_id;
  let to = cached && cached.to_ayah;
  let bytes = cached && cached.bytes;

  if (!fileId && env.DEBUG_OUT === "1" && env.DB) {
    await run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId,
      `PART-START ${rec.id} ${surah}:${start}`).catch(() => {});
  }

  let phId = null;
  if (!fileId) {
    try {
      const ph = await send(env, chatId, `⏳ بجهّز الصوت… أول مرة بس، وبعدها هيكون جاهز على طول.`);
      phId = ph && ph.message_id;
    } catch (_) {}
  }

  try {
  if (!fileId) {
    const g = await qbGather(rec, surah, start, Math.min(maxAyahs, s.ayah_count - start + 1), maxBytes);
    if (!g.bufs.length) return send(env, chatId, `مش قادر أجيب الصوت دلوقتي 🙏 جرّب تاني.`);
    to = g.last;
    bytes = g.bytes;
    const joined = qbJoin(g.bufs, g.bytes);
    const whole = (start === 1 && to === s.ayah_count);
    const title = whole ? `${s.name}` : `${s.name} · آية ${start}–${to}`;
    const fd = new FormData();
    fd.append("chat_id", String(chatId));
    fd.append("title", title);
    fd.append("performer", rec.name);
    fd.append("caption", qbCaption(s, rec, start, to, bytes));
    fd.append("parse_mode", "HTML");
    fd.append("reply_markup", JSON.stringify({ inline_keyboard: qbKb(rec, surah, start, to, s.ayah_count) }));
    fd.append("audio", new Blob([joined], { type: "audio/mpeg" }),
      `${s.name} - ${whole ? "كاملة" : `آية ${start}-${to}`}.mp3`);
    const out = await apiForm(env, "sendAudio", fd);
    fileId = out && out.audio && out.audio.file_id;
    if (fileId) {
      await run(env, `INSERT INTO quran_parts (k, file_id, from_ayah, to_ayah, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(k) DO UPDATE SET file_id = excluded.file_id, to_ayah = excluded.to_ayah, bytes = excluded.bytes`,
        key, fileId, start, to, bytes, Date.now()).catch(() => {});
    }
    if (env.DEBUG_OUT === "1" && env.DB) {
      await run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId,
        `PART ${rec.id} ${surah}:${start}-${to} bytes=${bytes} title=${title} echo=${(out && out.audio && out.audio.title) || "?"} / ${(out && out.audio && out.audio.performer) || "?"} dur=${(out && out.audio && out.audio.duration) || "?"} file=${s.name} - ${start}-${to}.mp3`).catch(() => {});
    }
    return out;
  }

  try {
    const out = await api(env, "sendAudio", {
      chat_id: chatId, audio: fileId, caption: qbCaption(s, rec, start, to, bytes), parse_mode: "HTML",
      title: `${s.name} · آية ${start}–${to}`, performer: rec.name,
      reply_markup: { inline_keyboard: qbKb(rec, surah, start, to, s.ayah_count) },
    });
    if (env.DEBUG_OUT === "1" && env.DB) {
      run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId,
        `PART-CACHED ${rec.id} ${surah}:${start}-${to}`).catch(() => {});
    }
    return out;
  } catch (_) {
    await run(env, `DELETE FROM quran_parts WHERE k = ?`, key).catch(() => {});
    return sendSurahPart(env, chatId, rec, surah, start, opts);
  }
  } catch (e) {
    if (env.DEBUG_OUT === "1" && env.DB) {
      await run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId,
        `PART-ERR ${rec.id} ${surah}:${start} ${String((e && e.message) || e).slice(0, 160)}`).catch(() => {});
    }
    return send(env, chatId, `مش قادر أجهّز الصوت دلوقتي 🙏 جرّب تاني بعد شوية.`).catch(() => {});
  } finally {
    if (phId) await del(env, chatId, phId).catch(() => {});
  }
}

function qbCaption(s, rec, from, to, bytes) {
  const whole = (from === 1 && to === s.ayah_count);
  const mb = bytes ? (bytes / (1024 * 1024)).toFixed(1) : "";
  return [
    `🎧 <b>${esc(s.name)}</b> · ${esc(rec.short)}`,
    LINE,
    whole ? `السورة كاملة — ${s.ayah_count} آية` : `آية ${from}–${to} من ${s.ayah_count}`,
    mb ? `<i>${mb} ميجا</i>` : "",
  ].filter(Boolean).join("\n");
}

function qbKb(rec, surah, from, to, count) {
  const rows = [];
  const nav = [];
  if (to < count) nav.push({ text: "⏭ الجزء اللي بعده", callback_data: `p:rq:${rec.id}:b:${surah}:${to + 1}` });
  if (from > 1) nav.push({ text: "⏮ اللي قبله", callback_data: `p:rq:${rec.id}:b:${surah}:1` });
  if (nav.length) rows.push(nav);
  rows.push([{ text: "🎧 آية آية", callback_data: `p:rq:${rec.id}:s:${surah}:${from}` },
    { text: "🔁 تاني", callback_data: `p:rq:${rec.id}:b:${surah}:${from}` }]);
  rows.push([{ text: "🎙 قارئ تاني", callback_data: `p:rq:pick:${surah}` }, { text: "📖 نص السورة", callback_data: `p:q:${surah}:1` }]);
  return rows;
}

async function cbRecite(env, cb, chatId, msgId, tgId, parts) {
  const rid = parts[1] || "";
  const isPlay = parts[2] === "s";
  if (tapBusy(`${chatId}:${tgId}:rq`, isPlay ? 900 : 700)) {
    if (env.DEBUG_OUT === "1" && env.DB) {
      await run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, chatId, `TAP-SKIP ${parts.join(":")}`).catch(() => {});
    }
    await answerCb(env, cb.id, "استنى لحظة ⏳").catch(() => {});
    return;
  }
  await answerCb(env, cb.id).catch(() => {});
  if (!rid) {
    return replyOrEdit(env, cb, chatId, msgId, [
      `🎧 <b>القرآن الكريم</b>`, LINE,
      `اختار القارئ الأول:`,
      ``,
      `<i>الصوت بيتجاب من مصدر عام مجاني، والبوت بيبعته من غير ما يخزّنه.</i>`,
    ].join("\n"), [
      RECITERS.map((r) => ({ text: "🎙 " + r.short, callback_data: `p:rq:${r.id}` })),
      [{ text: "📖 نص السورة", callback_data: "m:c:quran" }],
    ]);
  }
  if (rid === "pick") {
    const surah = Number(parts[2] || 1);
    const s = await q1(env, `SELECT name FROM surahs WHERE n = ?`, surah);
    return replyOrEdit(env, cb, chatId, msgId, [
      `🎧 <b>${esc((s && s.name) || "سورة " + surah)}</b>`, LINE, `اختار القارئ:`,
    ].join("\n"), [
      RECITERS.map((r) => ({ text: "🎙 " + r.short, callback_data: `p:rq:${r.id}:s:${surah}:1` })),
      [{ text: "◀ رجوع", callback_data: "p:rq" }],
    ]);
  }
  const rec = REC_BY_ID[rid];
  if (!rec) return;
  if (parts[2] === "s") {
    return sendAyahAudio(env, chatId, rec, Number(parts[3] || 1), Number(parts[4] || 1));
  }
  if (parts[2] === "b") {
    await answerCb(env, cb.id, "بجهّز الصوت ⏳").catch(() => {});
    return sendSurahPart(env, chatId, rec, Number(parts[3] || 1), Number(parts[4] || 1));
  }
  const page = parts[2] === "p" ? Math.max(0, Number(parts[3] || 0)) : 0;
  const r = await env.DB.prepare(`SELECT n, name FROM surahs ORDER BY n`).all();
  const all = (r && r.results) || [];
  const start = page * QURAN_PAGE;
  const slice = all.slice(start, start + QURAN_PAGE);
  const rows = [];
  for (let i = 0; i < slice.length; i += 3) {
    rows.push(slice.slice(i, i + 3).map((x) => ({ text: `${x.n}. ${x.name}`, callback_data: `p:rq:${rec.id}:b:${x.n}:1` })));
  }
  const pages = Math.max(1, Math.ceil(all.length / QURAN_PAGE));
  const nav = [];
  if (page > 0) nav.push({ text: "◀", callback_data: `p:rq:${rec.id}:p:${page - 1}` });
  nav.push({ text: `${page + 1}/${pages}`, callback_data: `p:rq:${rec.id}:p:${page}` });
  if (start + QURAN_PAGE < all.length) nav.push({ text: "▶", callback_data: `p:rq:${rec.id}:p:${page + 1}` });
  rows.push(nav);
  rows.push([{ text: "🎙 قارئ تاني", callback_data: "p:rq" }, { text: "📖 نص السورة", callback_data: "m:c:quran" }]);
  return replyOrEdit(env, cb, chatId, msgId, [
    `🎧 <b>القرآن الكريم</b> · ${esc(rec.short)}`, LINE, `اختار السورة:`,
  ].join("\n"), rows);
}

async function cmdListen(env, msg, args) {
  const q = (args || "").trim();
  const s = q ? await suraByName(env, q) : null;
  const rows = [RECITERS.map((r) => ({ text: "🎙 " + r.short,
    callback_data: s ? `p:rq:${r.id}:b:${s.n}:1` : `p:rq:${r.id}` }))];
  return send(env, msg.chat.id, [
    `🎧 <b>القرآن الكريم</b>`, LINE,
    s ? `السورة: <b>${esc(s.name)}</b>` : `اختار القارئ:`,
    ``,
    `<i>آية آية — وتقدر تتنقل باللي قبله واللي بعده.</i>`,
  ].join("\n"), rows, msg.message_id ? { reply_to_message_id: msg.message_id } : undefined);
}

/* ================= النقاط والترتيب والمتجر ================= */

async function addPoints(env, chatId, tgId, n) {
  if (!chatId || !tgId) return;
  const v = clampB(toB(n));
  if (v === 0n) return;
  await run(env, `INSERT INTO points (chat_id, tg_id, points, spent, last_earn, last_daily) VALUES (?, ?, ?, 0, ?, 0)
    ON CONFLICT(chat_id, tg_id) DO UPDATE SET points = MIN(CAST(? AS INTEGER), points + excluded.points)`,
    chatId, tgId, v.toString(), Date.now(), MAXB.toString());
}
async function earnMessage(env, chatId, tgId) {
  const now = Date.now();
  await run(env, `INSERT INTO points (chat_id, tg_id, points, spent, last_earn, last_daily) VALUES (?, ?, 1, 0, ?, 0)
    ON CONFLICT(chat_id, tg_id) DO UPDATE SET points = points + 1, last_earn = excluded.last_earn
    WHERE points.last_earn < ?`, chatId, tgId, now, now - 60000);
}
async function walletOf(env, chatId, tgId) {
  const r = await q1(env, `SELECT CAST(points AS TEXT) AS points, CAST(spent AS TEXT) AS spent, last_daily FROM points WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
  const row = r || { points: "0", spent: "0", last_daily: 0 };
  row.pointsB = toB(row.points);
  row.spentB = toB(row.spent);
  return row;
}
async function placeInGroup(env, chatId, tgId) {
  const r = await q1(env, `SELECT COUNT(*) + 1 AS p FROM points
    WHERE chat_id = ? AND points > COALESCE((SELECT points FROM points WHERE chat_id = ? AND tg_id = ?), 0)`, chatId, chatId, tgId);
  return (r && r.p) || 1;
}
async function placeGlobal(env, tgId) {
  // الترتيب بيتحسب من نقاط الجروبات بس — محفظة الشات الخاص مش بتدخل الترتيب
  const r = await q1(env, `SELECT COUNT(*) + 1 AS p FROM (SELECT tg_id, SUM(points) s FROM points WHERE chat_id < 0 GROUP BY tg_id)
    WHERE s > COALESCE((SELECT SUM(points) FROM points WHERE tg_id = ? AND chat_id < 0), 0)`, tgId);
  return (r && r.p) || 1;
}
const MEDALS = ["🥇", "🥈", "🥉"];
function levelOf(points) {
  const n = Number(points) || 0;
  if (n >= 5000) return "أسطورة 🏆";
  if (n >= 1500) return "نجم ⭐";
  if (n >= 500) return "شاطر 🔥";
  if (n >= 100) return "مبتدئ 🌱";
  return "لسه بادي ✨";
}
const lineRank = (i) => MEDALS[i] || `${i + 1}.`;

async function cmdDaily(env, msg) {
  const chatId = msg.chat.id;
  const day = todayKey();
  const w = await walletOf(env, chatId, msg.from.id);
  if (String(w.last_daily || "") === day) {
    return send(env, msg.chat.id, `خدت مكافأة النهاردة ✅ تعالى بكرة.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
  }
  await run(env, `INSERT INTO points (chat_id, tg_id, points, spent, last_earn, last_daily) VALUES (?, ?, 50, 0, ?, ?)
    ON CONFLICT(chat_id, tg_id) DO UPDATE SET points = points + 50, last_daily = excluded.last_daily`,
    chatId, msg.from.id, Date.now(), day);
  const sk = await streakBump(env, chatId, msg.from.id).catch(() => ({ n: 1, bonus: 0 }));
  if (chatId) await achCheck(env, chatId, msg.from.id, msg.from.first_name).catch(() => {});
  const after = await walletOf(env, chatId, msg.from.id);
  return send(env, msg.chat.id, `🎁 +50 نقطة${sk.bonus ? " + " + sk.bonus + " مكافأة سلسلة" : ""}. 🔥 سلسلتك ${sk.n} يوم. معاك دلوقتي <b>${nf(after.points || 0)}</b>.`, null, { reply_to_message_id: msg.message_id }).catch(() => {});
}

async function badgeOf(env, chatId, uid) {
  if (!chatId) return "";
  const r = await rankOf(env, chatId, uid).catch(() => ""); await xInit(env);
  const e = await kvGet(env, `emo:${chatId}:${uid}`);
  return [r ? "🎖 " + rankLabel(r) : "", e && e.v ? e.v : ""].filter(Boolean).join(" ");
}
async function cmdEmoji(env, msg, args) {
  if (xrGroupOnly(env, msg)) return; await xInit(env);
  if (!(await getRank(env, msg.chat.id, msg.from.id)) && !(await isStaff(env, msg.chat.id, msg.from.id))) return xrReply(env, msg, `الإيموجي بجانب الاسم لأصحاب رتبة المميز وأعلى. اشتريها من /متجر.`);
  const e = [...String(args || "").trim()].slice(0, 4).join("");
  if (!e || /[A-Za-z0-9\u0600-\u06FF<>&]/.test(e)) return xrReply(env, msg, `مثال: <code>/ايموجي اسمي 🔥</code> (إيموجي واحد بس).`);
  await kvSet(env, `emo:${msg.chat.id}:${msg.from.id}`, e, 1);
  return xrReply(env, msg, `✅ الإيموجي ${e} هيظهر جنب اسمك في محفظتك وردود البوت.`);
}
async function cmdWallet(env, msg) {
  const chatId = msg.chat.id;
  const w = await walletOf(env, chatId, msg.from.id);
  const gp = chatId ? await placeInGroup(env, chatId, msg.from.id) : 0;
  const gl = await placeGlobal(env, msg.from.id);
  const rows = [
    `<b>محفظتك</b> 💰`, LINE,
    ...((await badgeOf(env, chatId, msg.from.id)) ? [`الشارة: <b>${await badgeOf(env, chatId, msg.from.id)}</b>`] : []),
    `النقاط: <b>${nf(w.points)}</b>`,
    `المستوى: <b>${levelOf(w.points)}</b>`,
    `المصروف: <b>${w.spent || 0}</b>`,
  ];
  if (chatId) rows.push(`ترتيبك في الجروب: <b>${gp}</b>`);
  rows.push(`ترتيبك على كل الجروبات: <b>${gl}</b>`);
  rows.push(``, `<i>اكسب نقاط من الكلام في الجروب، ومن الألعاب، ومن /يومي.</i>`);
  return send(env, chatId || msg.chat.id, rows.join("\n"), [[{ text: "🛍 المتجر", callback_data: "p:shop:menu" }]]);
}

function topKeyboard(inGroup) {
  const rows = [[{ text: "🏆 أعلى ١٠ جروبات", callback_data: "p:top:groups" }],
    [{ text: "👑 أعلى ١٠ أعضاء", callback_data: "p:top:users" }],
    [{ text: "🤝 أكثر الناس دعوة", callback_data: "p:top:inv" }]];
  if (inGroup) rows.push([{ text: "📍 ترتيب الجروب ده", callback_data: "p:top:here" }]);
  return rows;
}

async function cmdTop(env, msg) {
  const inGroup = msg.chat.type !== "private";
  return send(env, msg.chat.id, [`<b>الترتيب</b> 🏆`, LINE, `اختار الترتيب اللي تحبه:`].join("\n"), topKeyboard(inGroup));
}

async function cbTop(env, cb, chatId, msgId, parts) {
  const what = parts[1];
  await answerCb(env, cb.id);
  if (what === "groups") {
    const rows = await qa(env, `SELECT p.chat_id, SUM(p.points) s, g.title FROM points p
      LEFT JOIN groups g ON g.chat_id = p.chat_id WHERE p.chat_id < 0 GROUP BY p.chat_id ORDER BY s DESC LIMIT 10`);
    if (!rows.length) return edit(env, chatId, msgId, `مفيش نقاط في جروبات لسه 🤷`, topKeyboard(false));
    // أي جروب من غير اسم بنجيبه من تيليجرام نفسه
    for (const r of rows) {
      if (r.title) continue;
      try {
        const c = await api(env, "getChat", { chat_id: r.chat_id });
        if (c && c.title) { r.title = c.title; await setGroup(env, r.chat_id, "title", c.title).catch(() => {}); }
      } catch (_) {}
    }
    const body = rows.map((r, i) => `${lineRank(i)} ${esc(cleanTitle(r.title) || "جروب من غير اسم")} — <b>${r.s}</b>`).join("\n");
    return edit(env, chatId, msgId, [`<b>أعلى ١٠ جروبات</b> 🏆`, LINE, body].join("\n"), topKeyboard(true));
  }
  if (what === "users") {
    const rows = await qa(env, `SELECT p.tg_id, SUM(p.points) s, u.first_name FROM points p
      LEFT JOIN users u ON u.tg_id = p.tg_id WHERE p.chat_id < 0 GROUP BY p.tg_id ORDER BY s DESC LIMIT 10`);
    if (!rows.length) return edit(env, chatId, msgId, `مفيش نقاط لسه 🤷`, topKeyboard(true));
    const body = rows.map((r, i) => `${lineRank(i)} ${esc(r.first_name || "عضو")} — <b>${r.s}</b>`).join("\n");
    return edit(env, chatId, msgId, [`<b>أعلى ١٠ أعضاء</b> 👑`, LINE, body].join("\n"), topKeyboard(true));
  }
  if (what === "inv") {
    const rows = await qa(env, `SELECT i.inviter, COUNT(*) c, u.first_name FROM invites i
      LEFT JOIN users u ON u.tg_id = i.inviter GROUP BY i.inviter ORDER BY c DESC LIMIT 10`);
    if (!rows.length) return edit(env, chatId, msgId, `مفيش دعوات لسه 🤝\n\nابعت /دعوتي وابعت رابطك لأصحابك.`, topKeyboard(false));
    const body = rows.map((r, i) => `${lineRank(i)} ${esc(r.first_name || "عضو")} — <b>${r.c}</b> دعوة`).join("\n");
    return edit(env, chatId, msgId, [`<b>أكثر الناس دعوة</b> 🤝`, LINE, body].join("\n"), topKeyboard(false));
  }
  if (what === "here") {
    const rows = await qa(env, `SELECT p.tg_id, CAST(p.points AS TEXT) AS points, u.first_name FROM points p
      LEFT JOIN users u ON u.tg_id = p.tg_id WHERE p.chat_id = ? ORDER BY p.points DESC LIMIT 10`, chatId);
    if (!rows.length) return edit(env, chatId, msgId, `مفيش نقاط في الجروب ده لسه 🤷`, topKeyboard(true));
    const body = rows.map((r, i) => `${lineRank(i)} ${esc(r.first_name || "عضو")} — <b>${nf(r.points)}</b>`).join("\n");
    return edit(env, chatId, msgId, [`<b>ترتيب الجروب</b> 📍`, LINE, body].join("\n"), topKeyboard(true));
  }
  return edit(env, chatId, msgId, `اختار من الأزرار.`, topKeyboard(true));
}

const SHOP = [
  { id: "warns", name: "شيل إنذاراتك", cost: 300, desc: "تصفير الإنذارات في الجروب" },
  { id: "vip", name: "رتبة المميز", cost: 1500, desc: "رتبة المميز في الجروب (دائمة)" },
];
function shopText(w, C = {}) {
  return [`<b>المتجر</b> 🛍`, LINE,
    `معاك: <b>${nf(w.points)}</b> نقطة`,
    ``,
    ...SHOP.map((s) => `• <b>${s.name}</b> — ${C[s.id] || s.cost} نقطة\n  <i>${s.desc}</i>`)].join("\n");
}
function shopKb(C = {}) {
  return [...SHOP.map((s) => [{ text: `${s.name} · ${C[s.id] || s.cost}`, callback_data: `p:shop:${s.id}` }]),
    [{ text: "◀ رجوع", callback_data: "p:shop:wallet" }]];
}
async function shopCosts(env, chatId) { const o = {}; for (const s of SHOP) o[s.id] = await priceOf(env, chatId, s); return o; }
function applyCosts(o) { for (const s of SHOP) if (o[s.id]) s.cost = o[s.id]; }
async function cmdShop(env, msg) {
  const chatId = msg.chat.id;
  const w = await walletOf(env, chatId, msg.from.id);
  return send(env, msg.chat.id, shopText(w, await shopCosts(env, chatId)), shopKb(await shopCosts(env, chatId)));
}

async function cbShop(env, cb, chatId, msgId, parts) {
  const item = parts[1];
  if (item === "menu") {
    const w = await walletOf(env, chatId, cb.from.id), C = await shopCosts(env, chatId);
    await answerCb(env, cb.id);
    return edit(env, chatId, msgId, shopText(w, C), shopKb(C));
  }
  if (item === "wallet") return cbWallet(env, cb, chatId, msgId);
  const s = SHOP.find((x) => x.id === item);
  if (!s) return answerCb(env, cb.id);
  if (!chatId || chatId > 0) return answerCb(env, cb.id, "المتجر جوه الجروبات بس");
  const w = await walletOf(env, chatId, cb.from.id);
  const s0 = s, cost = await priceOf(env, chatId, s0);
  if ((w.points || 0) < cost) return answerCb(env, cb.id, `محتاج ${cost - (w.points || 0)} نقطة كمان`);
  if (s.id === "warns") {
    const cur = await q1(env, `SELECT count FROM warns WHERE chat_id = ? AND user_id = ?`, chatId, cb.from.id);
    if (!cur || !cur.count) return answerCb(env, cb.id, "مفيش إنذارات عندك أصلاً 🙂");
    await run(env, `DELETE FROM warns WHERE chat_id = ? AND user_id = ?`, chatId, cb.from.id);
  }
  if (s.id === "vip") await setRank(env, chatId, cb.from.id, "vip");
  await run(env, `UPDATE points SET points = points - ?, spent = spent + ? WHERE chat_id = ? AND tg_id = ?`, cost, cost, chatId, cb.from.id);
  await xInit(env); await xrLog(env, chatId, "spend", cb.from.id, 0, cost, s.name);
  const w2 = await walletOf(env, chatId, cb.from.id);
  await answerCb(env, cb.id, `اتشترى ✅`);
  return edit(env, chatId, msgId, [`<b>تم الشراء</b> ✅`, LINE, `${s.name}`, `فاضل معاك: <b>${nf(w2.points)}</b> نقطة`].join("\n"), shopKb(await shopCosts(env, chatId)));
}

async function cbWallet(env, cb, chatId, msgId) {
  const w = await walletOf(env, chatId, cb.from.id);
  const gp = chatId > 0 ? await placeInGroup(env, chatId, cb.from.id) : 0;
  const gl = await placeGlobal(env, cb.from.id);
  await answerCb(env, cb.id);
  return edit(env, chatId, msgId, [`<b>محفظتك</b> 💰`, LINE, `النقاط: <b>${nf(w.points)}</b>`,
    gp ? `ترتيبك في الجروب: <b>${gp}</b>` : ``, `ترتيبك على كل الجروبات: <b>${gl}</b>`].filter(Boolean).join("\n"),
    [[{ text: "🛍 المتجر", callback_data: "p:shop:menu" }]]);
}

/* ================= الموجة الأولى: الحماية والإدارة ================= */

async function qa(env, sql, ...args) {
  if (!env.DB) return [];
  try { const r = await env.DB.prepare(sql).bind(...args).all(); return (r && r.results) || []; } catch (_) { return []; }
}

/* ---- الرتب (9 رتب) ---- */
const RANKS = [
  ["owner1", "المطور الأساسي"], ["owner2", "المطور الثانوي"], ["dev", "المطور"],
  ["owner_main", "المالك الأساسي"], ["owner", "المالك"], ["creator", "المنشئ"],
  ["manager", "المدير"], ["admin", "الأدمن"], ["vip", "المميز"],
];
const rankLabel = (k) => { const r = RANKS.find((x) => x[0] === k); return r ? r[1] : ""; };
const rankLevel = (k) => { const i = RANKS.findIndex((x) => x[0] === k); return i < 0 ? 0 : i + 1; };
async function getRank(env, chatId, tgId) {
  const r = await q1(env, `SELECT rank FROM ranks WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
  return r ? r.rank : "";
}
async function setRank(env, chatId, tgId, rank) {
  if (rank) await run(env, `INSERT INTO ranks (chat_id, tg_id, rank, ts) VALUES (?, ?, ?, ?)
    ON CONFLICT(chat_id, tg_id) DO UPDATE SET rank = excluded.rank, ts = excluded.ts`, chatId, tgId, rank, Date.now());
  else await run(env, `DELETE FROM ranks WHERE chat_id = ? AND tg_id = ?`, chatId, tgId);
}
async function isStaff(env, chatId, tgId) {
  if (isOwner(env, tgId)) return true;
  if (await staffByRank(env, chatId, tgId)) return true;
  const m = await memberOf(env, chatId, tgId);
  return isAdminMember(m);
}
async function staffByRank(env, chatId, tgId) {
  if (isOwner(env, tgId)) return true;
  const lv = rankLevel(await getRank(env, chatId, tgId));
  return lv > 0 && lv <= 8;
}
async function rankOf(env, chatId, tgId) {
  if (isOwner(env, tgId)) return "owner1";
  const r = await getRank(env, chatId, tgId);
  if (r) return r;
  const m = await memberOf(env, chatId, tgId);
  if (m && m.status === "creator") return "owner";
  if (isAdminMember(m)) return "admin";
  return "";
}

/* ---------- استثناءات اسم الرتبة (بالـ user id — عدّل/شيل السطر من هنا وبس) ---------- */
// محمد طلب إن اليوزر ده يظهر «انت مالك» بدل «انت مدير» (أدمن بصلاحيات محدودة)
const RANK_LABEL_OVERRIDE = {
  "8199130183": { limited_admin: "انت مالك" },
};
/* ---------- «رتبتي»: رتبة العضو من تيليجرام ---------- */
async function cmdMyRank(env, msg) {
  const chat = msg.chat;
  const rep = msg.reply_to_message && msg.reply_to_message.from ? msg.reply_to_message.from : null;
  const target = rep || msg.from;
  const isSelf = target.id === msg.from.id;
  const nm = esc(target.first_name || target.username || "العضو");
  const reply = (t) => send(env, chat.id, t, null, { reply_to_message_id: msg.message_id }).catch(() => {});

  if (chat.type === "private") {
    if (isOwner(env, msg.from.id)) {
      return reply(`👑 <b>انت دكر المجموعة</b>\nانت مالك البوت — كل الأوامر والصلاحيات معاك.`);
    }
    return reply(`💬 <b>ده شات خاص</b>\nمفيش رتب في الخاص — الرتب بتتحدد جوه الجروبات.`);
  }

  if (target.is_bot) return reply(`🤖 <b>${nm}</b> بوت — البوتات مالها رتب جوه الجروب.`);

  let m = null, err = "";
  try { m = await api(env, "getChatMember", { chat_id: chat.id, user_id: target.id }); }
  catch (e) { err = String((e && e.message) || e).slice(0, 140); }

  const head = isSelf ? `👤 <b>رتبتك</b>` : `👤 <b>رتبة ${nm}</b>`;
  if (!m) {
    const nf = /user not found|member not found|participant/i.test(err);
    return reply(`${head}\n${nf ? "🚪 <b>مش موجود في الجروب</b> — مفيش عضو بالحساب ده جوه الجروب." : "مش قادر أجيب الرتبة من تيليجرام.\n<code>" + esc(err) + "</code>"}`);
  }

  const st = m.status;
  let line;
  if (st === "creator") line = "👑 <b>انت دكر المجموعة</b>";
  else if (st === "administrator") {
    // أدمن بكل الصلاحيات = ادمن · أدمن بصلاحيات محدودة = مشرف
    const full = !!(m.can_restrict_members && m.can_delete_messages && m.can_promote_members);
    line = full
      ? (m.custom_title ? `🛡 <b>ادمن</b> — ${esc(m.custom_title)}` : "🛡 <b>ادمن</b>")
      : `⭐ <b>${(RANK_LABEL_OVERRIDE[String(target.id)] || {}).limited_admin || "انت مدير"}</b>${m.custom_title ? " — " + esc(m.custom_title) : ""}`;
  }
  else if (st === "restricted") line = "🔇 <b>عضو مقيد</b> — ممنوع يكتب";
  else if (st === "left") line = "🚪 <b>مش موجود في الجروب</b> — ساب الجروب";
  else if (st === "kicked") line = "⛔ <b>اتشال من الجروب</b>";
  else line = "👤 <b>عضو كحيان 😂</b>";

  const extra = [];
  const br = await getRank(env, chat.id, target.id).catch(() => "");
  if (br && rankLabel(br) && st !== "creator") extra.push(`رتبته في البوت: <b>${rankLabel(br)}</b>`);
  if (isOwner(env, target.id) && st !== "creator") extra.push("👑 ده كمان <b>مالك البوت</b>");
  return reply([head, line, ...extra].join("\n"));
}

async function cmdRank(env, msg, args) {
  const g = await guard(env, msg, "promote"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const target = msg.reply_to_message && msg.reply_to_message.from;
  const a = (args || "").trim().split(/\s+/);
  const key = (a[a.length - 1] || "").toLowerCase();
  if (!target) return send(env, msg.chat.id, `رد على رسالة العضو واكتب:\n<code>رتبة admin</code>\nالرتب: ${RANKS.map((r) => r[0]).join(" · ")}\nأو <code>رتبة off</code> تشيل الرتبة.`);
  if (key === "off" || key === "none" || key === "شيل") {
    await setRank(env, msg.chat.id, target.id, "");
    return send(env, msg.chat.id, `تمام، شلت رتبة ${mention(target)}.`);
  }
  if (!rankLabel(key)) return send(env, msg.chat.id, `الرتبة مش معروفة. المتاح: ${RANKS.map((r) => r[0]).join(" · ")}`);
  await setRank(env, msg.chat.id, target.id, key);
  return send(env, msg.chat.id, `✅ ${mention(target)} بقى <b>${rankLabel(key)}</b>.`);
}

async function cmdRanks(env, msg) {
  const rows = await qa(env, `SELECT tg_id, rank FROM ranks WHERE chat_id = ? ORDER BY rank`, msg.chat.id);
  if (!rows.length) return send(env, msg.chat.id, `مفيش رتب لسه — حددها بـ <code>رتبة admin</code> بالرد على العضو.`);
  const lines = rows.map((r) => `• <a href="tg://user?id=${r.tg_id}">عضو</a> — <b>${rankLabel(r.rank) || r.rank}</b>`);
  return send(env, msg.chat.id, [`<b>الرتب</b>`, LINE, ...lines].join("\n"));
}

/* ---- الأقفال ---- */
const LOCKS = [
  ["lock_forward", "التوجيه"], ["lock_photo", "الصور"], ["lock_video", "الفيديو"],
  ["lock_sticker", "الملصقات"], ["lock_gif", "المتحركة"], ["lock_audio", "الصوتيات"],
  ["lock_voice", "البصمات"], ["lock_file", "الملفات"], ["lock_contact", "جهات الاتصال"],
  ["lock_location", "المواقع"], ["lock_videonote", "الفيديو الدائري"], ["lock_edit", "تعديل الرسائل"],
  ["lock_service", "رسائل الخدمة"], ["lock_bots", "البوتات"], ["lock_long", "الرسائل الطويلة"],
  ["lock_emoji", "الإيموجي الزيادة"],
];
const lockLabel = (f) => { const r = LOCKS.find((x) => x[0] === f); return r ? r[1] : f; };
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F02F}\u{FE0F}\u{1F900}-\u{1F9FF}]/gu;
const countEmoji = (t) => (String(t || "").match(EMOJI_RE) || []).length;

function msgLocks(msg) {
  const k = [];
  if (msg.forward_origin || msg.forward_from || msg.forward_from_chat || msg.forward_date) k.push("lock_forward");
  if (msg.photo) k.push("lock_photo");
  if (msg.video) k.push("lock_video");
  if (msg.animation) k.push("lock_gif");
  if (msg.sticker) k.push("lock_sticker");
  if (msg.audio) k.push("lock_audio");
  if (msg.voice) k.push("lock_voice");
  if (msg.document) k.push("lock_file");
  if (msg.contact) k.push("lock_contact");
  if (msg.location || msg.venue) k.push("lock_location");
  if (msg.video_note) k.push("lock_videonote");
  return k;
}

function locksText(grp) {
  return [
    `<b>الأقفال التلقائية اتشالت</b> 🗑`, LINE,
    `البوت مش بيمسح رسايل ولا بيكتم ولا بيعاقب حد تلقائي — لا بسبب كلامه ولا سلوكه.`,
    ``,
    `اللي بيتصرف على الأعضاء: أوامر الأدمن اليدوية بس (حظر · طرد · كتم · تحذير).`,
  ].join("\n");
}

async function cmdLocks(env, msg) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  return send(env, msg.chat.id, locksText());
}

async function cbLock(env, cb, chatId, msgId, parts) {
  // 8 ديسمبر: الأقفال التلقائية اتشالت — مفيش تبديل
  await answerCb(env, cb.id, "الأقفال التلقائية اتشالت").catch(() => {});
  return edit(env, chatId, msgId, locksText()).catch(() => {});
}

async function cmdMaxChars(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const n = parseInt((args || "").trim(), 10);
  if (!n || n < 20 || n > 4000) return send(env, msg.chat.id, "اكتب رقم من 20 لـ 4000.");
  await setGroup(env, msg.chat.id, "max_chars", n);
  return send(env, msg.chat.id, `اتحفظ الحد <b>${n}</b> حرف — بس الحذف التلقائي اتشال، فمفيش رسالة هتتمسح لوحدها.`);
}

async function cmdMaxEmoji(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const n = parseInt((args || "").trim(), 10);
  if (!n || n < 1 || n > 50) return send(env, msg.chat.id, "اكتب رقم من 1 لـ 50.");
  await setGroup(env, msg.chat.id, "max_emoji", n);
  return send(env, msg.chat.id, `اتحفظ الحد <b>${n}</b> إيموجي — بس الحذف التلقائي اتشال، فمفيش رسالة هتتمسح لوحدها.`);
}

/* ---- الكلمات الممنوعة ---- */
async function cmdBadWords(env, msg, args) {
  // 8 ديسمبر: قائمة الكلمات الممنوعة اتشالت بالكامل — مفيش فلترة كلام خالص
  return send(env, msg.chat.id, "🗑 <b>قائمة الكلمات الممنوعة اتشالت</b>\nمفيش أي كلمة ممنوعة ولا فلترة كلام بعد كده.");
}

/* ---- التحقق البشري ---- */
async function startCaptcha(env, chatId, u, grp) {
  // 8 ديسمبر: التحقق البشري اتقفل — مفيش كتم ولا طرد تلقائي لعضو جديد
  return null;
}

async function cbCaptcha(env, cb, chatId, msgId, parts) {
  const uid = Number(parts[1]);
  if (cb.from.id !== uid) return answerCb(env, cb.id, "الزرار ده مش ليك 🙂");
  const r = await q1(env, `SELECT expires FROM captcha WHERE chat_id = ? AND tg_id = ?`, chatId, uid);
  if (!r) return answerCb(env, cb.id, "مفيش تحقق مطلوب منك");
  if (Date.now() > r.expires) {
    await run(env, `DELETE FROM captcha WHERE chat_id = ? AND tg_id = ?`, chatId, uid);
    return answerCb(env, cb.id, "خلص الوقت");
  }
  await api(env, "restrictChatMember", { chat_id: chatId, user_id: uid, use_independent_chat_permissions: false,
    permissions: { can_send_messages: true, can_send_audios: true, can_send_documents: true, can_send_photos: true,
      can_send_videos: true, can_send_video_notes: true, can_send_voice_notes: true, can_send_polls: true,
      can_send_other_messages: true, can_add_web_page_previews: true } }).catch(() => {});
  await run(env, `DELETE FROM captcha WHERE chat_id = ? AND tg_id = ?`, chatId, uid);
  await answerCb(env, cb.id, "تمام ✅");
  return edit(env, chatId, msgId, `✅ ${mention(cb.from)} اتأكد إنه مش روبوت. أهلاً بيك.`, []).catch(() => {});
}

async function captchaSweep(env, chatId) {
  // 8 ديسمبر: مفيش طرد تلقائي — بنفضّي الطلبات القديمة وبس
  await run(env, `DELETE FROM captcha WHERE chat_id = ? AND expires < ?`, chatId, Date.now()).catch(() => {});
}

/* ---- مضاد التخريب ---- */
async function nukeWatch(env, chatId, kind) {
  // 8 ديسمبر: مفيش قفل جروب تلقائي — القرار للأدمن
  return;
}

/* ---- فتح وقفل الجروب ---- */
async function cmdClose(env, msg, args) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  const mins = parseInt((args || "").trim(), 10);
  if (mins > 0) {
    await setGroup(env, msg.chat.id, "close_at", Date.now() + mins * 60000);
    return send(env, msg.chat.id, `هقفل الجروب بعد <b>${mins}</b> دقيقة.`);
  }
  await setGrpPerms(env, msg.chat.id, false).catch(() => {});
  await setGroup(env, msg.chat.id, "close_at", 0);
  return send(env, msg.chat.id, `🔒 <b>الجروب مقفول</b> — محدش يكتب غير الأدمنز.`);
}

async function cmdOpen(env, msg) {
  const g = await guard(env, msg, "restrict"); if (!g.ok) return send(env, msg.chat.id, g.why);
  await setGrpPerms(env, msg.chat.id, true).catch(() => {});
  await setGroup(env, msg.chat.id, "close_at", 0);
  return send(env, msg.chat.id, `🔓 <b>الجروب اتفتح</b>`);
}

/* ---------- فتح/قفل الجروب بمؤقت يحدده الأدمن ---------- */
const OPEN_PERMS = {
  can_send_messages: true, can_send_audios: true, can_send_documents: true, can_send_photos: true,
  can_send_videos: true, can_send_video_notes: true, can_send_voice_notes: true, can_send_polls: true,
  can_send_other_messages: true, can_add_web_page_previews: true, can_invite_users: true,
  can_react_to_messages: true, can_change_info: false, can_pin_messages: false,
};
// القفل بيمنع الكتابة بس — معاينة/فتح الروابط تفضل شغالة للرسايل القديمة
const CLOSE_PERMS = {
  can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false,
  can_send_videos: false, can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false,
  can_send_other_messages: false, can_add_web_page_previews: true, can_invite_users: true,
  can_react_to_messages: false, can_change_info: false, can_pin_messages: false,
};

// use_independent_chat_permissions لازم تبقى true، وإلا تيليجرام بيفهم can_add_web_page_previews=true
// على إنها can_send_messages=true (يعني الجروب هيتفتح بالغلط)
// بنحفظ صلاحيات الجروب الأصلية قبل أي قفل، ونرجّعها زي ما كانت بالظبط بعد الفتح
async function gpInit(env) {
  if (!env.DB) return;
  await run(env, `CREATE TABLE IF NOT EXISTS gperms (chat_id INTEGER PRIMARY KEY, perms TEXT, saved_at INTEGER)`).catch(() => {});
}

async function grpPermsSave(env, chatId) {
  if (!env.DB) return null;
  await gpInit(env);
  const ex = await qa(env, `SELECT chat_id FROM gperms WHERE chat_id = ?`, chatId).catch(() => []);
  if (ex && ex.length) return "already";
  let cur = null;
  try { const c = await api(env, "getChat", { chat_id: chatId }); cur = c && c.permissions ? c.permissions : null; } catch (e) { return "getChat:" + String((e && e.message) || e).slice(0, 120); }
  if (!cur) return "no-perms";
  await run(env, `INSERT INTO gperms (chat_id, perms, saved_at) VALUES (?, ?, ?) ON CONFLICT(chat_id) DO NOTHING`, chatId, JSON.stringify(cur), Date.now()).catch(() => {});
  return "saved";
}

async function grpPermsTake(env, chatId) {
  if (!env.DB) return null;
  await gpInit(env);
  const rows = await qa(env, `SELECT perms FROM gperms WHERE chat_id = ?`, chatId).catch(() => []);
  if (!rows || !rows.length) return null;
  let p = null;
  try { p = JSON.parse(rows[0].perms); } catch (e) { p = null; }
  await run(env, `DELETE FROM gperms WHERE chat_id = ?`, chatId).catch(() => {});
  return p && typeof p === "object" ? p : null;
}

async function setGrpPerms(env, chatId, open) {
  let perms = open ? OPEN_PERMS : CLOSE_PERMS;
  if (open) {
    // الفتح بيرجّع الحالة اللي كانت قبل القفل؛ لو مفيش لقطة محفوظة بنرجع للمجموعة الكاملة
    const saved = await grpPermsTake(env, chatId).catch(() => null);
    if (saved) perms = saved;
  } else {
    // القفل بيحفظ الأول — مرة واحدة بس عشان قفل متكرر ما يحفظش حالة مقفولة
    await grpPermsSave(env, chatId).catch(() => {});
  }
  return api(env, "setChatPermissions", {
    chat_id: chatId,
    permissions: perms,
    use_independent_chat_permissions: true,
  });
}

async function gtInit(env) {
  if (!env.DB) return;
  await run(env, `CREATE TABLE IF NOT EXISTS gtimer (chat_id INTEGER PRIMARY KEY, action TEXT, at INTEGER, by_id INTEGER)`).catch(() => {});
}

// مدة بالعربي: «12 ساعة» «12س» «30 دقيقة» «نص ساعة» «ساعتين» «يوم» «90» (دقايق لو الرقم لوحده)
function parseDurAr(input) {
  let s = String(input == null ? "" : input)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  s = normAr(s).replace(/ئ/g, "ي").replace(/[.,،]/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return 0;
  const unitSec = (u) => {
    if (!u) return 60;
    if (/^(ثانيه|ثواني|ثوان|ث|sec|s)$/.test(u)) return 1;
    if (/^(دقيقه|دقيقتين|دقايق|دقائق|د|m|min|mins|minute)$/.test(u)) return 60;
    if (/^(ساعه|ساعتين|ساعات|س|h|hr|hour)$/.test(u)) return 3600;
    if (/^(يوم|يومين|ايام|ي|d|day)$/.test(u)) return 86400;
    return 0;
  };
  const frac = { "نص": 0.5, "تلت": 1 / 3, "ثلث": 1 / 3, "ربع": 0.25, "ساعتين": 2, "يومين": 2, "دقيقتين": 2 };
  const toks = s.split(" ").filter(Boolean);
  let total = 0;
  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i];
    let n = null, unit = null;
    const m = tk.match(/^(\d+)([^\d]*)$/);
    if (m) { n = parseInt(m[1], 10); unit = m[2] || null; }
    else if (frac[tk] !== undefined) { n = frac[tk]; if (/^(ساعتين|يومين|دقيقتين)$/.test(tk)) unit = tk; }
    else if (unitSec(tk)) { n = 1; unit = tk; }
    if (n === null) continue;
    if (!unit && toks[i + 1] && unitSec(toks[i + 1])) { unit = toks[i + 1]; i++; }
    const sec = unitSec(unit);
    if (!sec) continue;
    total += n * sec;
  }
  return Math.floor(total);
}

// «افتح الجروب 12 ساعة» / «اقفلوا الجروب» / «الجروب يقفل بعد ساعتين» / «قفل الجروب لمدة 30 دقيقة»
const GT_OPEN = ["افتح","فتح","افتحوا","فتحوا","افتحو","فتحو","افتحوها","فتحوها","تفتح","يفتح","يتفتح","هيفتح","هيتفتح"];
const GT_CLOSE = ["اقفل","قفل","اقفلوا","قفلوا","اقفلو","قفلو","اقفلوها","قفلوها","اغلق","غلق","اغلقوا","غلقوا","يقفل","يتقفل","هيقفل","هيتقفل"];
const GT_GRP = "(?:ال)?(?:جروب|جروپ|قروب|شات|دردشه|محادثه|مجموعه|جلسه)";

function groupTimerPhrase(text) {
  const raw = String(text || "").trim();
  if (!raw || raw.startsWith("/")) return null;
  const s = normAr(raw).replace(/ئ/g, "ي").replace(/[!؟?.,،؛:]+/g, " ").replace(/\s+/g, " ").trim();
  let verb = "", rest = "";
  let m = s.match(new RegExp("^(?:يا )?(\\S+) " + GT_GRP + "(?: |$)(.*)$"));
  if (m) { verb = m[1]; rest = (m[2] || "").trim(); }
  else {
    m = s.match(new RegExp("^" + GT_GRP + " (\\S+)(?: |$)(.*)$"));
    if (m) { verb = m[1]; rest = (m[2] || "").trim(); }
  }
  if (!verb) {
    // الفعل لوحده: «اقفلوا» / «افتح» / «اقفلوا 30 دقيقة»
    const bare = s.match(/^(\S+)(?: (.*))?$/);
    if (bare && (GT_OPEN.includes(bare[1]) || GT_CLOSE.includes(bare[1]))) {
      verb = bare[1];
      rest = (bare[2] || "").trim();
    }
  }
  if (!verb) return null;
  const isOpen = GT_OPEN.includes(verb), isClose = GT_CLOSE.includes(verb);
  if (!isOpen && !isClose) return null;
  // «لمدة» / «مدة» مجرد حشو
  rest = rest.replace(/^(?:لمدة|مده|مدة)(?: |$)/, "").trim();
  // «بعد» معناها مؤجل: الجروب يفضل زي ما هو والمؤقت ينفذ بعد المدة
  let delayed = false;
  const dm = rest.match(/^بعد(?: |$)(.*)$/);
  if (dm) { delayed = true; rest = (dm[1] || "").trim(); }
  rest = rest.replace(/^(?:لمدة|مده|مدة)(?: |$)/, "").trim();
  return { action: isOpen ? "open" : "close", rest, delayed };
}

async function cmdGroupTimer(env, msg, req) {
  const g = await guard(env, msg, "restrict");
  if (!g.ok) return send(env, msg.chat.id, g.why).catch(() => {});
  const bc = await botCan(env, msg.chat.id, "restrict");
  if (!bc.ok) return send(env, msg.chat.id, bc.why).catch(() => {});
  await gtInit(env);
  const secs = parseDurAr(req.rest);
  const open = req.action === "open";
  const delayed = !!req.delayed;
  if (!secs) {
    // مؤجل من غير مدة ملهاش معنى
    if (delayed) return send(env, msg.chat.id, `اكتب المدة كمان: «${open ? "افتح" : "اقفل"} الجروب بعد ١٢ ساعة».`).catch(() => {});
  }
  let errTxt = "";
  // المؤجل: مش بنغيّر حالة الجروب دلوقتي — بنسجّل المؤقت بس
  if (!delayed) {
    try { await setGrpPerms(env, msg.chat.id, open); }
    catch (e) { errTxt = String((e && e.message) || e).slice(0, 200); }
    if (errTxt) {
      await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, msg.from.id, "grp:timer", errTxt).catch(() => {});
      return send(env, msg.chat.id, `مقدرتش أعدّل صلاحيات الجروب.\n<code>${esc(errTxt)}</code>`).catch(() => {});
    }
    await setGroup(env, msg.chat.id, "close_at", 0).catch(() => {});
  }
  if (secs > 0) {
    const at = Date.now() + secs * 1000;
    // المؤجل: بننفذ نفس الأمر بعد المدة. الفوري: بننفذ العكس (فتح دلوقتي ← قفل بعد المدة)
    const nextAction = delayed ? (open ? "open" : "close") : (open ? "close" : "open");
    await run(env, `INSERT INTO gtimer (chat_id, action, at, by_id) VALUES (?, ?, ?, ?)
      ON CONFLICT(chat_id) DO UPDATE SET action = excluded.action, at = excluded.at, by_id = excluded.by_id`,
      msg.chat.id, nextAction, at, msg.from.id).catch(() => {});
    const when = humanDuration(secs);
    const cairo = new Date(at + 2 * 3600000);
    const hh = cairo.getUTCHours(), mm = cairo.getUTCMinutes();
    const clock = `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh < 12 ? "ص" : "م"}`;
    let txt;
    if (delayed) {
      txt = open
        ? `⏰ تمام — هفتح الجروب بعد <b>${when}</b> (حوالي <b>${clock}</b> بتوقيت القاهرة).\nالجروب هيفضل زي ما هو لحد المعاد.`
        : `⏰ تمام — هقفل الجروب بعد <b>${when}</b> (حوالي <b>${clock}</b> بتوقيت القاهرة).\nالجروب هيفضل زي ما هو لحد المعاد.`;
    } else {
      txt = open
        ? `🔓 <b>الجروب اتفتح</b>\nهيتقفل تلقائيًا بعد <b>${when}</b>.`
        : `🔒 <b>الجروب اتقفل</b>\nهيتفتح تلقائيًا بعد <b>${when}</b>.`;
    }
    return send(env, msg.chat.id, txt).catch(() => {});
  }
  await run(env, `DELETE FROM gtimer WHERE chat_id = ?`, msg.chat.id).catch(() => {});
  return send(env, msg.chat.id, open ? `🔓 <b>الجروب اتفتح</b> — من غير مؤقت.` : `🔒 <b>الجروب اتقفل</b> — من غير مؤقت.`).catch(() => {});
}

async function grpTimerCron(env) {
  if (!env.DB) return;
  await gtInit(env);
  const now = Date.now();
  const due = await qa(env, `SELECT * FROM gtimer WHERE at <= ? ORDER BY at LIMIT 20`, now).catch(() => []);
  for (const t of due) {
    const d = await run(env, `DELETE FROM gtimer WHERE chat_id = ? AND at = ?`, t.chat_id, t.at).catch(() => null);
    if (!(d && d.meta && d.meta.changes > 0)) continue;
    const open = t.action === "open";
    let errTxt = "";
    try { await setGrpPerms(env, t.chat_id, open); }
    catch (e) { errTxt = String((e && e.message) || e).slice(0, 200); }
    await setGroup(env, t.chat_id, "close_at", 0).catch(() => {});
    if (errTxt) { await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`, null, "grp:timer", errTxt).catch(() => {}); continue; }
    await send(env, t.chat_id, open
      ? `🔓 <b>الجروب اتفتح في معاده</b>\nالوقت خلص — الكلام متاح للكل تاني.`
      : `🔒 <b>الجروب اتقفل في معاده</b>\nالوقت خلص — اكتب «افتح الجروب» لو عايز ترجع الكلام.`).catch(() => {});
  }
}

async function closeSweep(env, chatId, grp) {
  if (!grp || !grp.close_at) return;
  if (Date.now() < grp.close_at) return;
  await setGrpPerms(env, chatId, false).catch(() => {});
  await setGroup(env, chatId, "close_at", 0);
  await send(env, chatId, `🔒 <b>الجروب اتقفل في معاده</b> — افتحه بكلمة فتح.`).catch(() => {});
}

/* ---- تعديل الرسائل ---- */
async function handleEdit(env, msg) {
  // 8 ديسمبر: مفيش حذف تلقائي لرسالة عضو عدّلها
  return;
}

/* ---- تغيّر الأعضاء: تحقق بشري + مضاد تخريب ---- */
async function handleChatMember(env, cm) {
  const chat = cm.chat;
  if (!chat || (chat.type !== "group" && chat.type !== "supergroup")) return;
  const grp = await getGroup(env, chat.id);
  const u = cm.new_chat_member && cm.new_chat_member.user;
  const oldS = cm.old_chat_member && cm.old_chat_member.status;
  const newS = cm.new_chat_member && cm.new_chat_member.status;

  if (u && !u.is_bot && newS === "member" && (oldS === "left" || oldS === "kicked")) {
    const referred = await onJoinByLink(env, cm, grp).catch(() => false);
    if (grp.captcha) return startCaptcha(env, chat.id, u, grp);
    if (referred) return;
  }
}

async function handleUpdate(env, update) {
  if (env.DEBUG_OUT === "1" && env.DB) {
    const kind = update.callback_query ? "UP cb " + String(update.callback_query.data || "").slice(0, 60)
      : update.message ? "UP text " + String(update.message.text || "").slice(0, 80) : "UP other";
    run(env, `INSERT INTO debug_out (chat_id, text) VALUES (?, ?)`, null, kind).catch(() => {});
  }
  if (update.message) {
    const msg = update.message;
    if (msg.chat.type === "private") return handlePrivate(env, msg);
    if (msg.chat.type === "group" || msg.chat.type === "supergroup") return handleGroup(env, msg);
    return;
  }
  if (update.edited_message) return handleEdit(env, update.edited_message);
  if (update.chat_member) return handleChatMember(env, update.chat_member);
  if (update.callback_query) return handleCallback(env, update.callback_query);
  if (update.my_chat_member) {
    // اتضفت/اتشالت من جروب: نسجّل الجروب
    const chat = update.my_chat_member.chat;
    if (chat.type === "group" || chat.type === "supergroup") await getGroup(env, chat.id);
    return;
  }
}

function json(body, status) {
  return new Response(JSON.stringify(body), {
    status: status || 200,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

export default {
  async fetch(request, env, ctx) {
    DBG_KEY = (env && env.DBG_KEY) || DBG_KEY;
    const url = new URL(request.url);
    env.__ctx = ctx;
    env.__origin = url.origin;

    if (url.pathname === "/" || url.pathname === "/health") {
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "cfmodels") {
        const list = String(url.searchParams.get("list") || "@cf/meta/llama-3.3-70b-instruct-fp8-fast,@cf/openai/gpt-oss-20b,@cf/qwen/qwen3-30b-a3b-fp8,@cf/meta/llama-3.1-8b-instruct-fp8-fast,@cf/google/gemma-3-12b-it,@cf/mistralai/mistral-small-3.1-24b-instruct").split(",").map((x) => x.trim()).filter(Boolean);
        const res = [];
        for (const m of list) {
          try { const d = await withTimeout(env.AI.run(m, { messages: [{ role: "user", content: "hi" }], max_tokens: 5 }), 15000); res.push({ m, ok: true, t: String((d && (d.response || d.text)) || "").slice(0, 20) }); }
          catch (e) { res.push({ m, ok: false, err: String((e && e.message) || e).slice(0, 70) }); }
        }
        return json({ ok: true, res });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "ytclear") {
        await ytInit(env);
        const before = await qa(env, `SELECT id, name, cid, active FROM yt_channels`).catch(() => []);
        await run(env, `DELETE FROM yt_channels`).catch(() => {});
        await run(env, `DELETE FROM xkv WHERE k LIKE 'ytc:%'`).catch(() => {});
        const after = await qa(env, `SELECT id FROM yt_channels`).catch(() => []);
        return json({ ok: true, before, after });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "menu") {
        return json({ ok: true, sections: SECTIONS.map((x) => x.id), menuKb: menuKb(false), privateMenu: privateMenu(env, Number(String(env.ADMIN_IDS || "0").split(",")[0]) || 0) });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "ytcron") {
        const t0 = Date.now();
        await ytCron(env).catch(() => {});
        const chs = await qa(env, `SELECT id, name, cid, active FROM yt_channels ORDER BY sort`).catch(() => []);
        const out = [];
        for (const ch of chs) {
          const c = await kvGet(env, "ytc:" + ch.cid).catch(() => null);
          let f = null; try { f = c && c.v ? JSON.parse(c.v) : null; } catch (_) {}
          out.push({ id: ch.id, name: ch.name, active: ch.active, ageSec: f ? Math.round((Date.now() - (f.at || 0)) / 1000) : null, vids: (f && f.videos || []).map((v) => v.vid) });
        }
        return json({ ok: true, ms: Date.now() - t0, chans: out });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "cmds") {
        const sq = await q1(env, `SELECT COUNT(*) AS n FROM surahs`);
        return json({ ok: true, n: Object.keys(COMMANDS).length, surahs: (sq && sq.n) || 0, cmds: Object.keys(COMMANDS), aliases: Object.keys(AR_ALIASES) });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "slprobe") {
        const testChat = 999000111;
        const res = {};
        const cities = [{ name: "القاهرة", country: "مصر", lat: 30.06263, lon: 31.24967, tz: "Africa/Cairo" }, { name: "الإسكندرية", country: "مصر", lat: 31.2001, lon: 29.9187, tz: "Africa/Cairo" }];
        for (const c of cities) {
          try {
            await citySet(env, testChat, c);
            const pt = await prayerTimes(env, testChat, true);
            res[c.name] = { times: pt.times, hijri: pt.hijri, text: slText(env, pt, c, true).replace(/<[^>]+>/g, "") };
          } catch (e) { res[c.name] = "ERR " + String((e && e.message) || e); }
        }
        await run(env, `DELETE FROM xkv WHERE k IN (?, ?)`, `city:${testChat}`, `sl:${testChat}:${tzNow("Africa/Cairo").key}`);
        return json({ ok: true, res });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "cronprobe") {
        const testChat = 999000111;
        const city = { name: "القاهرة", country: "مصر", lat: 30.06263, lon: 31.24967, tz: "Africa/Cairo" };
        await citySet(env, testChat, city);
        await run(env, `DELETE FROM rem WHERE chat_id = ?`, testChat);
        await run(env, `INSERT INTO rem (chat_id, uid, name, at, text, done, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)`, testChat, testChat, "تجربة", Date.now() - 1000, "راجع الفيزياء", Date.now());
        SIM = []; await remCron(env); const remOut = SIM.slice(); SIM = null;
        const t = tzNow("Africa/Cairo");
        const hh = String(Math.floor(t.mins / 60)).padStart(2, "0"), mm = String(t.mins % 60).padStart(2, "0");
        const fake = { date: t.key, hijri: "", times: { Fajr: "05:04", Sunrise: "06:27", Dhuhr: hh + ":" + mm, Asr: "14:36", Maghrib: "16:55", Isha: "18:17" }, city: "القاهرة" };
        await kvSet(env, `sl:${testChat}:${t.key}`, JSON.stringify(fake), 0);
        await kvSet(env, `slon:${testChat}`, "1", 0);
        await run(env, `DELETE FROM xkv WHERE k = ?`, `sls:${testChat}:${t.key}:Dhuhr`);
        SIM = []; await slCron(env); const slOut = SIM.slice(); SIM = null;
        const marked = await kvGet(env, `sls:${testChat}:${t.key}:Dhuhr`);
        await run(env, `DELETE FROM rem WHERE chat_id = ?`, testChat);
        await kvSet(env, `slon:${testChat}`, "0", 0);
        await run(env, `DELETE FROM xkv WHERE k IN (?, ?, ?)`, `sl:${testChat}:${t.key}`, `sls:${testChat}:${t.key}:Dhuhr`, `city:${testChat}`);
        const fmt = (arr) => arr.map((x) => ({ m: x.m, chat: x.p && x.p.chat_id, txt: String((x.p && x.p.text) || "").replace(/<[^>]+>/g, "") }));
        return json({ ok: true, now: hh + ":" + mm, rem: fmt(remOut), sl: fmt(slOut), slMarked: !!(marked && marked.v) });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "duelrem") {
        const age = Number(url.searchParams.get("age") || "0");
        SIM = []; const sent = await duelRemind(env, age); const out = SIM.slice(); SIM = null;
        const again = await duelRemind(env, age);
        return json({ ok: true, sent, again, msgs: out.map((x) => ({ m: x.m, chat: x.p && x.p.chat_id, txt: String((x.p && x.p.text) || "").slice(0, 300) })) });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "duelexp") {
        const age = Number(url.searchParams.get("age") || "0");
        SIM = []; const done = await duelExpire(env, age); const out = SIM.slice(); SIM = null;
        return json({ ok: true, done, msgs: out.map((x) => ({ m: x.m, txt: String((x.p && x.p.text) || "").slice(0, 240) })) });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "sim") {
        const tg = Number(url.searchParams.get("to") || String(env.ADMIN_IDS || "0").split(",")[0] || 0);
        const list = url.searchParams.getAll("t");
        const cbs = url.searchParams.getAll("cb");
        const results = [];
        const from = { id: tg, is_bot: false, first_name: "محمد", username: "mo_frg7", language_code: "ar" };
        const grpMode = url.searchParams.get("type") === "group";
        const chat = grpMode ? { id: -1001234567890, type: "supergroup", title: "جروب تجربة" } : { id: tg, type: "private", first_name: "محمد" };
        for (const t of list) {
          SIM = [];
          let err = null;
          try { await handleUpdate(env, { update_id: 1, message: { message_id: 1, from, chat, date: Math.floor(Date.now() / 1000), text: t } }); }
          catch (e) { err = String((e && e.message) || e).slice(0, 200); }
          const out = SIM; SIM = null;
          results.push({ t, err, n: out.length, out: out.map((x) => ({ m: x.m, txt: String((x.p && (x.p.text || x.p.caption)) || "").replace(/<[^>]+>/g, "").slice(0, 220), kb: (x.p && x.p.reply_markup && x.p.reply_markup.inline_keyboard || []).map((r) => r.map((b) => b.text + (b.url ? "→" + b.url : "")).join(" | ")).slice(0, 8), file: x.file || null, bytes: x.bytes || 0 })) });
        }
        for (const d of cbs) {
          SIM = [];
          let err = null;
          try { await handleUpdate(env, { update_id: 2, callback_query: { id: "1", from, data: d, message: { message_id: 1, chat, date: Math.floor(Date.now() / 1000), text: "x" } } }); }
          catch (e) { err = String((e && e.message) || e).slice(0, 200); }
          const out = SIM; SIM = null;
          results.push({ cb: d, err, n: out.length, out: out.map((x) => ({ m: x.m, txt: String((x.p && (x.p.text || x.p.caption)) || "").replace(/<[^>]+>/g, "").slice(0, 220), kb: (x.p && x.p.reply_markup && x.p.reply_markup.inline_keyboard || []).map((r) => r.map((b) => b.text + (b.url ? "→" + b.url : "")).join(" | ")).slice(0, 8) })) });
        }
        return json({ ok: true, count: results.length, results });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "gtperm") {
        // تجربة آمنة: بنقرا صلاحيات الجروب الحالية وبنبعتها تاني زي ما هي (مفيش أي تغيير في الحالة)
        const gs = await qa(env, `SELECT chat_id, title FROM groups WHERE title IS NOT NULL LIMIT 10`).catch(() => []);
        const keys = ["can_send_messages","can_send_audios","can_send_documents","can_send_photos","can_send_videos","can_send_video_notes","can_send_voice_notes","can_send_polls","can_send_other_messages","can_add_web_page_previews","can_invite_users","can_pin_messages","can_change_info"];
        const out = [];
        for (const g of gs) {
          let cur = null, got = null;
          try { const c = await api(env, "getChat", { chat_id: g.chat_id }); cur = c.permissions || null; got = "ok"; }
          catch (e) { got = String((e && e.message) || e).slice(0, 140); }
          const same = {};
          if (cur) for (const k of keys) if (cur[k] !== undefined) same[k] = cur[k];
          let setRes = null;
          const indep = url.searchParams.get("indep") === "1";
          if (cur) { try { await api(env, "setChatPermissions", { chat_id: g.chat_id, permissions: same, use_independent_chat_permissions: indep }); setRes = indep ? "accepted-indep" : "accepted"; } catch (e) { setRes = String((e && e.message) || e).slice(0, 180); } }
          out.push({ chat: g.chat_id, title: String(g.title || "").slice(0, 24), get: got, open: cur ? !!cur.can_send_messages : null, set: setRes });
        }
        return json({ ok: true, groups: out });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "grpperm") {
        const out = {};
        for (const open of [false, true]) {
          SIM = [];
          try { await setGrpPerms(env, Number(url.searchParams.get("chat") || "-1001234567890"), open); } catch (e) {}
          const cap = SIM || []; SIM = null;
          out[open ? "open" : "close"] = cap.map((x) => ({ m: x.m, indep: x.p.use_independent_chat_permissions, perms: x.p.permissions }));
        }
        return json({ ok: true, out });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "gtimer") {
        const before = await qa(env, `SELECT chat_id, action, at FROM gtimer ORDER BY at`).catch(() => []);
        SIM = [];
        await grpTimerCron(env);
        const out = SIM; SIM = null;
        const after = await qa(env, `SELECT chat_id, action, at FROM gtimer ORDER BY at`).catch(() => []);
        return json({ ok: true, before, after, out: out.map((x) => ({ m: x.m, p: x.p, txt: String((x.p && x.p.text) || "").slice(0, 200) })) });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "sim2") {
        const steps = url.searchParams.getAll("step");
        SIM_BOT_ROLE = url.searchParams.get("botrole") || null;
        SIM_OWNER_ANY = url.searchParams.get("asowner") || null;
        SIM_LIMITED = url.searchParams.get("aslimited") || null;
        const chatId = Number(url.searchParams.get("chat") || "-1001234567890");
        const priv = url.searchParams.get("type") === "private";
        const chat = priv ? { id: chatId, type: "private", first_name: "محمد" } : { id: chatId, type: "supergroup", title: "جروب تجربة" };
        const results = [];
        for (const s of steps) {
          const q = String(s).split("|");
          const uid = Number(q[0]), how = q[1], body = how === "r" ? q[3] : q.slice(2).join("|"), rep = how === "r" ? Number(q[2]) : 0;
          const from = { id: uid, is_bot: false, first_name: "عضو" + String(uid).slice(-3), username: "u" + uid, language_code: "ar" };
          SIM = [];
          let err = null;
          try {
            if (how === "c") await handleUpdate(env, { update_id: 7, callback_query: { id: "cb" + uid, from, data: body, message: { message_id: 1, chat, date: Math.floor(Date.now() / 1000), text: "x" } } });
            else await handleUpdate(env, { update_id: 7, message: { message_id: 1, from, chat, date: Math.floor(Date.now() / 1000), text: body,
              ...(rep ? { reply_to_message: { message_id: 2, from: { id: rep, is_bot: false, first_name: "عضو" + String(rep).slice(-3) }, chat, date: Math.floor(Date.now() / 1000), text: "قديم" } } : {}) } });
          } catch (e) { err = String((e && e.message) || e).slice(0, 300); }
          const out = SIM; SIM = null;
          results.push({ step: String(s).slice(0, 120), err, n: out.length, out: out.map((x) => ({ m: x.m,
            ans: x.m === "answerCallbackQuery" ? String(x.p.text || "") : "",
            txt: String((x.p && (x.p.text || x.p.caption)) || "").replace(/<[^>]+>/g, "").slice(0, 400),
            raw: String((x.p && (x.p.text || x.p.caption)) || "").slice(0, 600),
            kb: (x.p && x.p.reply_markup && x.p.reply_markup.inline_keyboard || []).map((r) => r.map((b) => b.text + "«" + (b.callback_data || "") + "»").join(" | ")) })) });
        }
        return json({ ok: true, count: results.length, results });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "perm") {
        const gs = await qa(env, `SELECT chat_id, title FROM groups LIMIT 20`).catch(() => []);
        const out = [];
        for (const g of gs) {
          try {
            const m = await api(env, "getChatMember", { chat_id: g.chat_id, user_id: Number(env.BOT_ID) });
            out.push({ chat: g.chat_id, title: String(g.title || "").slice(0, 40), status: m.status, restrict: !!m.can_restrict_members, del: !!m.can_delete_messages, ban: !!m.can_restrict_members });
          } catch (e) { out.push({ chat: g.chat_id, title: String(g.title || "").slice(0, 40), err: String((e && e.message) || e).slice(0, 140) }); }
        }
        return json({ ok: true, bot: env.BOT_ID || null, groups: out });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "myrank") {
        const chat = Number(url.searchParams.get("chat") || "0");
        const uid = Number(url.searchParams.get("uid") || "0");
        const repId = Number(url.searchParams.get("reply") || "0");
        const priv = url.searchParams.get("type") === "private";
        const msg = {
          message_id: Math.floor(Date.now() / 1000) % 100000,
          chat: priv ? { id: chat, type: "private", first_name: "محمد" } : { id: chat, type: "supergroup", title: "t" },
          from: { id: uid, is_bot: false, first_name: "تجربة" },
          ...(repId ? { reply_to_message: { message_id: 2, from: { id: repId, is_bot: false, first_name: "عضو" }, chat: { id: chat, type: priv ? "private" : "supergroup" } } } : {}),
        };
        const _f = globalThis.fetch;
        const _cap = [];
        globalThis.fetch = async (u, o) => {
          try { if (String(u).includes("/sendMessage")) _cap.push(JSON.parse(o.body).text); } catch (_) {}
          return _f(u, o);
        };
        try { await cmdMyRank(env, msg); } finally { globalThis.fetch = _f; }
        return json({ ok: true, chat, uid, reply: repId || null, text: _cap });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "invite") {
        const chat = Number(url.searchParams.get("chat") || "0");
        let res = null, err = null;
        try {
          res = await api(env, "createChatInviteLink", { chat_id: chat, name: "probe", member_limit: 1, expire_date: Math.floor(Date.now() / 1000) + 3600 });
        } catch (e) { err = String((e && e.message) || e).slice(0, 200); }
        return json({ ok: !err, chat, link: res && res.invite_link, err });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "pin") {
        const chat = Number(url.searchParams.get("chat") || "0");
        const mid = Number(url.searchParams.get("mid") || "0");
        const act = url.searchParams.get("act") || "pin";
        let res = null, err = null;
        try {
          res = act === "unpin"
            ? await api(env, "unpinChatMessage", mid ? { chat_id: chat, message_id: mid } : { chat_id: chat })
            : await api(env, "pinChatMessage", { chat_id: chat, message_id: mid, disable_notification: true });
        } catch (e) { err = String((e && e.message) || e).slice(0, 200); }
        return json({ ok: !err, chat, mid, act, res: res ? true : res, err });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "unban") {
        const chat = Number(url.searchParams.get("chat") || "0");
        const uid = Number(url.searchParams.get("uid") || "0");
        let res = null, err = null;
        try { res = await api(env, "unbanChatMember", { chat_id: chat, user_id: uid, only_if_banned: true }); }
        catch (e) { err = String((e && e.message) || e).slice(0, 200); }
        return json({ ok: !err, chat, uid, res, err });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "scanbans") {
        const chat = Number(url.searchParams.get("chat") || "0");
        const lim = Math.min(Number(url.searchParams.get("limit") || "200"), 400);
        const rows = await qa(env, `SELECT tg_id, name, last_at FROM cpeople WHERE chat_id = ? ORDER BY last_at DESC LIMIT ?`, chat, lim).catch(() => []);
        const out = [];
        for (const r of rows) {
          try {
            const m = await api(env, "getChatMember", { chat_id: chat, user_id: r.tg_id });
            if (m && m.status === "kicked") out.push({ id: r.tg_id, name: r.name, last_at: r.last_at });
          } catch (e) { /* مش موجود */ }
        }
        return json({ ok: true, chat, checked: rows.length, kicked: out });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "chatm") {
        const chat = Number(url.searchParams.get("chat") || "0");
        const uid = Number(url.searchParams.get("uid") || "8368500979");
        const safe = async (fn) => { try { return await fn(); } catch (e) { return { error: String((e && e.message) || e).slice(0, 160) }; } };
        return json({
          ok: true,
          chat: await safe(() => api(env, "getChat", { chat_id: chat })),
          admins: await safe(() => api(env, "getChatAdministrators", { chat_id: chat })),
          member: await safe(() => api(env, "getChatMember", { chat_id: chat, user_id: uid })),
        });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "backup") {
        const mode = url.searchParams.get("mode") || "list";
        await bkInit(env);
        if (mode === "run") return json({ ok: true, res: await bkRun(env) });
        if (mode === "get") {
          const id = url.searchParams.get("id") || "";
          const rows = id
            ? await qa(env, `SELECT json FROM backups WHERE id = ?`, id).catch(() => [])
            : await qa(env, `SELECT json FROM backups ORDER BY ts DESC LIMIT 1`).catch(() => []);
          return json({ ok: true, id: id || "latest", body: rows && rows[0] ? rows[0].json : null });
        }
        const list = await qa(env, `SELECT id, ts, size FROM backups ORDER BY ts DESC`).catch(() => []);
        return json({ ok: true, count: list.length, backups: list });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "gperm") {
        const chat = Number(url.searchParams.get("chat") || "0");
        const mode = url.searchParams.get("mode") || "read";
        await gpInit(env);
        if (mode === "save") {
          const r = await grpPermsSave(env, chat).catch((e) => "err:" + String((e && e.message) || e));
          const row = await qa(env, `SELECT perms, saved_at FROM gperms WHERE chat_id = ?`, chat).catch(() => []);
          return json({ ok: true, chat, mode, res: r, row: row && row[0] ? { perms: row[0].perms, saved_at: row[0].saved_at } : null });
        }
        if (mode === "clear") {
          await run(env, `DELETE FROM gperms WHERE chat_id = ?`, chat).catch(() => {});
          return json({ ok: true, chat, mode, cleared: true });
        }
        const g = await api(env, "getChat", { chat_id: chat }).catch((e) => ({ err: String((e && e.message) || e) }));
        const cnt = await api(env, "getChatMemberCount", { chat_id: chat }).catch(() => null);
        const row = await qa(env, `SELECT perms, saved_at FROM gperms WHERE chat_id = ?`, chat).catch(() => []);
        return json({ ok: true, chat, mode, count: cnt, title: (g && g.title) || null, live: (g && g.permissions) || g.err || null,
          saved: row && row[0] ? { perms: row[0].perms, saved_at: row[0].saved_at } : null });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "openperm") {
        const chat = Number(url.searchParams.get("chat") || "0");
        const mode = url.searchParams.get("mode") || "read";
        const g1 = await api(env, "getChat", { chat_id: chat }).catch((e) => ({ err: String((e && e.message) || e) }));
        let act = null;
        if (mode === "open" || mode === "close") {
          try { await setGrpPerms(env, chat, mode === "open"); act = "ok"; } catch (e) { act = String((e && e.message) || e); }
        }
        const g2 = await api(env, "getChat", { chat_id: chat }).catch((e) => ({ err: String((e && e.message) || e) }));
        return json({ ok: true, chat, mode, act, title: (g1 && g1.title) || null, before: (g1 && g1.permissions) || g1.err || null, after: (g2 && g2.permissions) || g2.err || null });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "start") {
        const tg = Number(url.searchParams.get("to") || String(env.ADMIN_IDS || "0").split(",")[0] || 0);
        const kb = privateMenu(env, tg);
        return json({ ok: true, text: menuHomeText(env, false, "محمد"), kb: kb.map((r) => r.map((b) => ({ t: b.text, u: b.url || null, c: b.callback_data || null }))) });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "yt") {
        try {
          const addcid = url.searchParams.get("addcid");
          if (addcid) {
            const nm = url.searchParams.get("name") || "قناة";
            const act = url.searchParams.get("off") === "1" ? 0 : 1;
            await ytInit(env);
            await run(env, `INSERT INTO yt_channels (id, name, cid, active, sort, added_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, cid = excluded.cid, active = excluded.active`,
              url.searchParams.get("id") || addcid.slice(-6).toLowerCase(), nm, addcid, act, Number(url.searchParams.get("sort") || 1), Date.now());
            await run(env, `DELETE FROM xkv WHERE k = ?`, "ytc:" + addcid).catch(() => {});
          }
          const p = await ytPanel(env);
          return json({ ok: true, text: p.text, kb: p.kb, chans: await qa(env, `SELECT id, name, cid, active FROM yt_channels ORDER BY sort`) });
        } catch (e) { return json({ ok: false, error: String((e && e.message) || e).slice(0, 300) }); }
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "vid") {
        const t0 = Date.now();
        let out = null;
        try { out = await aiVideoGen(env, url.searchParams.get("q") || "a cat walking on a sunny street"); }
        catch (e) { out = { err: String((e && e.message) || e).slice(0, 200) }; }
        let vsent = null;
        if (out && out.bytes && url.searchParams.get("sendto")) {
          try { const r3 = await apiUpload(env, "sendVideo", { chat_id: Number(url.searchParams.get("sendto")), caption: "🎬 تجربة", supports_streaming: true }, "video", out.bytes, "video.mp4", "video/mp4"); vsent = { ok: true, id: r3 && r3.message_id }; }
          catch (e) { vsent = { ok: false, error: String((e && e.message) || e).slice(0, 160) }; }
        }
        const magic = out && out.bytes ? String.fromCharCode(...out.bytes.slice(4, 8)) : null;
        return json({ ok: true, vsent, magic, ms: Date.now() - t0, hasToken: !!env.HF_TOKEN, provider: (out && out.provider) || null, bytes: (out && out.bytes && out.bytes.length) || 0, err: (out && out.err) || null, last: await q1(env, `SELECT detail FROM errors WHERE kind = 'ai:vid' ORDER BY id DESC LIMIT 1`).catch(() => null) });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "text") {
        const out = {};
        for (const [nm, fn] of [["gemini", aiGemini], ["groq", aiGroq], ["workers", aiWorkers]]) {
          try { const t = await fn(env, "قول تمام بس", Date.now() + 20000); out[nm] = { ok: true, text: String(t).slice(0, 40) }; }
          catch (e) { out[nm] = { ok: false, err: String((e && e.message) || e).slice(0, 140) }; }
        }
        return json({ ok: true, aiModel: env.AI_MODEL || null, groqModel: env.GROQ_MODEL || null, has: { google: !!env.GOOGLE_AI_KEY, groq: !!env.GROQ_KEY, ai: !!env.AI }, providers: out });
      }
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && url.searchParams.get("probe") === "img") {
        const t0 = Date.now();
        const im = await aiImageGen(env, url.searchParams.get("q") || "a small red apple on a white table", url.searchParams.get("style") || "real", url.searchParams.get("size") || "sq");
        let sent = null;
        if (im && url.searchParams.get("sendto")) {
          const j0 = im.bytes[0] === 0xFF && im.bytes[1] === 0xD8, w0 = im.bytes[0] === 0x52 && im.bytes[1] === 0x49;
          try { const r2 = await apiUpload(env, "sendPhoto", { chat_id: Number(url.searchParams.get("sendto")), caption: "🎨 تجربة" }, "photo", im.bytes, j0 ? "image.jpg" : w0 ? "image.webp" : "image.png", j0 ? "image/jpeg" : w0 ? "image/webp" : "image/png"); sent = { ok: true, id: r2 && r2.message_id }; }
          catch (e) { sent = { ok: false, error: String((e && e.message) || e).slice(0, 160) }; }
        }
        return json({ ok: true, fails: IMG_LAST_FAILS, ms: Date.now() - t0, sent, provider: (im && im.provider) || null, bytes: (im && im.bytes && im.bytes.length) || 0, jpeg: !!(im && im.bytes && im.bytes[0] === 0xFF && im.bytes[1] === 0xD8), last: await q1(env, `SELECT detail FROM errors WHERE kind = 'ai:img' ORDER BY id DESC LIMIT 1`).catch(() => null) });
      }
      let dbg;
      if (url.pathname === "/health" && url.searchParams.get("k") === DBG_KEY && env.DB) { try { dbg = (await qa(env, `SELECT kind, detail, ts FROM errors WHERE kind LIKE 'ai:%' OR kind LIKE 'api:send%' ORDER BY id DESC LIMIT 14`)).map((r) => r.kind + " @" + new Date(r.ts).toISOString().slice(11, 19) + "Z: " + String(r.detail).slice(0, 260)); } catch (_) {} }
      return json({ ok: true, bot: title(env), version: VERSION, mode: "group-admin", ai: !!env.AI, recent: dbg });
    }

    if (url.pathname === "/purge/tick") {
      if (!env.WEBHOOK_SECRET || url.searchParams.get("k") !== env.WEBHOOK_SECRET) return json({ ok: false }, 403);
      const jobId = Number(url.searchParams.get("job"));
      if (!jobId) return json({ ok: false }, 400);
      await purgeRun(env, jobId, url.origin);
      return json({ ok: true });
    }

    if (url.pathname === "/admin/set-webhook") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      try {
        const result = await api(env, "setWebhook", {
          url: `${url.origin}/tg`,
          secret_token: env.WEBHOOK_SECRET,
          allowed_updates: ["message", "edited_message", "callback_query", "my_chat_member", "chat_member"],
          drop_pending_updates: true,
          max_connections: 40,
        });
        return json({ ok: true, result });
      } catch (e) { return json({ ok: false, error: String(e.message) }, 502); }
    }

    if (url.pathname === "/admin/webhook-info") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      try { return json({ ok: true, result: await api(env, "getWebhookInfo", {}) }); }
      catch (e) { return json({ ok: false, error: String(e.message) }, 502); }
    }

    if (url.pathname === "/admin/ai-models") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      const list = String(url.searchParams.get("list") || "").split(",").map((s) => s.trim()).filter(Boolean);
      const q2 = "قول تمام بس";
      const out = [];
      for (const m of list) {
        try {
          const d = await withTimeout(env.AI.run(m, { messages: [{ role: "user", content: q2 }], max_tokens: 20 }), 15000);
          out.push({ model: m, ok: true, text: String((d && (d.response || d.text)) || "").slice(0, 60) });
        } catch (e) { out.push({ model: m, ok: false, err: String((e && e.message) || e).slice(0, 90) }); }
      }
      return json({ ok: true, result: out });
    }

    if (url.pathname === "/admin/menu-preview") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      const staff = url.searchParams.get("staff") === "1";
      return json({
        ok: true,
        menu_text: menuHomeText(env, true, "محمد"),
        menu_buttons: menuKb(staff),
        help_admin: HELP_MOD,
        help_user: HELP_USER,
      });
    }

    if (url.pathname === "/admin/guess-preview") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      const target = Number(url.searchParams.get("target") || 50);
      const n = Number(url.searchParams.get("n") || 42);
      const tries = Number(url.searchParams.get("tries") || 1);
      return json({ ok: true, target, guess: n, tries, text: guessFeedbackText({ n: target, max: 7, tries }, n) });
    }

    if (url.pathname === "/admin/qbuild") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      const rec = REC_BY_ID[url.searchParams.get("rec") || "afasy"];
      const surah = Number(url.searchParams.get("surah") || 1);
      const from = Number(url.searchParams.get("from") || 1);
      const mb = Number(url.searchParams.get("mb") || 0);
      const ayahs = Number(url.searchParams.get("ayahs") || 0);
      const dry = url.searchParams.get("dry") === "1";
      const t0 = Date.now();
      try {
        if (dry) {
          const g = await qbGather(rec, surah, from, ayahs || QB_MAX_AYAHS, mb ? mb * 1024 * 1024 : QB_MAX_BYTES);
          return json({ ok: true, dry: true, bytes: g.bytes, ayahs: g.bufs.length, to: g.last, ms: Date.now() - t0 });
        }
        const r = await sendSurahPart(env, Number(env.ADMIN_IDS.split(",")[0]), rec, surah, from,
          { maxAyahs: ayahs || QB_MAX_AYAHS, maxBytes: mb ? mb * 1024 * 1024 : QB_MAX_BYTES });
        return json({ ok: true, ms: Date.now() - t0, sent: !!r });
      } catch (e) {
        return json({ ok: false, error: String((e && e.message) || e).slice(0, 200), ms: Date.now() - t0 }, 500);
      }
    }

    if (url.pathname === "/admin/sweep") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      const counts = async () => {
        const out = {};
        for (const t of ["msglog", "ai_mem", "ai_log", "ai_quota"]) {
          const r = await q1(env, `SELECT count(*) AS c FROM ${t}`).catch(() => null);
          out[t] = r ? Number(r.c) : -1;
        }
        return out;
      };
      const before = await counts();
      await dataSweep(env);
      const after = await counts();
      return json({ ok: true, before, after });
    }

    if (url.pathname === "/admin/probe") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      const out = { build: "p16", up: typeof apiUploadOnce === "function", image: null, voice: null, text: null };
      try {
        const img = await aiImageGen(env, url.searchParams.get("img") || "a small red apple on a white table", "anime", "tall");
        out.image = img ? { ok: true, bytes: img.bytes.length } : { ok: false, last: await q1(env, `SELECT detail FROM errors WHERE kind = 'ai:img' ORDER BY id DESC LIMIT 1`).catch(() => null) };
        if (img && url.searchParams.get("send") === "1") {
          const to = Number(url.searchParams.get("to") || 9023382366);
          try {
            const r2 = await apiUpload(env, "sendPhoto", { chat_id: to, caption: "🎨 تجربة" }, "photo", img.bytes, "image.png", "image/png");
            out.image.sent = { ok: true, message_id: r2 && r2.message_id };
          } catch (e) { out.image.sent = { ok: false, error: String((e && e.message) || e).slice(0, 200) }; }
        }
      } catch (e) { out.image = { ok: false, error: String((e && e.message) || e).slice(0, 300) }; }
      try {
        const sr = 16000, n = sr / 2, buf = new Uint8Array(44 + n * 2);
        const dv = new DataView(buf.buffer);
        const w = (o, str) => { for (let i = 0; i < str.length; i++) buf[o + i] = str.charCodeAt(i); };
        w(0, "RIFF"); dv.setUint32(4, 36 + n * 2, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true);
        dv.setUint16(20, 1, true); dv.setUint16(22, 1, true); dv.setUint32(24, sr, true);
        dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
        w(36, "data"); dv.setUint32(40, n * 2, true);
        for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.round(3000 * Math.sin(2 * Math.PI * 440 * i / sr)), true);
        const t = await aiTranscribe(env, buf, "t.wav", "audio/wav");
        out.voice = { ok: !!t, text: String(t || "").slice(0, 80) };
      } catch (e) { out.voice = { ok: false, error: String(e.message || e).slice(0, 120) }; }
      try {
        const r = await aiComplete(env, { messages: [{ role: "user", content: "قول كلمة واحدة بالعامية" }] });
        out.text = r ? { ok: true, provider: r.provider, sample: r.text.slice(0, 60) } : { ok: false };
      } catch (e) { out.text = { ok: false, error: String(e.message || e).slice(0, 120) }; }
      return json(out);
    }

    if (url.pathname === "/admin/ai-test") {
      if (!env.ADMIN_KEY || url.searchParams.get("key") !== env.ADMIN_KEY) return json({ ok: false, error: "forbidden" }, 403);
      const probe = (url.searchParams.get("q") || "عرّفني بنفسك في سطر").slice(0, 400);
      const only = url.searchParams.get("only");
      if (only) {
        const p = AI_PROVIDERS.find((x) => x.id === only);
        if (!p) return json({ ok: false, error: "unknown provider" }, 400);
        try {
          const t = await p.fn(env, probe);
          return json({ ok: true, result: { provider: only, usable: !brokenReply(t, probe), text: String(t).slice(0, 400) } });
        } catch (e) {
          return json({ ok: true, result: { provider: only, usable: false, error: String((e && e.message) || e) } });
        }
      }
      const r = await aiReply(env, probe, 0);
      return json({ ok: true, result: r ? { provider: r.provider, usable: true, text: r.text.slice(0, 400) } : { usable: false, error: "all-providers-failed" } });
    }

    if (url.pathname !== "/tg" || request.method !== "POST") return new Response("Not found", { status: 404 });

    if (env.WEBHOOK_SECRET) {
      if (request.headers.get("x-telegram-bot-api-secret-token") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
    }

    let update = null;
    try { update = await request.json(); } catch (_) { return json({ ok: true }); }

    const tgId = update.message ? update.message.from.id
      : update.callback_query ? update.callback_query.from.id : null;

    try {
      await handleUpdate(env, update);
    } catch (e) {
      await run(env, `INSERT INTO errors (tg_id, kind, detail) VALUES (?, ?, ?)`,
        tgId || null, "update", String((e && e.message) || e).slice(0, 500));
      if (tgId) {
        await send(env, tgId, `حصلت مشكلة صغيرة 🙏 جرّب تاني.`).catch(() => {});
      }
    }

    return json({ ok: true });
  },

  async scheduled(event, env, ctx) {
    if (!env.DB) return;
    ctx.waitUntil(runCron(env).catch(() => {}));
  },
};

/* ==================== سجل محادثات البوت (مجهول) ==================== */
var __IN = { on: false, chat: 0, title: "", uid: 0, text: "", done: false };
var __PEND = [];
async function __bhash(uid) {
  try {
    const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("bot|" + uid));
    return Array.from(new Uint8Array(b)).slice(0, 6).map(function (x) { return x.toString(16).padStart(2, "0"); }).join("");
  } catch (e) { return ""; }
}
function __bday() { return new Date().toISOString().slice(0, 10); }
async function __blog(env, o) {
  if (!env || !env.LOGDB) return;
  try {
    const dev = await __bhash(o.uid);
    const st = [env.LOGDB.prepare("INSERT INTO turns (app,ts,device,subject,lesson,question,answer,model,cached,path) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind("bot", Date.now(), dev, String(o.chat || "").slice(0, 160), "", String(o.q || "").slice(0, 2000), String(o.a || "").slice(0, 6000), "", 0, String(o.chatId || "").slice(0, 40))];
    if (dev) st.push(env.LOGDB.prepare("INSERT OR IGNORE INTO devices (app,device,day,first_seen,last_seen) VALUES (?,?,?,?,?)").bind("bot", dev, __bday(), Date.now(), Date.now()));
    await env.LOGDB.batch(st);
  } catch (e) {}
}
var __S0 = send;
send = function (env, chatId, text, keyboard, extra) {
  try {
    if (__IN.on && !__IN.done && Number(__IN.chat) === Number(chatId)) {
      __IN.done = true;
      const plain = String(text == null ? "" : text).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      __PEND.push(__blog(env, { q: __IN.text, a: plain, chat: __IN.title, uid: __IN.uid, chatId: __IN.chat }));
    }
  } catch (e) {}
  return __S0(env, chatId, text, keyboard, extra);
};
var __HU0 = handleUpdate;
handleUpdate = async function (env, update) {
  try {
    const msg = update && update.message;
    const cb = update && update.callback_query;
    const from = (msg && msg.from) || (cb && cb.from) || null;
    const chat = (msg && msg.chat) || (cb && cb.message && cb.message.chat) || null;
    if (chat && from) {
      let txt = "";
      if (msg) {
        if (msg.text) txt = msg.text;
        else if (msg.caption) txt = "[media] " + msg.caption;
        else if (msg.photo) txt = "[photo]";
        else if (msg.document) txt = "[file] " + (msg.document.file_name || "");
        else if (msg.voice) txt = "[voice]";
        else if (msg.video) txt = "[video]";
        else txt = "[other]";
      } else if (cb) txt = "[button] " + String(cb.data || "");
      __IN = { on: true, chat: chat.id, title: chat.title || chat.username || ("chat " + chat.id), uid: from.id, text: txt, done: false };
    } else {
      __IN = { on: false, chat: 0, title: "", uid: 0, text: "", done: false };
    }
  } catch (e) {}
  try {
    return await __HU0(env, update);
  } finally {
    try {
      __IN.on = false;
      const p = __PEND; __PEND = [];
      if (p.length) { try { await Promise.all(p); } catch (e) {} }
    } catch (e) {}
  }
};
