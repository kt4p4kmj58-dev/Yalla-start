// Runs Code.gs in Node against fakes of Google's services and of the four web APIs.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { beforeEach, test } = require('node:test');
const vm = require('node:vm');

const code = readFileSync(join(__dirname, '../Code.gs'), 'utf8');
const KEYS = {
  TELEGRAM_BOT_TOKEN: '123:secret', GEMINI_API_KEY: 'gem', BUFFER_API_KEY: 'buf',
};
const POST = { reply: '', title: 'الشتا', caption: 'كابشن #شتا', headline: 'بشرتك عطشانة', imagePrompt: 'a jar', format: 'post' };
const PAGE = { id: 'fb1', name: 'Brand Marwa', service: 'facebook' };
let w; // the fake world

const blob = (data, type) => ({
  getBytes: () => Buffer.from(data),
  getContentType: () => type,
  setContentType(next) { type = next; return this; },
  setName() { return this; },
});
const response = (status, body, type) => ({
  getResponseCode: () => status,
  getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)),
  getBlob: () => blob('photo-bytes', type),
});

function world(properties = { ...KEYS, OWNER_ID: '42' }) {
  w = { props: { ...properties }, inbox: [], sent: [], photos: 0, posts: [], files: [], driveBroken: false, images: 0, writes: [], logs: [], triggers: [],
    now: new Date('2027-01-10T06:00:00Z'), post: POST, pages: [PAGE], bufferAnswer: null, bufferStatus: 200, failImage: false, noQuota: false, update: 1 };
  const fetch = (url, { payload, headers = {} } = {}) => {
    const body = typeof payload === 'string' ? JSON.parse(payload) : payload;
    if (url.includes('api.telegram.org/file/')) return response(200, '');
    if (url.includes('api.telegram.org/bot123:secret/')) {
      const method = url.split('/').pop();
      let result = true;
      if (method === 'getMe') result = { username: 'Marwasalahbot' };
      if (method === 'getUpdates') result = w.inbox.filter((u) => u.update_id >= body.offset);
      if (method === 'getFile') result = { file_path: 'a.jpg' };
      if (method === 'sendMessage') w.sent.push(body);
      if (method === 'sendPhoto') result = { photo: [{ file_id: 'small' }, { file_id: typeof body.photo === 'string' ? body.photo : `file${++w.photos}` }] };
      return response(200, { ok: true, result });
    }
    if (url.includes('googleapis.com')) {
      assert.equal(headers['x-goog-api-key'], 'gem');
      if (!body) return response(200, { name: 'model' });
      if (url.includes('nano-banana')) {
        w.images++;
        if (w.noQuota) return response(429, { error: { message: 'limit: 0' } });
        if (w.failImage) return response(200, { candidates: [{ finishReason: 'IMAGE_SAFETY' }] });
        w.imageRequest = body;
        return response(200, { candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] } }] });
      }
      w.writes.push(body);
      return response(200, { candidates: [{ content: { parts: [{ text: 'hm', thought: true }, { text: JSON.stringify(w.post) }] } }] });
    }
    if (url === 'https://api.buffer.com') {
      if (body.query.includes('account')) return response(200, { data: { account: { organizations: [{ id: 'o' }] } } });
      if (body.query.includes('channels(')) return response(200, { data: { channels: [...w.pages, { id: 'ig', name: 'x', service: 'instagram' }] } });
      w.posts.push(body.variables.input);
      return response(w.bufferStatus, w.bufferStatus === 200 ? { data: { createPost: w.bufferAnswer || { post: { id: 'p' } } } } : 'oops');
    }
    if (url.startsWith('https://lh3.googleusercontent.com/d/')) {
      const file = w.files.find((f) => url.endsWith(`/${f.id}`));
      return response(file.shared && !w.driveBroken ? 200 : 403, '', 'image/jpeg');
    }
    throw new Error(`Unexpected request ${url}`);
  };
  const folder = {
    getId: () => 'folder',
    isTrashed: () => false,
    getFiles: () => {
      const files = w.files.filter((f) => !f.trashed);
      return { hasNext: () => files.length > 0, next: () => files.shift() };
    },
    createFile: () => {
      const file = { id: `file-${w.files.length + 1}`, created: Date.now(), getId: () => file.id, getDateCreated: () => new Date(file.created),
        setSharing: (access, permission) => { file.shared = access === 'anyone' && permission === 'view'; }, setTrashed: (v) => { file.trashed = v; } };
      w.files.push(file);
      return file;
    },
  };
  const log = (text) => w.logs.push(text);
  const context = {
    console: { log, warn: log, error: log },
    Date: class extends Date { constructor(...a) { super(...(a.length ? a : [w.now])); } },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (k) => w.props[k] ?? null,
      setProperty: (k, v) => { assert.ok(Buffer.byteLength(v) < 9000); w.props[k] = v; },
      deleteProperty: (k) => { delete w.props[k]; },
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ScriptApp: {
      getProjectTriggers: () => w.triggers.map((name) => ({ getHandlerFunction: () => name })),
      deleteTrigger: () => w.triggers.pop(),
      newTrigger: (name) => ({ timeBased: () => ({ everyMinutes: () => ({ create: () => w.triggers.push(name) }) }) }),
    },
    Utilities: {
      getUuid: randomUUID,
      base64Encode: (v) => Buffer.from(v).toString('base64'),
      base64Decode: (v) => Buffer.from(v, 'base64'),
      newBlob: (v, type) => blob(v, type),
      sleep() {},
      formatDate: (d) => {
        const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(d);
        return `${local.slice(0, 10)} ${Number(local.slice(11, 13))}`;
      },
    },
    UrlFetchApp: { fetch },
    DriveApp: {
      Access: { ANYONE_WITH_LINK: 'anyone' }, Permission: { VIEW: 'view' },
      createFolder: () => folder,
      getFolderById: () => folder,
    },
  };
  vm.createContext(context);
  vm.runInContext(code, context);
  w.run = (name) => context[name]();
}

