/**
 * بوت محتوى Brand Marwa على Google Apps Script
 * Gemini يعمل الصورة والكابشن ← تيليجرام يعرضهم للموافقة ← Buffer ينشر على صفحة الفيسبوك.
 *
 * المفاتيح تتحط في Project Settings ← Script Properties، مش هنا:
 *   TELEGRAM_BOT_TOKEN   من @BotFather
 *   GEMINI_API_KEY       من aistudio.google.com/apikey
 *   BUFFER_API_KEY       من إعدادات Buffer ← API
 * بعدها شغّل الدالة setup.
 */

const TIMEZONE = 'Africa/Cairo';
const TEXT_MODEL = 'gemini-flash-latest';
const IMAGE_MODEL = 'gemini-nano-banana-3';

const BRAND = `Brand Marwa: Marwa is an Egyptian content creator and UGC creator.
Topics: beauty, fashion, travel, lifestyle.
Voice: like a conversation with a friend, not an advertisement. Honest, warm, calm. Egyptian Arabic.
Look: soft, clean, intentional; natural light, warm tones, generous empty space.
Colours: cream #F6EFE4, sand #E8DAC5, brown #6A4E3A, espresso #3A2A20, gold #B4904B.`;

const RULES = `You create Facebook posts for this brand:
${BRAND}

The person you talk to owns the page. Answer with JSON.
- If the message asks for content, or names a topic, create one complete post and leave "reply" empty.
- If it is only a greeting, thanks or a question, put a short answer in "reply" (Egyptian Arabic, not assuming the person's gender) and leave the other fields empty.
For a post:
- "title": a few words naming the idea, used to avoid repeating it.
- "caption": ready to publish, under 900 characters: a strong first line, useful content, a call to action, then 5 to 8 relevant hashtags. Plain text, no Markdown, no placeholders.
- "headline": 2 to 6 Arabic words to set on the picture, or empty if the picture is better without words.
- "imagePrompt": in English, the scene, light, colours, composition and where the empty space for the headline is.
- "format": "post" unless asked for "square" or "story".
Never invent results, prices, testimonials, collaborations or personal experiences, and give no medical promises. Paid content needs #إعلان.
Pictures are illustrations: no Marwa, no other real person, no real brand's product or logo.`;

const FORMATS = { post: '4:5', square: '1:1', story: '9:16' };
const KEEP_PICTURES_MS = 7 * 24 * 60 * 60 * 1000;
const HELP = `أهلاً! أنا بوت المحتوى بتاعك 👋

اكتب أي موضوع، وهيوصلك بوست بالصورة والكابشن للموافقة. مثلاً: روتين البشرة في الشتا

/new بوست بفكرة من عندي
/daily 10 بوست كل يوم الساعة 10 الصبح
/stop إيقاف البوست اليومي
/page اختيار صفحة الفيسبوك

عندك صورة وكلام جاهزين؟ ابعت الصورة والكلام تحتها، وهعرضهم للموافقة زي ما هم.`;

const props = () => PropertiesService.getScriptProperties();
const get = (key) => props().getProperty(key);
const set = (key, value) => props().setProperty(key, String(value));
const drop = (key) => props().deleteProperty(key);

// ───────────────────────────── التشغيل ─────────────────────────────

