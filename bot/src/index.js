import { DurableObject } from "cloudflare:workers";
import { answer, explain, publishApproved } from "./claude.js";
import { Store } from "./store.js";
import { Telegram, webhookSecret } from "./telegram.js";

const HELP = `أهلاً! أنا المساعد الشخصي بتاعك 👋

ابعت كلام عادي أو رسالة صوتية أو صورة، مثلاً:
• فكّرني بكرة الساعة 5 أكلم الدكتور
• ضيف على المهام: أبعت الفاتورة
• افتكر إن مقاس الجزمة 39
• كل يوم الساعة 9 الصبح ابعتلي مهامي
• دوّرلي على أحسن كافيهات هادية في المعادي

وللمحتوى والديزاين:
• اعملي بوست عن روتين البشرة في الشتا
• كاروسيل 5 صور عن تنسيق البيج
• سكريبت ريل 30 ثانية عن شنطة السفر
• كل يوم الساعة 10 الصبح ابعتلي بوست بالديزاين والكابشن
ولو بعت صورة، أقدر أستخدمها جوه الديزاين.

وللنشر من خلال Buffer:
• كل بوست بيوصلك ومعاه زرار موافقة، ولما توافق ينزل على صفحة الفيسبوك على طول
• نزّله على انستجرام بكرة الساعة 7 بالليل
• كل يوم الساعة 10 الصبح جهّزلي بوست أوافق عليه

/content بوست جديد دلوقتي
/list المهام والتذكيرات والملاحظات
/new محادثة جديدة (المهام والتذكيرات والملاحظات بتفضل محفوظة)`;

const REQUIRED = ["TELEGRAM_BOT_TOKEN", "ANTHROPIC_API_KEY", "OWNER_ID"];
const MAX_VOICE_SECONDS = 600;
const CONTENT_REQUEST = "اعملي بوست جديد للنشر النهارده: الديزاين والكابشن والهاشتاجات. اختار الفكرة بنفسك.";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/setup") return setup(url, env);
    if (request.method === "POST" && url.pathname === "/webhook") return webhook(request, env, ctx);
    const media = /^\/media\/([0-9a-f]{32})\.jpg$/.exec(url.pathname);
    if (media && (request.method === "GET" || request.method === "HEAD")) return image(media[1], env);
    return new Response("Not found", { status: 404 });
  },
};

const assistant = (env) => env.ASSISTANT.get(env.ASSISTANT.idFromName("owner"));

/** Serves a design to Buffer, which fetches it when the post is due. */
async function image(token, env) {
  const data = await assistant(env).media(token);
  if (!data) return new Response("Not found", { status: 404 });
  return new Response(data, { headers: { "content-type": "image/jpeg", "cache-control": "public, max-age=86400" } });
}

/** Connects Telegram to this Worker. Safe to open more than once, by anyone. */
async function setup(url, env) {
  const lines = REQUIRED.map((name) => `${env[name] ? "✅" : "❌"} ${name}`);
  lines.push(env.BUFFER_API_KEY ? "✅ BUFFER_API_KEY" : "➖ BUFFER_API_KEY (اختياري، للنشر من خلال Buffer)");
  lines.push(env.GEMINI_API_KEY ? "✅ GEMINI_API_KEY" : "➖ GEMINI_API_KEY (اختياري، للصور والمحتوى من Gemini)");
  if (env.TELEGRAM_BOT_TOKEN) {
    try {
      const telegram = new Telegram(env);
      await telegram.call("setWebhook", {
        url: `${url.origin}/webhook`,
        secret_token: await webhookSecret(env.TELEGRAM_BOT_TOKEN),
        allowed_updates: ["message", "callback_query"],
      });
      await telegram.call("setMyCommands", {
        commands: [
          { command: "content", description: "بوست جديد: ديزاين وكابشن" },
          { command: "list", description: "المهام والتذكيرات والملاحظات" },
          { command: "new", description: "محادثة جديدة" },
          { command: "help", description: "بتعمل إيه؟" },
        ],
      });
      lines.push("✅ Telegram متوصل");
    } catch (error) {
      console.error(error);
      lines.push("❌ Telegram رفض الاتصال. راجع TELEGRAM_BOT_TOKEN");
    }
  }
  return new Response(lines.join("\n"), { headers: { "content-type": "text/plain; charset=utf-8" } });
}