function receive(update, from = 42) {
  const user = { from: { id: from }, chat: { id: from, type: 'private' } };
  const body = update.data ? { callback_query: { id: 'c', from: { id: from }, data: update.data, message: { message_id: 1, chat: { id: from } } } }
    : { message: { ...user, ...update } };
  w.inbox.push({ update_id: w.update++, ...body });
  w.run('poll');
}
const text = (value, from) => receive({ text: value }, from);
const last = () => w.sent.at(-1);
const buttons = () => (w.sent.findLast((m) => m.reply_markup)?.reply_markup.inline_keyboard ?? []).flat();
const press = (action, from) => receive({ data: buttons().find((b) => b.callback_data.startsWith(`${action}:`)).callback_data }, from);

beforeEach(() => world());

test('setup checks each key, installs one trigger and pairs only through the secret link', () => {
  world(KEYS);
  w.run('setup');
  w.run('setup');
  assert.deepEqual(w.triggers, ['poll']);
  const report = w.logs.at(-1);
  assert.ok(!report.includes('❌'), report);
  assert.match(report, /Brand Marwa/);
  text('/start', 7);
  assert.equal(w.props.OWNER_ID, undefined);
  text(`/start ${/start=(\w+)/.exec(report)[1]}`);
  assert.equal(w.props.OWNER_ID, '42');
});

test('setup names a missing key', () => {
  world({ ...KEYS, GEMINI_API_KEY: '' });
  w.run('setup');
  assert.match(w.logs.at(-1), /❌ Gemini: GEMINI_API_KEY/);
});

test('makes a post and publishes it to Facebook once, only after approval', () => {
  text('روتين الشتا');
  assert.match(w.imageRequest.contents[0].parts[0].text, /بشرتك عطشانة/);
  assert.equal(w.imageRequest.generationConfig.imageConfig.aspectRatio, '4:5');
  assert.equal(w.posts.length, 0);
  assert.equal(w.files.length, 0);
  press('ok', 7);
  assert.equal(w.posts.length, 0);
  press('ok');
  assert.deepEqual(JSON.parse(JSON.stringify(w.posts)), [{
    channelId: 'fb1', text: POST.caption, schedulingType: 'automatic', mode: 'shareNow',
    assets: [{ image: { url: 'https://lh3.googleusercontent.com/d/file-1' } }], metadata: { facebook: { type: 'post' } },
  }]);
  assert.match(last().text, /✅/);
  press('ok');
  assert.equal(w.posts.length, 1);
});

test('answers small talk without making a post', () => {
  w.post = { ...POST, reply: 'أهلاً', caption: '' };
  text('شكرا');
  assert.equal(last().text, 'أهلاً');
  assert.equal(w.images, 0);
});