/** شغّل دي مرة واحدة بعد إضافة المفاتيح، وبعد أي تغيير فيها. */
function setup() {
  const report = [];
  const check = (name, test) => {
    try {
      report.push(`✅ ${name}${test() || ''}`);
      return true;
    } catch (error) {
      report.push(`❌ ${name}: ${clean(error)}`);
      return false;
    }
  };

  let bot;
  const telegramWorks = check('تيليجرام', () => {
    bot = telegram('getMe', {}).username;
    telegram('deleteWebhook', {}); // reading messages directly doesn't work while a webhook is set
    return `: @${bot}`;
  });
  check('Gemini', () => {
    [TEXT_MODEL, IMAGE_MODEL].forEach((model) => gemini(model, null));
  });
  check('Google Drive', () => {
    const dot = 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    host(Utilities.newBlob(Utilities.base64Decode(dot), 'image/gif', 'test'));
  });
  check('Buffer', () => `: ${facebookPages().map((p) => p.displayName || p.name).join('، ') || 'مفيش صفحة فيسبوك متوصلة'}`);

  if (telegramWorks) {
    ScriptApp.getProjectTriggers()
      .filter((t) => t.getHandlerFunction() === 'poll')
      .forEach((t) => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger('poll').timeBased().everyMinutes(1).create();
    if (get('OWNER_ID')) report.push('✅ البوت مربوط بيك');
    else {
      set('PAIR_CODE', Utilities.getUuid().replace(/-/g, ''));
      report.push(`👉 افتح الرابط ده من موبايلك واضغط Start، واستنى دقيقة:\nhttps://t.me/${bot}?start=${get('PAIR_CODE')}`);
    }
  }
  console.log(report.join('\n'));
}

/** لو عايز تربط البوت بحساب تيليجرام تاني: شغّل دي وبعدها setup. */
function unpair() {
  drop('OWNER_ID');
}

/** Runs every minute. After a message it stays a little longer, so a conversation feels quick. */
function poll() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(100)) return;
  try {
    const stopAt = Date.now() + 3.5 * 60 * 1000;
    let wait = 0;
    do {
      const updates = telegram('getUpdates', {
        offset: Number(get('OFFSET') || 0),
        timeout: wait,
        allowed_updates: ['message', 'callback_query'],
      });
      if (!updates.length) break;
      // One at a time, so a run that is cut off never repeats a message, or a publish.
      const update = updates[0];
      set('OFFSET', update.update_id + 1);
      guard(() => handle(update));
      wait = updates.length > 1 ? 0 : 25;
    } while (Date.now() < stopAt);
    if (Date.now() < stopAt) guard(daily);
  } finally {
    lock.releaseLock();
  }
}

function guard(work) {
  try {
    work();
  } catch (error) {
    console.error(clean(error));
    if (get('OWNER_ID')) say(`⚠️ حصلت مشكلة: ${clean(error)}`);
  }
}

function daily() {
  const hour = get('DAILY_HOUR');
  const [today, now] = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd H').split(' ');
  if (!hour || !get('OWNER_ID') || get('LAST_DAILY') === today || Number(now) < Number(hour)) return;
  set('LAST_DAILY', today);
  create('Create today\'s post. Choose a fresh, specific idea yourself.');
}

// ───────────────────────────── الرسايل ─────────────────────────────

function handle(update) {
  const button = update.callback_query;
  const message = update.message;
  const from = (button || message || {}).from;
  if (!from || (message && message.chat.type !== 'private')) return;

  const owner = get('OWNER_ID');
  if (!owner) {
    if (message && get('PAIR_CODE') && message.text === `/start ${get('PAIR_CODE')}`) {
      set('OWNER_ID', from.id);
      drop('PAIR_CODE');
      say(HELP);
    }
    return;
  }
  if (String(from.id) !== owner) return;
  if (button) return press(button);

  const text = (message.text || message.caption || '').trim();
  if (message.photo) return ownPhoto(message.photo[message.photo.length - 1].file_id, text);
  if (!text) return say('ابعت كلام أو صورة، ولسه مش بفهم الصوت والفيديو.');

  const [, command, rest] = /^\/(\w+)(?:@\w+)?\s*([^]*)$/.exec(text) || [];
  switch (command) {
    case undefined: break;
    case 'new': return create(rest ? `Create a post about: ${rest}` : 'Create a post. Choose a fresh, specific idea yourself.');
    case 'daily': return setDaily(rest);
    case 'stop':
      drop('DAILY_HOUR');
      return say('وقفت البوست اليومي.');
    case 'page': return choosePage();
    default: return say(HELP);
  }

  const editing = get('EDITING');
  drop('EDITING');
  const post = editing && load(editing);
  if (!post) return create(text);
  discard(editing);
  revise(post, text);
}

