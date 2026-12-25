// Runs Code.gs in Node against fakes of Google's services and of the four web APIs.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { beforeEach, test } = require('node:test');
const vm = require('node:vm');

const code = readFileSync(join(__dirname, '../Code.gs'), 'utf8');
const KEYS = {
  TELEGRAM_BOT_TOKEN: '123:secret', GEMINI_API_KEY: 'gem', BUFFER_API_KEY: 'buf', CLOUDINARY_URL: 'cloudinary://k:s@cloud',
};
const POST = { reply: '', title: 'الشتا', caption: 'كابشن #شتا', headline: 'بشرتك عطشانة', imagePrompt: 'a jar', format: 'post' };
const PAGE = { id: 'fb1', name: 'Brand Marwa', service: 'facebook' };
let w; // the fake world

const blob = (data) => ({ getBytes: () => Buffer.from(data) });
const response = (status, body) => ({
  getResponseCode: () => status,
  getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)),
  getBlob: () => blob('photo-bytes'),
});

function world(properties = { ...KEYS, OWNER_ID: '42' }) {
  w = { props: { ...properties }, inbox: [], sent: [], photos: 0, posts: [], uploads: 0, images: 0, writes: [], logs: [], triggers: [],
    now: new Date('2027-01-10T06:00:00Z'), post: POST, pages: [PAGE], bufferAnswer: null, bufferStatus: 200, failImage: false, update: 1 };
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
    if (url.startsWith('https://api.cloudinary.com/v1_1/cloud/')) {
      assert.equal(headers.Authorization, `Basic ${Buffer.from('k:s').toString('base64')}`);
      if (!body) return response(200, { status: 'ok' });
      w.uploads++;
      return response(200, { secure_url: 'https://res.cloudinary.com/x.jpg' });
    }
    throw new Error(`Unexpected request ${url}`);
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
      newBlob: (v) => blob(v),
      formatDate: (d) => {
        const local = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' }).format(d);
        return `${local.slice(0, 10)} ${Number(local.slice(11, 13))}`;
      },
    },
    UrlFetchApp: { fetch },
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
  assert.equal(w.uploads, 0);
  press('ok', 7);
  assert.equal(w.posts.length, 0);
  press('ok');
  assert.deepEqual(JSON.parse(JSON.stringify(w.posts)), [{
    channelId: 'fb1', text: POST.caption, schedulingType: 'automatic', mode: 'shareNow',
    assets: [{ image: { url: 'https://res.cloudinary.com/x.jpg' } }], metadata: { facebook: { type: 'post' } },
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

test('keeps the post when a new picture fails', () => {
  text('موضوع');
  w.failImage = true;
  press('image');
  assert.match(last().text, /IMAGE_SAFETY/);
  w.failImage = false;
  press('ok');
  assert.equal(w.posts.length, 1);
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