test('edits the caption without redrawing, and redraws when the picture changes', () => {
  text('موضوع');
  w.post = { ...POST, caption: 'أقصر' };
  press('edit');
  text('قصّر الكلام');
  assert.equal(w.images, 1);
  press('edit');
  w.post = { ...w.post, imagePrompt: 'a cup' };
  text('غيّر الصورة');
  assert.equal(w.images, 2);
  press('image');
  assert.equal(w.images, 3);
  press('no');
  assert.equal(w.posts.length, 0);
  assert.equal(w.props.POSTS, '[]');
});

test("uses the owner's own picture and words untouched", () => {
  receive({ photo: [{ file_id: 's' }, { file_id: 'mine' }], caption: 'كلامي' });
  assert.equal(w.writes.length + w.images, 0);
  assert.ok(!buttons().some((b) => b.callback_data.startsWith('image')));
  press('ok');
  assert.equal(w.posts[0].text, 'كلامي');
});

test('offers the post again when Buffer refuses it, but not when the outcome is unknown', () => {
  text('موضوع');
  w.bufferAnswer = { message: 'Page disconnected' };
  press('ok');
  assert.match(last().text, /Page disconnected/);
  assert.equal(JSON.parse(w.props.POSTS).length, 1);
  w.bufferStatus = 502;
  press('ok');
  assert.ok(w.sent.some((m) => /ما وصلنيش تأكيد/.test(m.text)));
  assert.equal(w.props.POSTS, '[]');
});

test('removes week-old pictures and keeps the post when Drive fails', () => {
  text('موضوع');
  w.driveBroken = true;
  press('ok');
  assert.match(last().text, /Google Drive/);
  assert.equal(w.posts.length, 0);
  w.driveBroken = false;
  press('ok');
  assert.equal(w.posts.length, 1);
  w.files[1].created -= 8 * 24 * 60 * 60 * 1000;
  text('تاني');
  press('ok');
  assert.deepEqual(w.files.map((f) => Boolean(f.trashed)), [true, true, false]);
});

test('keeps the post when a new picture fails', () => {
  text('موضوع');
  w.failImage = true;
  press('image');
  assert.match(last().text, /IMAGE_SAFETY/);
  w.failImage = false;
  press('ok');
  assert.equal(w.posts.length, 1);
});

test('without paid images, asks for a picture and joins it to the caption', () => {
  w.noQuota = true;
  text('موضوع');
  assert.match(last().text, /aspect ratio 4:5[^]*بشرتك عطشانة/);
  assert.ok(w.sent.some((m) => m.text === POST.caption));
  assert.equal(buttons().length, 0);
  receive({ photo: [{ file_id: 's' }, { file_id: 'from-gemini' }] });
  assert.equal(w.writes.length, 1);
  assert.ok(!buttons().some((b) => b.callback_data.startsWith('image')));
  press('ok');
  assert.equal(w.posts[0].text, POST.caption);
  assert.equal(w.props.POSTS, '[]');
  assert.equal(w.props.WAITING, undefined);
});

test('asks which page when there are several', () => {
  w.pages = [PAGE, { id: 'fb2', name: 'Second', service: 'facebook' }];
  text('موضوع');
  press('ok');
  assert.equal(w.posts.length, 0);
  assert.deepEqual(last().reply_markup.inline_keyboard.flat().map((b) => b.text), ['Brand Marwa', 'Second']);
  receive({ data: 'page:fb2' });
  const waiting = JSON.parse(w.props.POSTS)[0];
  receive({ data: `ok:${waiting}` });
  assert.equal(w.posts[0].channelId, 'fb2');
});

test('sends one daily post at the chosen Cairo hour', () => {
  text('/daily ١٠');
  assert.equal(w.props.DAILY_HOUR, '10');
  w.run('poll');
  assert.equal(w.images, 0); // 08:00 in Cairo
  w.now = new Date('2027-01-10T08:01:00Z');
  w.run('poll');
  w.run('poll');
  assert.equal(w.images, 1);
  text('/stop');
  w.now = new Date('2027-01-11T09:00:00Z');
  w.run('poll');
  assert.equal(w.images, 1);
});

test('never shows the bot token in an error', () => {
  w.post = null;
  text('موضوع');
  assert.match(last().text, /⚠️/);
  assert.ok(![...w.logs, ...w.sent.map((m) => m.text)].join().includes('123:secret'));
});
