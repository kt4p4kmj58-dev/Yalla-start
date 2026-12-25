import assert from "node:assert/strict";
import { test } from "node:test";
import { webhookSecret } from "../src/telegram.js";
import { TOKEN, calls, chat, get, post, requests, say, sent, sleep, start, state, use } from "./harness.js";

start(8797);

test("setup registers the webhook", async () => {
  const page = await (await get("/setup")).text();
  assert.ok(!page.includes("❌"), page);
  assert.equal(calls.find((c) => c.method === "setWebhook").body.secret_token, await webhookSecret(TOKEN));
});

test("ignores forged calls and strangers", async () => {
  assert.equal((await post({ text: "hi" }, { secret: "wrong" })).status, 403);
  assert.equal((await post({ text: "hi" }, { from: 7 })).status, 200);
  await sleep(500);
  assert.equal(sent.length, 0);
  assert.equal(requests.length, 0);
});

test("saves a task through a tool and remembers the conversation", async () => {
  assert.equal(await chat("ضيف مهمة", use("add_task", { text: "أبعت الفاتورة" }), say("تمام")), "تمام");
  assert.equal(requests.at(-1).messages.at(-1).content[0].content, '{"id":1,"text":"أبعت الفاتورة"}');
  assert.match(await chat("/list"), /أبعت الفاتورة/);
  await chat("إيه الأخبار؟", say("كويس"));
  const { messages } = requests.at(-1);
  assert.deepEqual(messages.map((m) => m.role), ["user", "assistant", "user"]);
  assert.match(messages[2].content.at(-1).text, /أبعت الفاتورة/);
});

test("handles each Telegram update once", async () => {
  await chat("مرة", say("واحد"));
  const n = sent.length;
  await post({ text: "مرة" }, { id: state.updateId });
  await sleep(500);
  assert.equal(sent.length, n);
});

test("reports bad tool input back to Claude", async () => {
  const past = { text: "x", at: "2020-01-01T09:00", repeat: "none", kind: "message" };
  await chat("فكرني", use("set_reminder", past), say("الوقت فات"));
  const result = requests.at(-1).messages.at(-1).content[0];
  assert.equal(result.is_error, true);
  assert.match(result.content, /in the past/);
});

test("passes photos to Claude", async () => {
  await chat({ photo: [{ file_id: "s" }, { file_id: "l" }], caption: "إيه ده؟" }, say("صورة"));
  const [image] = requests.at(-1).messages.at(-1).content;
  assert.equal(Buffer.from(image.source.data, "base64").toString(), "jpeg-bytes");
});

test("explains errors and keeps working", async () => {
  assert.match(await chat("خطأ"), /مشكلة/);
  assert.equal(await chat("تاني", say("رجعت")), "رجعت");
});

test("accepts updates after Telegram restarts its numbering", async () => {
  state.updateId = 5;
  assert.equal(await chat("رجعت", say("أهلاً")), "أهلاً");
});
