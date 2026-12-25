// Test harness: runs the real Worker in Cloudflare's local runtime against fake Telegram and Claude servers.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before } from "node:test";
import { fileURLToPath } from "node:url";
import { webhookSecret } from "../src/telegram.js";

const root = fileURLToPath(new URL("..", import.meta.url));
let PORT;
const TOKEN = "123:test";
const OWNER = 42;
const sent = []; // sendMessage bodies
const gemini = []; // requests to Gemini
const posts = []; // posts created in Buffer
const CHANNELS = [
  { id: "fb", name: "Brand Marwa", service: "facebook" },
  { id: "ig", name: "brandmarwa", service: "instagram" },
  { id: "tt", name: "brandmarwa", service: "tiktok" },
];
const calls = []; // other Telegram methods
const requests = []; // Claude request bodies
const state = { failSends: 0, updateId: 100, script: [] };
let worker, fake, dir;

const say = (text) => ({ stop_reason: "end_turn", content: [{ type: "text", text }] });
const use = (name, input) => ({ stop_reason: "tool_use", content: [{ type: "tool_use", id: "toolu_1", name, input }] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A 1x1 image, standing in for a photo the owner sent.
const PHOTO = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
  "base64",
);

/** Encode a response the way the Claude API streams it. */
function stream({ stop_reason, content }) {
  const message = {
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: "fake",
    content: [],
    stop_reason: null,
    usage: { input_tokens: 1, output_tokens: 1 },
  };
  const events = [{ type: "message_start", message }];
  content.forEach((block, index) => {
    const isText = block.type === "text";
    events.push(
      { type: "content_block_start", index, content_block: isText ? { ...block, text: "" } : { ...block, input: {} } },
      {
        type: "content_block_delta",
        index,
        delta: isText
          ? { type: "text_delta", text: block.text }
          : { type: "input_json_delta", partial_json: JSON.stringify(block.input) },
      },
      { type: "content_block_stop", index },
    );
  });
  events.push(
    { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 1 } },
    { type: "message_stop" },
  );
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

async function until(check, what, timeout = 60000) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(50)) {
    const value = await check();
    if (value) return value;
  }
  throw new Error(`Timed out waiting for ${what}`);
}

async function post(message, { id = ++state.updateId, from = OWNER, secret } = {}) {
  return fetch(`http://127.0.0.1:${PORT}/webhook`, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": secret ?? (await webhookSecret(TOKEN)) },
    body: JSON.stringify({
      update_id: id,
      message: { from: { id: from }, chat: { id: from, type: "private" }, ...message },
    }),
  });
}

/** Send a message as the owner and wait for the next reply. */
async function chat(message, ...responses) {
  state.script = responses;
  const n = sent.length;
  assert.equal((await post(typeof message === "string" ? { text: message } : message)).status, 200);
  await until(() => sent.length > n, "a reply");
  return sent[n].text;
}

/** Tap a button under the latest message that has this one, and wait for the reply. */
async function press(action, from = OWNER) {
  const { reply_markup } = sent.findLast((m) => m.reply_markup);
  const data = reply_markup.inline_keyboard.flat().find((b) => b.callback_data.startsWith(action)).callback_data;
  const n = sent.length;
  const button = { id: "cb", from: { id: from }, data, message: { message_id: 9, chat: { id: from } } };
  await fetch(`http://127.0.0.1:${PORT}/webhook`, {
    method: "POST",
    headers: { "x-telegram-bot-api-secret-token": await webhookSecret(TOKEN) },
    body: JSON.stringify({ update_id: ++state.updateId, callback_query: button }),
  });
  if (from !== OWNER) return sleep(700);
  await until(() => sent.length > n, "an answer to the button");
  return sent[n].text;
}