function setDaily(value) {
  const hour = Number(toLatinDigits(value));
  if (!value || !Number.isInteger(hour) || hour < 0 || hour > 23) return say('اكتب الساعة من 0 لـ 23، مثلاً: /daily 10 أو /daily 19');
  const [today, now] = Utilities.formatDate(new Date(), TIMEZONE, 'yyyy-MM-dd H').split(' ');
  set('DAILY_HOUR', hour);
  if (Number(now) >= hour) set('LAST_DAILY', today); // the hour has passed, so start tomorrow
  else drop('LAST_DAILY');
  say(`تمام، هيوصلك بوست كل يوم الساعة ${hour}:00 بتوقيت القاهرة. ومش هينزل غير لما توافق.`);
}

function press(button) {
  const [action, id] = String(button.data).split(':');
  // Cosmetic only, and Telegram refuses these for old buttons.
  try {
    telegram('answerCallbackQuery', { callback_query_id: button.id });
    telegram('editMessageReplyMarkup', { chat_id: button.message.chat.id, message_id: button.message.message_id });
  } catch (error) {
    console.warn(clean(error));
  }

  if (action === 'page') {
    set('BUFFER_CHANNEL', id);
    return say('تمام، البوستات هتنزل على الصفحة دي.');
  }
  const post = load(id);
  if (!post) return say('البوست ده اتاخد فيه قرار قبل كده.');
  if (action === 'edit') {
    set('EDITING', id);
    return say('اكتب التعديل اللي عايزه، في الصورة أو الكلام.');
  }
  discard(id); // from here on the post can't be decided twice
  if (get('EDITING') === id) drop('EDITING');
  if (action === 'ok') return publish(post);
  if (action === 'image') {
    say('بعمل صورة تانية...');
    return redraw(post);
  }
  say('اتلغى، ومفيش حاجة اتنشرت.');
}

// ───────────────────────────── المحتوى ─────────────────────────────

function create(request) {
  telegram('sendChatAction', { chat_id: get('OWNER_ID'), action: 'upload_photo' });
  const recent = JSON.parse(get('RECENT') || '[]');
  const post = write(`${request}\n\nIdeas already used, don't repeat them: ${JSON.stringify(recent)}`);
  if (post.reply && !post.caption) return say(post.reply);
  illustrate(post);
  set('RECENT', JSON.stringify([...recent, post.title].slice(-30)));
}

/** Draw the picture and propose the post. Without paid image access, ask the owner for the picture. */
function illustrate(post) {
  let photo;
  try {
    photo = draw(post);
  } catch (error) {
    if (error.code !== 429) throw error;
    set('WAITING', store(post));
    say(post.caption);
    say('الكابشن جاهز 👆 والصورة تتعمل مجاناً من تطبيق Gemini:\n1. انسخ الرسالة الجاية كلها وابعتها لـ Gemini.\n2. احفظ الصورة وابعتها هنا من غير كلام.\nوهركّبها على الكابشن ده وأعرضهم للموافقة.');
    return say(picturePrompt(post));
  }
  propose({ ...post, photo });
}

/** The owner's own picture is used as it is, and so are their words if they sent any. */
function ownPhoto(fileId, caption) {
  const waiting = get('WAITING');
  const ready = !caption && waiting && load(waiting);
  if (ready) {
    drop('WAITING');
    discard(waiting);
    return propose({ ...ready, photo: fileId, own: true });
  }
  const post = caption ? { caption } : write('Write a post to go with this picture.', download(fileId));
  propose({ title: post.title || '', caption: post.caption, format: 'post', photo: fileId, own: true });
}

