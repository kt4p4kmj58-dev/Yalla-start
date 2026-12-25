import { REPEATS, nextOccurrence, toLocal, toUtc } from "./time.js";

const HISTORY_MAX = 60;
const HISTORY_KEEP = 30;
const SEEN_KEEP = 200;

/** Everything the assistant remembers, in the Durable Object's private SQLite database. */
export class Store {
  constructor(sql, timeZone) {
    this.sql = sql;
    this.timeZone = timeZone;
    sql.exec(`
      CREATE TABLE IF NOT EXISTS queue (id INTEGER PRIMARY KEY AUTOINCREMENT, message TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS seen (id INTEGER PRIMARY KEY AUTOINCREMENT, update_id INTEGER NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, role TEXT NOT NULL, text TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS reminders (
        id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, kind TEXT NOT NULL,
        anchor TEXT NOT NULL, repeat TEXT NOT NULL, due INTEGER NOT NULL);
    `);
  }

  all(query, ...args) {
    return this.sql.exec(query, ...args).toArray();
  }

  // Queue. Telegram can deliver an update twice, so remember recent ids. They can't be
  // compared by size: after a quiet week Telegram restarts from a random number.
  enqueue(updateId, message) {
    if (this.all("SELECT 1 FROM seen WHERE update_id = ?", updateId).length) return false;
    this.all("INSERT INTO seen (update_id) VALUES (?)", updateId);
    this.all("DELETE FROM seen WHERE id <= (SELECT MAX(id) FROM seen) - ?", SEEN_KEEP);
    this.all("INSERT INTO queue (message) VALUES (?)", JSON.stringify(message));
    return true;
  }

  nextQueued() {
    const [row] = this.all("SELECT * FROM queue ORDER BY id LIMIT 1");
    if (!row) return null;
    this.all("UPDATE queue SET attempts = attempts + 1 WHERE id = ?", row.id);
    return { id: row.id, attempts: row.attempts, message: JSON.parse(row.message) };
  }

  dequeue(id) {
    this.all("DELETE FROM queue WHERE id = ?", id);
  }

  // Conversation
  history() {
    return this.all("SELECT role, text FROM history ORDER BY id");
  }

  /** Rows are always written in user/assistant pairs, and trimmed in bulk to keep the prompt cache useful. */
  addExchange(user, assistant) {
    this.all("INSERT INTO history (role, text) VALUES ('user', ?), ('assistant', ?)", user, assistant);
    const [{ n }] = this.all("SELECT COUNT(*) AS n FROM history");
    if (n > HISTORY_MAX) {
      this.all("DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT ?)", HISTORY_KEEP);
    }
  }

  clearHistory() {
    this.all("DELETE FROM history");
  }

  // Tasks and notes
  add(table, text) {
    return this.all(`INSERT INTO ${table} (text) VALUES (?) RETURNING id, text`, text)[0];
  }

  list(table) {
    return this.all(`SELECT id, text FROM ${table} ORDER BY id`);
  }

  remove(table, id) {
    const [row] = this.all(`DELETE FROM ${table} WHERE id = ? RETURNING id, text`, id);
    if (!row) throw new Error(`No item with id ${id} in ${table}.`);
    return row;
  }

  // Reminders
  addReminder({ text, at, repeat, kind }, now) {
    if (!REPEATS.includes(repeat)) throw new Error(`repeat must be one of ${REPEATS.join(", ")}.`);
    let due = toUtc(at, this.timeZone);
    if (due <= now) {
      due = nextOccurrence(at, repeat, now, this.timeZone);
      if (due === null) {
        throw new Error(`${at} is in the past. The local time now is ${toLocal(now, this.timeZone)}.`);
      }
    }
    const [row] = this.all(
      "INSERT INTO reminders (text, kind, anchor, repeat, due) VALUES (?, ?, ?, ?, ?) RETURNING *",
      text, kind, at, repeat, due,
    );
    return this.describe(row);
  }

  describe({ id, text, kind, repeat, due }) {
    return { id, text, kind, repeat, at: toLocal(due, this.timeZone) };
  }

  reminders() {
    return this.all("SELECT * FROM reminders ORDER BY due").map((r) => this.describe(r));
  }

  dueReminders(now) {
    return this.all("SELECT * FROM reminders WHERE due <= ? ORDER BY due", now);
  }

  /** Move a repeating reminder to its next time, or delete a one-off. */
  advance(reminder, now) {
    const next = nextOccurrence(reminder.anchor, reminder.repeat, now, this.timeZone);
    if (next === null) this.all("DELETE FROM reminders WHERE id = ?", reminder.id);
    else this.all("UPDATE reminders SET due = ? WHERE id = ?", next, reminder.id);
  }

  nextWake(now) {
    if (this.all("SELECT 1 FROM queue LIMIT 1").length) return now;
    return this.all("SELECT MIN(due) AS due FROM reminders")[0].due;
  }
}
