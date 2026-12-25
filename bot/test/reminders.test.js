import assert from "node:assert/strict";
import { test } from "node:test";
import { toLocal } from "../src/time.js";
import { chat, say, sent, start, state, until, use } from "./harness.js";

start(8798);

test("delivers reminders and scheduled prompts on time", { timeout: 150000 }, async () => {
  const at = toLocal(Date.now() + 60000, "Africa/Cairo");
  await chat("فكرني", use("set_reminder", { text: "اشرب مية", at, repeat: "daily", kind: "message" }), say("حاضر"));
  await chat("ملخص", use("set_reminder", { text: "لخص مهامي", at, repeat: "none", kind: "prompt" }), say("حاضر"));
  state.script = [say("ملخص مهامك")];
  await until(() => sent.some((m) => m.text === "ملخص مهامك"), "the scheduled prompt", 70000);
  assert.equal(sent.filter((m) => m.text === "⏰ اشرب مية").length, 1);
  const list = await chat("/list");
  assert.match(list, /يومياً\): اشرب مية/);
  assert.doesNotMatch(list, /لخص مهامي/);
});