function revise(post, change) {
  try {
    const { photo, own, ...current } = post;
    const next = write(
      `Current post:\n${JSON.stringify(current)}\n\nChange it as asked, and copy every field that isn't affected exactly.\nRequested change: ${change}`,
    );
    if (!next.caption) throw new Error('Gemini ما كتبش كابشن.');
    const samePicture = own || ['imagePrompt', 'headline', 'format'].every((key) => (next[key] || '') === (post[key] || ''));
    if (own) say('هعدّل الكلام بس، لأن الصورة دي بتاعتك.');
    if (samePicture) propose({ ...post, ...next, photo, format: post.format });
    else illustrate(next);
  } catch (error) {
    propose(post); // give the previous version back
    throw error;
  }
}

function redraw(post) {
  let photo;
  try {
    photo = draw(post);
  } catch (error) {
    propose(post);
    throw error;
  }
  propose({ ...post, photo });
}

function write(request, picture) {
  const parts = [{ text: request }];
  if (picture) parts.unshift({ inlineData: { mimeType: 'image/jpeg', data: Utilities.base64Encode(picture.getBytes()) } });
  const string = { type: 'STRING' };
  const result = gemini(TEXT_MODEL, {
    systemInstruction: { parts: [{ text: RULES }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          reply: string, title: string, caption: string, headline: string, imagePrompt: string,
          format: { type: 'STRING', enum: Object.keys(FORMATS) },
        },
        required: ['reply', 'title', 'caption', 'headline', 'imagePrompt', 'format'],
      },
    },
  });
  let post;
  try {
    post = JSON.parse(result.map((p) => p.text || '').join(''));
  } catch (error) {
    throw new Error('رد Gemini ما وصلش كامل. جرّب تاني.');
  }
  if (!post.reply && !post.caption) throw new Error('Gemini ما كتبش محتوى. جرّب تكتب الموضوع بشكل تاني.');
  if (!FORMATS[post.format]) post.format = 'post';
  return post;
}

function picturePrompt(post) {
  const words = post.headline
    ? `Set exactly this Arabic headline on the picture, right to left, with correctly joined letters, large and easy to read on a phone: "${post.headline}". No other text.`
    : 'No text in the picture.';
  return `Create an image, aspect ratio ${FORMATS[post.format]}.\n${post.imagePrompt}\n\n${BRAND}\n\n${words} No logos or watermarks. No real, identifiable person.`;
}

/** Returns the picture as a blob. */
function draw(post) {
  const result = gemini(IMAGE_MODEL, {
    contents: [{ role: 'user', parts: [{ text: picturePrompt(post) }] }],
    generationConfig: { responseModalities: ['TEXT', 'IMAGE'], imageConfig: { aspectRatio: FORMATS[post.format] } },
  });
  const image = result.filter((p) => p.inlineData).pop();
  if (!image) throw new Error('Gemini ما طلّعش صورة. جرّب تاني أو غيّر الموضوع.');
  return Utilities.newBlob(Utilities.base64Decode(image.inlineData.data), image.inlineData.mimeType, 'post');
}

// ───────────────────────────── الموافقة والنشر ─────────────────────────────

/** `post.photo` is a new blob, or the Telegram file id of a picture already sent. */
function propose(post) {
  const sent = telegram('sendPhoto', { chat_id: get('OWNER_ID'), photo: post.photo });
  const saved = { ...post, photo: sent.photo[sent.photo.length - 1].file_id };
  const id = store(saved);

  say(saved.caption);
  const rows = [[{ text: '✅ موافق، انشره', callback_data: `ok:${id}` }]];
  if (!saved.own) rows.push([{ text: '🖼 صورة تانية', callback_data: `image:${id}` }]);
  rows.push([{ text: '✏️ عدّله', callback_data: `edit:${id}` }, { text: '❌ إلغاء', callback_data: `no:${id}` }]);
  const words = saved.headline ? `\nراجع الكلام اللي على الصورة، المفروض يكون: ${saved.headline}` : '';
  say(`الموافقة بتنشر على صفحة الفيسبوك فوراً.${words}`, rows);
}