/** Start everything. Each test file uses its own port, so files can run in parallel. */
export function start(port) {
  PORT = port;
  before(async () => {
    fake = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const raw = Buffer.concat(chunks);
      const type = req.headers["content-type"] ?? "";
      const body = type.startsWith("multipart/")
        ? Object.fromEntries(await new Response(raw, { headers: { "content-type": type } }).formData())
        : raw.length && JSON.parse(raw);
      const json = (value, status = 200) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(value));
      };
      if (req.url.startsWith("/v1/messages")) {
        requests.push(body);
        const next = state.script.shift();
        if (!next) return json({ type: "error", error: { type: "invalid_request_error", message: "no script" } }, 400);
        res.writeHead(200, { "content-type": "text/event-stream" });
        return res.end(stream(next));
      }
      if (req.url.startsWith("/v1beta/models/")) {
        gemini.push({ url: req.url, key: req.headers["x-goog-api-key"], ...body });
        const part = req.url.includes("image")
          ? { inlineData: { mimeType: "image/png", data: PHOTO.toString("base64") } }
          : { text: "كابشن من Gemini" };
        return json({
          candidates: [{ finishReason: "STOP", content: { parts: [{ text: "draft", thought: true }, part] } }],
        });
      }
      if (req.url === "/buffer") {
        const { query, variables } = body;
        if (query.includes("account")) return json({ data: { account: { organizations: [{ id: "org" }] } } });
        if (query.includes("channels(")) return json({ data: { channels: CHANNELS } });
        posts.push({ key: req.headers.authorization, ...variables.input });
        if (variables.input.channelId === "tt")
          return json({ data: { createPost: { message: "TikTok is disconnected" } } });
        return json({ data: { createPost: { post: { id: "p1", dueAt: variables.input.dueAt ?? null } } } });
      }
      if (req.url.startsWith("/file/")) return res.end(PHOTO);
      const method = req.url.split("/").at(-1);
      if (method === "sendMessage") {
        if (state.failSends > 0) return (state.failSends--, json({ ok: false, description: "down" }, 500));
        sent.push(body);
      } else calls.push({ method, body });
      json({ ok: true, result: method === "getFile" ? { file_path: "photos/1.jpg" } : {} });
    });
    await new Promise((r) => fake.listen(0, "127.0.0.1", r));
    const base = `http://127.0.0.1:${fake.address().port}`;

    dir = mkdtempSync(join(tmpdir(), "bot-test-"));
    const config = JSON.parse(readFileSync(join(root, "wrangler.jsonc"), "utf8").replace(/^\s*\/\/.*$/gm, ""));
    delete config.ai; // Workers AI has no local version
    delete config.$schema;
    config.main = join(root, "src/index.js");
    Object.assign(config.vars, {
      TELEGRAM_BOT_TOKEN: TOKEN,
      OWNER_ID: String(OWNER),
      ANTHROPIC_API_KEY: "test",
      TELEGRAM_API_BASE: base,
      ANTHROPIC_BASE_URL: base,
      GEMINI_API_KEY: "gemini-key",
      GEMINI_API_BASE: base,
      GEMINI_IMAGE_MODEL: "test-image",
      BUFFER_API_KEY: "buffer-key",
      BUFFER_API_BASE: `${base}/buffer`,
    });
    writeFileSync(join(dir, "wrangler.json"), JSON.stringify(config));
    worker = spawn(
      process.execPath,
      [
        join(root, "node_modules/wrangler/bin/wrangler.js"),
        "dev",
        "--config",
        join(dir, "wrangler.json"),
        "--port",
        String(PORT),
        "--inspector-port",
        "0",
        "--ip",
        "127.0.0.1",
        "--persist-to",
        join(dir, "state"),
      ],
      {
        cwd: root,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
        env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" },
      },
    );
    let log = "";
    worker.stdout.on("data", (d) => (log += d));
    worker.stderr.on("data", (d) => (log += d));
    await until(
      () =>
        fetch(`http://127.0.0.1:${PORT}/`).then(
          (r) => r.status === 404,
          () => false,
        ),
      "wrangler dev",
      60000,
    ).catch((e) => {
      throw new Error(`${e.message}\n${log}`);
    });
  });

  after(() => {
    if (worker) process.kill(-worker.pid, "SIGTERM");
    fake?.close();
    fake?.closeAllConnections();
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });
}

export const get = (path) => fetch(`http://127.0.0.1:${PORT}${path}`);
export { PHOTO, TOKEN, calls, chat, gemini, post, posts, press, requests, say, sent, sleep, state, until, use };
