import assert from "node:assert/strict";
import { test } from "node:test";
import { toLocal } from "../src/time.js";
import { chat, get, posts, requests, say, start, use } from "./harness.js";

start(8794);

const result = () => JSON.parse(requests.at(-1).messages.at(-1).content[0].content);
const publish = (input) =>
  chat(
    "ارفعه",
    use("buffer_post", { channel_ids: ["ig"], text: "كابشن", design_ids: [1], when: "queue", ...input }),
    say("تم"),
  );

test("queues a carousel on Instagram with images Buffer can fetch", async () => {
  for (const format of ["post", "post", "story"]) {
    await chat("تصميم", use("create_design", { title: "t", format, html: "<h1>روتين</h1>" }), say("تمام"));
  }
  await publish({ design_ids: [1, 2] });
  const { key, assets, ...post } = posts.at(-1);
  assert.equal(key, "Bearer buffer-key");
  assert.deepEqual(post, {
    channelId: "ig",
    text: "كابشن",
    schedulingType: "automatic",
    mode: "addToQueue",
    metadata: { instagram: { type: "post", shouldShareToFeed: true } },
  });
  assert.equal(assets.length, 2);
  const { pathname } = new URL(assets[0].image.url);
  const image = await get(pathname);
  assert.equal(image.headers.get("content-type"), "image/jpeg");
  assert.ok((await image.arrayBuffer()).byteLength > 1000);
  assert.equal((await get(`/media/${"0".repeat(32)}.jpg`)).status, 404);
});

test("supports stories, drafts, posting now and set times", async () => {
  await publish({ design_ids: [3], when: "now" });
  assert.equal(posts.at(-1).metadata.instagram.type, "story");
  assert.equal(posts.at(-1).mode, "shareNow");
  await publish({ when: "draft" });
  assert.equal(posts.at(-1).saveToDraft, true);
  const at = toLocal(Date.now() + 86400000, "Africa/Cairo");
  await publish({ when: at });
  assert.equal(posts.at(-1).mode, "customScheduled");
  assert.equal(toLocal(Date.parse(posts.at(-1).dueAt), "Africa/Cairo"), at);
  assert.equal(result().results[0].dueAt, at);
});

test("reports each account separately", async () => {
  await publish({ channel_ids: ["ig", "tt"] });
  const [ig, tt] = result().results;
  assert.equal(ig.ok, true);
  assert.match(tt.error, /TikTok is disconnected/);
  assert.equal(posts.at(-1).metadata, undefined);
});

test("posts nothing when the request is wrong", async () => {
  const n = posts.length;
  await publish({ when: "2020-01-01T09:00" });
  await publish({ channel_ids: ["ig", "unknown"] });
  await publish({ design_ids: [99] });
  assert.equal(posts.length, n);
});