/** Keep a post until it is decided, and return its id. */
function store(post) {
  const id = Utilities.getUuid().slice(0, 8);
  set(`POST_${id}`, JSON.stringify(post));
  const index = [...JSON.parse(get('POSTS') || '[]'), id];
  index.splice(0, Math.max(0, index.length - 30)).forEach((old) => drop(`POST_${old}`));
  set('POSTS', JSON.stringify(index));
  return id;
}

const load = (id) => JSON.parse(get(`POST_${id}`) || 'null');

function discard(id) {
  drop(`POST_${id}`);
  set('POSTS', JSON.stringify(JSON.parse(get('POSTS') || '[]').filter((other) => other !== id)));
}

function publish(post) {
  let page, url;
  try {
    page = facebookPage();
    if (!page) {
      propose(post);
      return choosePage();
    }
    url = host(download(post.photo));
  } catch (error) {
    propose(post); // nothing reached Buffer, so it's safe to offer it again
    throw error;
  }

  let result;
  try {
    result = buffer(
      `mutation CreatePost($input: CreatePostInput!) {
        createPost(input: $input) {
          ... on PostActionSuccess { post { id } }
          ... on MutationError { message }
        }
      }`,
      {
        input: {
          channelId: page.id,
          text: post.caption,
          schedulingType: 'automatic',
          mode: 'shareNow',
          assets: [{ image: { url } }],
          metadata: { facebook: { type: post.format === 'story' ? 'story' : 'post' } },
        },
      },
    ).createPost;
  } catch (error) {
    // No clear answer: the post may exist, so don't offer a button that could post it twice.
    say('⚠️ ما وصلنيش تأكيد من Buffer. افتح Buffer واتأكد إذا كان البوست نزل قبل ما تعمله تاني.');
    throw error;
  }
  if (!result || !result.post) {
    propose(post);
    throw new Error(`Buffer رفض البوست: ${(result && result.message) || 'من غير سبب'}`);
  }
  say(`✅ اتبعت للنشر على ${page.displayName || page.name}. هيظهر على الصفحة خلال لحظات.`);
}

function facebookPages() {
  const { account } = buffer('query { account { organizations { id } } }');
  return account.organizations
    .map(({ id }) =>
      buffer('query Channels($input: ChannelsInput!) { channels(input: $input) { id name displayName service } }', {
        input: { organizationId: id },
      }).channels)
    .reduce((all, list) => all.concat(list), [])
    .filter((channel) => channel.service === 'facebook');
}

/** The chosen page, or the only one. Null means the owner has to choose. */
function facebookPage() {
  const pages = facebookPages();
  if (!pages.length) throw new Error('مفيش صفحة فيسبوك متوصلة على Buffer. وصّلها وجرّب تاني.');
  return pages.find((p) => p.id === get('BUFFER_CHANNEL')) || (pages.length === 1 ? pages[0] : null);
}

function choosePage() {
  const pages = facebookPages();
  if (!pages.length) return say('مفيش صفحة فيسبوك متوصلة على Buffer.');
  say('البوستات تنزل على أنهي صفحة؟', pages.map((p) => [{ text: p.displayName || p.name, callback_data: `page:${p.id}` }]));
}

// ───────────────────────────── الخدمات ─────────────────────────────

function secret(name) {
  const value = get(name);
  if (!value) throw new Error(`${name} مش موجود في Script Properties.`);
  return value.trim();
}

/** Error text that is safe to show: network errors can contain the bot token. */
function clean(error) {
  let text = String((error && error.message) || error);
  ['TELEGRAM_BOT_TOKEN', 'GEMINI_API_KEY', 'BUFFER_API_KEY'].forEach((name) => {
    const value = (get(name) || '').trim();
    if (value) text = text.split(value).join('***');
  });
  return text.slice(0, 500);
}

const toLatinDigits = (text) => String(text).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim();

