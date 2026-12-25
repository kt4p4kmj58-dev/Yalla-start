// Reminders are stored as local wall-clock strings ("2026-12-25T09:00") so that
// a daily 9:00 reminder stays at 9:00 when daylight saving time changes.

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/;
export const REPEATS = ["none", "daily", "weekly", "monthly", "yearly"];

const pad = (n, width = 2) => String(n).padStart(width, "0");
const format = (d) =>
  `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` +
  `T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;

/** Parse a local string into a Date whose UTC fields hold the wall-clock values. */
function parse(local) {
  const m = LOCAL.exec(local);
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  if (!d || format(d) !== local) {
    throw new Error(`Invalid date "${local}". Use YYYY-MM-DDTHH:MM in local time.`);
  }
  return d;
}

export function toLocal(ms, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).formatToParts(ms).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function toUtc(local, timeZone) {
  const wall = parse(local).getTime();
  const offset = (ms) => parse(toLocal(ms, timeZone)).getTime() - Math.floor(ms / 60000) * 60000;
  const first = wall - offset(wall);
  return wall - offset(first);
}

/** The nth repetition counted from the first one, so "the 31st" never drifts to the 28th. */
function occurrence(anchor, repeat, n) {
  const d = parse(anchor);
  if (repeat === "daily") d.setUTCDate(d.getUTCDate() + n);
  if (repeat === "weekly") d.setUTCDate(d.getUTCDate() + 7 * n);
  if (repeat === "monthly" || repeat === "yearly") {
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + n * (repeat === "yearly" ? 12 : 1));
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return format(d);
}

/** First repetition strictly after `afterMs`, in UTC ms, or null for a one-off. */
export function nextOccurrence(anchor, repeat, afterMs, timeZone) {
  if (repeat === "none") return null;
  for (let n = 1; ; n++) {
    const at = toUtc(occurrence(anchor, repeat, n), timeZone);
    if (at > afterMs) return at;
  }
}
