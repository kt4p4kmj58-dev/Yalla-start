import { REPEATS, nextOccurrence, toLocal, toUtc } from "./time.js";

const HISTORY_MAX = 60;
const HISTORY_KEEP = 30;
const SEEN_KEEP = 200;
const PHOTOS_KEEP = 50;
const DESIGNS_KEEP = 60;
const DESIGNS_SHOWN = 20;
const IMAGES_KEEP = 60;
const MEDIA_KEEP_MS = 90 * 24 * 60 * 60 * 1000;
const MEDIA_MAX_BYTES = 1_900_000; // a database row holds at most 2 MB

function imageBytes(base64) {
  const data = Buffer.from(base64, "base64");
  if (data.length > MEDIA_MAX_BYTES) throw new Error("The image is too large. Make a simpler one.");
  return data;
}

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
      CREATE TABLE IF NOT EXISTS photos (id INTEGER PRIMARY KEY AUTOINCREMENT, file_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS designs (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, format TEXT NOT NULL, html TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS media (token TEXT PRIMARY KEY, data BLOB NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS images (id INTEGER PRIMARY KEY AUTOINCREMENT, data BLOB NOT NULL);
      CREATE TABLE IF NOT EXISTS proposals (id INTEGER PRIMARY KEY AUTOINCREMENT, post TEXT NOT NULL);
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

  // Photos the owner sent, and designs made for them
  addPhoto(fileId) {
    const [{ id }] = this.all("INSERT INTO photos (file_id) VALUES (?) RETURNING id", fileId);
    this.all("DELETE FROM photos WHERE id <= ?", id - PHOTOS_KEEP);
    return id;
  }

  photo(id) {
    const [row] = this.all("SELECT file_id FROM photos WHERE id = ?", id);
    if (!row) throw new Error(`No photo with id ${id}. Ask the owner to send it again.`);
    return row.file_id;
  }

  /** Keep a generated image so that designs can use it. */
  addImage(base64) {
    const [{ id }] = this.all("INSERT INTO images (data) VALUES (?) RETURNING id", imageBytes(base64));
    this.all("DELETE FROM images WHERE id <= ?", id - IMAGES_KEEP);
    return id;
  }

  image(id) {
    const [row] = this.all("SELECT data FROM images WHERE id = ?", id);
    if (!row) throw new Error(`No image with id ${id}.`);
    return Buffer.from(row.data).toString("base64");
  }

  addDesign({ title, format, html }) {
    const [{ id }] = this.all("INSERT INTO designs (title, format, html) VALUES (?, ?, ?) RETURNING id", title, format, html);
    this.all("DELETE FROM designs WHERE id <= ?", id - DESIGNS_KEEP);
    return id;
  }

  design(id) {
    const [row] = this.all("SELECT * FROM designs WHERE id = ?", id);
    if (!row) throw new Error(`No design with id ${id}.`);
    return row;
  }

  recentDesigns() {
    return this.all("SELECT id, title, format FROM designs ORDER BY id DESC LIMIT ?", DESIGNS_SHOWN);
  }

  // The Worker's own public address, learned from Telegram's calls to it
  get origin() {
    return this.all("SELECT value FROM settings WHERE key = 'origin'")[0]?.value;
  }

  set origin(value) {
    this.all("INSERT OR REPLACE INTO settings VALUES ('origin', ?)", value);
  }

  /** Host an image at an address nobody can guess, and return that address. */
  publish(base64, now) {
    const data = imageBytes(base64);
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
    this.all("DELETE FROM media WHERE created < ?", now - MEDIA_KEEP_MS);
    this.all("INSERT INTO media VALUES (?, ?, ?)", token, data, now);
    return `${this.origin}/media/${token}.jpg`;
  }

  media(token) {
    return this.all("SELECT data FROM media WHERE token = ?", token)[0]?.data ?? null;
  }

  // Posts waiting for the owner's approval
  addProposal(post) {
    return this.all("INSERT INTO proposals (post) VALUES (?) RETURNING id", JSON.stringify(post))[0].id;
  }

  /** Take a proposal out, so that it can be decided only once. */
  takeProposal(id) {
    const [row] = this.all("DELETE FROM proposals WHERE id = ? RETURNING post", id);
    return row ? JSON.parse(row.post) : null;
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
