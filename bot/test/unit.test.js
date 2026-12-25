import assert from "node:assert/strict";
import { test } from "node:test";
import { split } from "../src/telegram.js";
import { nextOccurrence, toLocal, toUtc } from "../src/time.js";

const TZ = "Africa/Cairo";
const next = (anchor, repeat, after) => toLocal(nextOccurrence(anchor, repeat, toUtc(after, TZ), TZ), TZ);

test("converts Cairo winter and summer time", () => {
  assert.equal(new Date(toUtc("2027-01-10T09:00", TZ)).toISOString(), "2027-01-10T07:00:00.000Z");
  assert.equal(new Date(toUtc("2027-07-10T09:00", TZ)).toISOString(), "2027-07-10T06:00:00.000Z");
});

test("rejects dates that don't exist", () => {
  assert.throws(() => toUtc("2027-02-30T09:00", TZ));
  assert.throws(() => toUtc("tomorrow", TZ));
});

test("repeats keep their local time and day", () => {
  assert.equal(next("2027-01-10T09:00", "daily", "2027-07-10T09:00"), "2027-07-11T09:00");
  assert.equal(next("2027-01-31T09:00", "monthly", "2027-02-01T00:00"), "2027-02-28T09:00");
  assert.equal(next("2027-01-31T09:00", "monthly", "2027-03-01T00:00"), "2027-03-31T09:00");
  assert.equal(nextOccurrence("2027-01-31T09:00", "none", 0, TZ), null);
});

test("splits long messages without losing words", () => {
  const text = "كلمة ".repeat(2000).trim();
  const parts = split(text);
  assert.ok(parts.length > 1 && parts.every((p) => p.length <= 4096));
  assert.equal(parts.join(" "), text);
});
