import assert from "node:assert/strict";
import { test } from "node:test";
import { toLocal } from "../src/time.js";
import { chat, say, sent, start, state, until, use } from "./harness.js";

start(8799);

test("retries a reminder that Telegram did not accept", { timeout: 200000 }, async () => {
  const at = toLocal(Date.now() + 60000, "Africa/Cairo");
  await chat("فكرني", use("set_reminder", { text: "مهم", at, repeat: "none", kind: "message" }), say("حاضر"));
  state.failSends = 1;
  await until(() => sent.some((m) => m.text === "⏰ مهم"), "the retried reminder", 150000);
  assert.equal(state.failSends, 0);
});
