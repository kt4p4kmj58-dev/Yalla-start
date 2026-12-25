import assert from "node:assert/strict";
import { test } from "node:test";
import { calls, chat, requests, say, start, use } from "./harness.js";

start(8796);

const design = (html, format = "post") => use("create_design", { title: "روتين", format, html });
const lastResult = () => requests.at(-1).messages.at(-1).content[0];

/** Width and height from a JPEG's frame header. */
function size(jpeg) {
  for (let i = 2; i < jpeg.length; i += 2 + jpeg.readUInt16BE(i + 2)) {
    if (jpeg[i + 1] >= 0xc0 && jpeg[i + 1] <= 0xc2) return [jpeg.readUInt16BE(i + 7), jpeg.readUInt16BE(i + 5)];
  }
}

test("draws a design, shows it to Claude and sends it", async () => {
  await chat({ photo: [{ file_id: "l" }] }, say("حلوة"));
  const html = '<img src="{{photo:1}}"><h1 dir="rtl">روتين الشتا</h1>';
  assert.equal(await chat("/content", design(html), use("send_designs", { ids: [1] }), say("الكابشن")), "الكابشن");

  const [, shown] = requests.at(-2).messages.at(-1).content[0].content;
  assert.deepEqual(size(Buffer.from(shown.source.data, "base64")), [1080, 1350]);
  const [photo, file] = calls.filter((c) => /sendPhoto|sendDocument/.test(c.method));
  assert.equal(photo.body.chat_id, "42");
  assert.equal(file.body.document.size, Buffer.from(shown.source.data, "base64").length);
});

test("sends several designs as one album, redrawing older ones", async () => {
  await chat("كاروسيل", design("<h1>2</h1>", "square"), use("send_designs", { ids: [1, 2] }), say("تمام"));
  const albums = calls.filter((c) => c.method === "sendMediaGroup");
  assert.deepEqual(
    albums.map((c) => JSON.parse(c.body.media).map((m) => m.type)),
    [
      ["photo", "photo"],
      ["document", "document"],
    ],
  );
  assert.ok(albums[0].body.file0.size > 1000 && albums[0].body.file1.size > 1000);
});

test("reads back an earlier design for editing", async () => {
  await chat("غيّر اللون", use("get_design", { id: 2 }), say("حاضر"));
  assert.equal(JSON.parse(lastResult().content).html, "<h1>2</h1>");
});

test("reports designs that can't be made", async () => {
  await chat("تصميم", design("{{photo:99}}"), say("ابعت الصورة"));
  assert.match(lastResult().content, /No photo with id 99/);
  await chat("ابعت", use("send_designs", { ids: [] }), say("مفيش"));
  assert.equal(lastResult().is_error, true);
});

test("text is visible in every brand font", async () => {
  const drawn = async (text, font) => {
    await chat("تصميم", design(`<p style="font:80px '${font}', monospace">${text}</p>`), say("تمام"));
    return lastResult().content[1].source.data;
  };
  const blank = await drawn("", "Cairo");
  for (const [text, font] of [
    ["روتين", "Cairo"],
    ["MARWA", "Bodoni Moda"],
    ["marwa", "Jost"],
  ]) {
    const image = await drawn(text, font);
    assert.notEqual(image, blank, `${font} is invisible`);
    assert.notEqual(image, await drawn(text, "No Such Font"), `${font} is not loaded`);
  }
});