async function webhook(request, env, ctx) {
  if (!env.TELEGRAM_BOT_TOKEN) return new Response("Not configured", { status: 503 });
  const secret = request.headers.get("x-telegram-bot-api-secret-token");
  if (secret !== (await webhookSecret(env.TELEGRAM_BOT_TOKEN))) return new Response("Forbidden", { status: 403 });

  const { update_id, message, callback_query: button } = await request.json();
  const from = button?.from ?? message?.from;
  if (!from || (message && message.chat.type !== "private")) return new Response("ok");

  if (!env.OWNER_ID) {
    if (!message) return new Response("ok");
    // First run: tell the owner the number to save as OWNER_ID.
    const text = `الـ ID بتاعك هو: ${from.id}\nاحفظه في Cloudflare باسم OWNER_ID وابعت /start تاني.`;
    ctx.waitUntil(new Telegram(env).send(message.chat.id, text));
  } else if (String(from.id) === env.OWNER_ID.trim()) {
    await assistant(env).receive(update_id, message ?? { button }, new URL(request.url).origin);
  }
  return new Response("ok");
}

/**
 * One instance holds all of the owner's data. Work runs in the alarm, which may
 * take minutes, so Telegram gets its answer at once and never times out.
 */
export class Assistant extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new Store(ctx.storage.sql, env.TIMEZONE);
    this.telegram = new Telegram(env);
    this.owner = env.OWNER_ID?.trim();
  }

  media(token) {
    return this.store.media(token);
  }

  async receive(updateId, message, origin) {
    this.store.origin = origin;
    if (this.store.enqueue(updateId, message)) await this.ctx.storage.setAlarm(Date.now());
  }

  async alarm() {
    let retryAt = 0;
    try {
      await this.sendReminders();
    } catch (error) {
      console.error(error);
      retryAt = Date.now() + 60_000;
    }

    const item = this.store.nextQueued();
    if (item) {
      try {
        // A second attempt means the first was cut off midway. Repeating it could save things twice.
        if (item.attempts > 0) {
          await this.say(
            item.message.button
              ? "النشر اتقطع في النص. راجع Buffer الأول عشان تتأكد إذا كان البوست نزل ولا لأ."
              : "الرسالة اللي فاتت اتقطعت قبل ما أخلصها. راجع /list وابعتها تاني لو لسه محتاجها.",
          );
        } else await this.handle(item.message);
      } catch (error) {
        console.error(error);
        await this.say(explain(error)).catch(console.error);
      }
      this.store.dequeue(item.id);
    }

    const wake = this.store.nextWake(Date.now());
    if (wake !== null) await this.ctx.storage.setAlarm(Math.max(wake, item ? 0 : retryAt));
  }

  say(text) {
    return this.telegram.send(this.owner, text);
  }

  async sendReminders() {
    for (const reminder of this.store.dueReminders(Date.now())) {
      if (reminder.kind === "prompt") {
        // Advance first: a failing prompt must not run, and bill, again and again.
        this.store.advance(reminder, Date.now());
        const text = `[Scheduled task, set earlier by the owner] ${reminder.text}`;
        try {
          await this.reply([{ type: "text", text }], text);
        } catch (error) {
          console.error(error);
          await this.say(`⏰ ${reminder.text}\n\n${explain(error)}`);
        }
      } else {
        // Send first: a reminder that fails to send stays due and is tried again.
        await this.say(`⏰ ${reminder.text}`);
        this.store.advance(reminder, Date.now());
        this.store.addExchange("[A reminder came due]", `⏰ ${reminder.text}`);
      }
    }
  }

  /** A tap on a button under a proposed post. */
  async decide(button) {
    const [, action, id] = /^(approve|change|cancel):(\d+)$/.exec(button.data ?? "") ?? [];
    // Only cosmetic, and Telegram refuses it for old buttons.
    await this.telegram.call("answerCallbackQuery", { callback_query_id: button.id }).catch(console.error);
    if (button.message) {
      const { chat, message_id } = button.message;
      await this.telegram.call("editMessageReplyMarkup", { chat_id: chat.id, message_id }).catch(console.error);
    }
    const post = action && this.store.takeProposal(Number(id));
    if (!post) return this.say("البوست ده اتاخد فيه قرار قبل كده.");

    let result;
    if (action === "approve") {
      try {
        result = await publishApproved(this.env, post);
      } catch (error) {
        console.error(error);
        result = `❌ ما اتنشرش: معاد البوست (${post.when.replace("T", " ")}) فات. قولّي معاد جديد.`;
      }
    } else if (action === "change") result = "تحب أغيّر إيه؟ الصورة ولا الكلام ولا الاتنين؟";
    else result = "اتلغى، ومفيش حاجة اتنشرت.";
    this.store.addExchange(`[The owner pressed "${action}" on this proposed post] ${post.text}`, result);
    await this.say(result);
  }

  async handle(message) {
    if (message.button) return this.decide(message.button);
    const text = message.text ?? message.caption ?? "";
    switch (text.trim().split(/[\s@]/)[0]) {
      case "/start":
      case "/help": return this.say(HELP);
      case "/list": return this.say(this.overview());
      case "/new":
        this.store.clearHistory();
        return this.say("بدأنا محادثة جديدة ✨");
    }

    if (/^\/content\b/.test(text)) {
      const topic = text.replace(/^\/content(@\w+)?/, "").trim();
      const request = topic ? `${CONTENT_REQUEST} الموضوع: ${topic}` : CONTENT_REQUEST;
      return this.reply([{ type: "text", text: request }], request);
    }

    const from = message.forward_origin ? "[Forwarded message] " : "";
    if (message.photo) {
      const { file_id } = message.photo.at(-1);
      const data = await this.telegram.download(file_id);
      const record = `${from}[Photo id ${this.store.addPhoto(file_id)}] ${text}`.trim();
      const image = { type: "image", source: { type: "base64", media_type: "image/jpeg", data } };
      return this.reply([image, { type: "text", text: record }], record);
    }
    if (message.voice) {
      if (message.voice.duration > MAX_VOICE_SECONDS) return this.say("الرسالة الصوتية طويلة. أقصى مدة 10 دقايق.");
      const audio = await this.telegram.download(message.voice.file_id);
      const result = await this.env.AI.run("@cf/openai/whisper-large-v3-turbo", { audio });
      const heard = result.text?.trim();
      if (!heard) return this.say("ما قدرتش أسمع الرسالة الصوتية كويس. ممكن تتبعت تاني؟");
      const record = `${from}[Voice note, transcribed automatically] ${heard}`;
      return this.reply([{ type: "text", text: record }], record);
    }
    if (!text.trim()) return this.say("بفهم الكلام والصور والرسايل الصوتية بس لحد دلوقتي.");
    return this.reply([{ type: "text", text: from + text }], from + text);
  }

  async reply(content, record) {
    const typing = () => this.telegram.call("sendChatAction", { chat_id: this.owner, action: "typing" }).catch(() => {});
    typing();
    const timer = setInterval(typing, 4500);
    try {
      await this.say(await answer({ env: this.env, store: this.store, telegram: this.telegram, content, record }));
    } finally {
      clearInterval(timer);
    }
  }

  overview() {
    const repeats = { none: "", daily: " (يومياً)", weekly: " (أسبوعياً)", monthly: " (شهرياً)", yearly: " (سنوياً)" };
    const section = (title, rows) => `${title}\n${rows.length ? rows.map((r) => `• ${r}`).join("\n") : "لا يوجد"}`;
    return [
      section("📋 المهام", this.store.list("tasks").map((t) => t.text)),
      section("⏰ التذكيرات", this.store.reminders().map((r) => `${r.at.replace("T", " ")}${repeats[r.repeat]}: ${r.text}`)),
      section("📝 الملاحظات", this.store.list("notes").map((n) => n.text)),
    ].join("\n\n");
  }
}