function fetchJson(service, url, options) {
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true, ...options });
  const code = response.getResponseCode();
  let body = null;
  try {
    body = JSON.parse(response.getContentText());
  } catch (error) {
    // handled below: the status code says more than the parse error
  }
  if (code >= 200 && code < 300 && body) return body;
  const detail = body && ((body.error && body.error.message) || body.description || (body.errors && body.errors[0] && body.errors[0].message));
  const failure = new Error(`${service} (${code}): ${detail || 'خطأ من غير تفاصيل'}`);
  failure.code = code;
  throw failure;
}

const json = (body) => ({ method: 'post', contentType: 'application/json', payload: JSON.stringify(body) });

function telegram(method, body) {
  const hasFile = Object.values(body).some((v) => v && typeof v.getBytes === 'function');
  const options = hasFile ? { method: 'post', payload: body } : json(body);
  return fetchJson('Telegram', `https://api.telegram.org/bot${secret('TELEGRAM_BOT_TOKEN')}/${method}`, options).result;
}

function say(text, buttons) {
  const parts = String(text).match(/[^]{1,4000}/g) || [];
  parts.forEach((part, i) => {
    const markup = buttons && i === parts.length - 1 ? { reply_markup: { inline_keyboard: buttons } } : {};
    telegram('sendMessage', { chat_id: get('OWNER_ID'), text: part, ...markup });
  });
}

function download(fileId) {
  const { file_path } = telegram('getFile', { file_id: fileId });
  return UrlFetchApp.fetch(`https://api.telegram.org/file/bot${secret('TELEGRAM_BOT_TOKEN')}/${file_path}`).getBlob();
}

/** With no body it only checks that the key and the model work. */
function gemini(model, body) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}`;
  const headers = { 'x-goog-api-key': secret('GEMINI_API_KEY') };
  if (!body) return fetchJson('Gemini', url, { headers });
  const result = fetchJson('Gemini', `${url}:generateContent`, { ...json(body), headers });
  const candidate = (result.candidates || [])[0] || {};
  const parts = ((candidate.content || {}).parts || []).filter((p) => !p.thought);
  if (!parts.length) {
    const reason = candidate.finishReason || (result.promptFeedback || {}).blockReason || 'مفيش نتيجة';
    throw new Error(`Gemini ما ردّش (${reason}). جرّب صياغة تانية.`);
  }
  return parts;
}

function buffer(query, variables) {
  const headers = { Authorization: `Bearer ${secret('BUFFER_API_KEY')}` };
  const result = fetchJson('Buffer', 'https://api.buffer.com', { ...json({ query, variables }), headers });
  if (result.errors && result.errors.length) throw new Error(`Buffer: ${result.errors[0].message}`);
  return result.data;
}

/**
 * Buffer collects the picture from a public address when it publishes. The picture goes into
 * the bot's own Drive folder, open to anyone who has its link, and is removed after a week.
 */
function host(blob) {
  const folder = pictureFolder();
  const old = folder.getFiles();
  while (old.hasNext()) {
    const file = old.next();
    if (Date.now() - file.getDateCreated().getTime() > KEEP_PICTURES_MS) file.setTrashed(true);
  }
  const file = folder.createFile(blob.setContentType('image/jpeg').setName('post.jpg'));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  // Drive's sharing links open a web page; this address gives the picture itself.
  // Check it the way Buffer will see it, since sharing can take a few seconds to apply.
  const url = `https://lh3.googleusercontent.com/d/${file.getId()}`;
  for (let attempt = 0; attempt < 5; attempt++) {
    const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (response.getResponseCode() === 200 && /^image\//.test(response.getBlob().getContentType())) return url;
    Utilities.sleep(2000);
  }
  file.setTrashed(true);
  throw new Error('رابط الصورة على Google Drive ما اشتغلش.');
}

function pictureFolder() {
  const id = get('FOLDER_ID');
  if (id) {
    try {
      const folder = DriveApp.getFolderById(id);
      if (!folder.isTrashed()) return folder;
    } catch (error) {
      // deleted by hand: make a new one below
    }
  }
  const folder = DriveApp.createFolder('Marwa Bot - صور البوستات');
  set('FOLDER_ID', folder.getId());
  return folder;
}
