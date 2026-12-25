import assert from "node:assert/strict";
import { test } from "node:test";
import { toLocal } from "../src/time.js";
import { calls, chat, gemini, get, posts, press, requests, say, sent, start, until, use } from "./harness.js";

start(8794);

const answers = () => requests.at(-1).messages.at(-1).content[0];

/** Have Claude propose a post and wait until the whole turn is over. */
async function propose(input) {
  const done = `done ${Math.random()}`;
  const post = { channel_ids: ["fb"], text: "كابشن", design_ids: [1], when: "now", ...input };
  await chat("بوست", use("propose_post", post), say(done));
  await until(() => sent.at(-1).text === done, "the end of the turn");
}

test("makes the caption and picture with Gemini", async () => {
  await chat(
    "/content",
    use("gemini_write", { brief: "اكتب كابشن" }),
    use("gemini_image", { title: "t", format: "post", prompt: "A cream jar" }),
    say("تمام"),
  );
  assert.equal(gemini[0].key, "gemini-key");
  assert.match(gemini[0].url, /gemini-flash-latest:generateContent$/);
  assert.equal(gemini[1].generationConfig.imageConfig.aspectRatio, "4:5");
  assert.deepEqual(JSON.parse(requests.at(-2).messages.at(-1).content[0].content), { text: "كابشن من Gemini" });
  const [ids, picture] = answers().content;
  assert.equal(ids.text, "Image id: 1. Design id: 1");
  assert.equal(picture.source.media_type, "image/jpeg");
});

test("publishes to the Facebook page only after approval, and only once", async () => {
  await propose();
  assert.equal(posts.length, 0);
  assert.equal(calls.filter((c) => c.method === "sendPhoto").length, 1);
  await press("approve", 7);
  assert.equal(posts.length, 0, "a stranger approved the post");

  assert.match(await press("approve"), /✅ facebook: Brand Marwa: اتبعت للنشر/);
  const [{ key, assets, ...post }] = posts;
  assert.equal(key, "Bearer buffer-key");
  assert.deepEqual(post, {
    channelId: "fb",
    text: "كابشن",
    schedulingType: "automatic",
    mode: "shareNow",
    metadata: { facebook: { type: "post" } },
  });
  const image = await get(new URL(assets[0].image.url).pathname);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.ok((await image.arrayBuffer()).byteLength > 1000);
  assert.equal((await get(`/media/${"0".repeat(32)}.jpg`)).status, 404);

  assert.match(await press("approve"), /قبل كده/);
  assert.equal(posts.length, 1);
});

test("change and cancel publish nothing, and Claude learns the decision", async () => {
  const n = posts.length;
  await propose();
  assert.match(await press("change"), /أغيّر/);
  await propose();
  assert.match(await press("cancel"), /اتلغى/);
  assert.equal(posts.length, n);
  await chat("طيب", say("ماشي"));
  assert.match(JSON.stringify(requests.at(-1).messages), /pressed \\\\?"cancel/);
});

test("lays text over a generated picture, and posts carousels, stories and drafts", async () => {
  const design = (format) =>
    use("create_design", { title: "t", format, html: '<img src="{{image:1}}"><h1>روتين</h1>' });
  await chat("تصميم", design("post"), say("تمام"));
  assert.equal(answers().is_error, undefined);
  await chat("ستوري", design("story"), say("تمام"));

  await propose({ channel_ids: ["ig"], design_ids: [1, 2], when: "queue" });
  await press("approve");
  assert.equal(posts.at(-1).assets.length, 2);
  assert.equal(posts.at(-1).mode, "addToQueue");
  assert.deepEqual(posts.at(-1).metadata.instagram, { type: "post", shouldShareToFeed: true });

  await propose({ design_ids: [3], when: "draft" });
  await press("approve");
  assert.equal(posts.at(-1).metadata.facebook.type, "story");
  assert.equal(posts.at(-1).saveToDraft, true);
});

test("schedules in local time and reports each account separately", async () => {
  const at = toLocal(Date.now() + 86400000, "Africa/Cairo");
  await propose({ channel_ids: ["fb", "tt"], when: at });
  const result = await press("approve");
  assert.ok(result.includes(`✅ facebook: Brand Marwa: اتجدول (${at.replace("T", " ")})`), result);
  assert.match(result, /❌ tiktok[^]*TikTok is disconnected/);
  assert.equal(toLocal(Date.parse(posts.at(-1).dueAt), "Africa/Cairo"), at);
});

test("shows no buttons for a request that is wrong", async () => {
  const buttons = () => sent.filter((m) => m.reply_markup).length;
  const n = buttons();
  await propose({ when: "2020-01-01T09:00" });
  await propose({ channel_ids: ["unknown"] });
  await propose({ design_ids: [99] });
  assert.equal(buttons(), n);
});
