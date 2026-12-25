const LIMIT = 4096;

export class Telegram {
  constructor(env) {
    this.base = env.TELEGRAM_API_BASE || "https://api.telegram.org";
    this.token = env.TELEGRAM_BOT_TOKEN;
  }

  async call(method, body) {
    const res = await fetch(`${this.base}/bot${this.token}/${method}`, {
      method: "POST",
      ...(body instanceof FormData
        ? { body }
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
    const data = await res.json();
    if (!data.ok) throw new Error(`Telegram ${method}: ${data.description}`);
    return data.result;
  }

  /** `buttons`, when given, go under the last part. */
  async send(chatId, text, buttons) {
    const parts = split(text);
    for (const [i, part] of parts.entries()) {
      const markup = buttons && i === parts.length - 1 && { reply_markup: { inline_keyboard: buttons } };
      await this.call("sendMessage", { chat_id: chatId, text: part, ...markup });
    }
  }

  /** By default images go twice: as photos to look at, and as files, which Telegram doesn't shrink. */
  async sendImages(chatId, images, types = ["photo", "document"]) {
    for (const type of types) {
      const form = new FormData();
      form.set("chat_id", chatId);
      const name = (i) => `design-${images[i].id}.jpg`;
      const file = (i) => new File([Buffer.from(images[i].data, "base64")], name(i), { type: "image/jpeg" });
      if (images.length === 1) {
        form.set(type, file(0));
        await this.call(type === "photo" ? "sendPhoto" : "sendDocument", form);
      } else {
        form.set("media", JSON.stringify(images.map((_, i) => ({ type, media: `attach://file${i}` }))));
        images.forEach((_, i) => form.set(`file${i}`, file(i)));
        await this.call("sendMediaGroup", form);
      }
    }
  }

  async download(fileId) {
    const { file_path } = await this.call("getFile", { file_id: fileId });
    const res = await fetch(`${this.base}/file/bot${this.token}/${file_path}`);
    if (!res.ok) throw new Error(`Telegram file download: ${res.status}`);
    return Buffer.from(await res.arrayBuffer()).toString("base64");
  }
}

/** Split long text at a line break or space where possible. */
export function split(text, limit = LIMIT) {
  const parts = [];
  let rest = text.trim();
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Telegram echoes this value on each webhook call, which proves the call is genuine. */
export async function webhookSecret(token) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`webhook:${token}`));
  return Buffer.from(hash).toString("hex");
}
