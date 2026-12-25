import { FONT_CSS } from "./fonts.js";

export const FORMATS = {
  post: { width: 1080, height: 1350 },
  square: { width: 1080, height: 1080 },
  story: { width: 1080, height: 1920 },
};

const FONTS_SETTLE_MS = 300;
const BUSY_RETRIES = 4;
const BUSY_WAIT_MS = 11_000;

/** HTML that fills the canvas with one image. */
export const fullImage = (src) =>
  `<img src="${src}" style="display:block;width:100%;height:100%;object-fit:cover">`;

/** Draw a design in a headless browser and return it as base64 JPEG. */
export async function render({ env, telegram, store, html, format }) {
  const { width, height } = FORMATS[format];
  let body = html;
  for (const [tag, id] of new Map([...html.matchAll(/\{\{photo:(\d+)\}\}/g)].map((m) => [m[0], Number(m[1])]))) {
    body = body.replaceAll(tag, `data:image/jpeg;base64,${await telegram.download(store.photo(id))}`);
  }
  body = body.replace(/\{\{image:(\d+)\}\}/g, (_, id) => `data:image/jpeg;base64,${store.image(Number(id))}`);
  const page = `<!doctype html><html><head><meta charset="utf-8">
<style>${FONT_CSS}
*{box-sizing:border-box}html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}body{position:relative;font-family:Cairo,Jost,sans-serif}</style>
</head><body>${body}</body></html>`;

  for (let attempt = 0; ; attempt++) {
    const res = await env.BROWSER.quickAction("screenshot", {
      html: page,
      viewport: { width, height },
      gotoOptions: { waitUntil: "load", timeout: 30_000 },
      waitForTimeout: FONTS_SETTLE_MS,
      screenshotOptions: { type: "jpeg", quality: 95 },
      // The page is model output: no scripts, and nothing loaded from the web.
      setJavaScriptEnabled: false,
      allowRequestPattern: ["^data:", "^about:"],
    });
    if (res.ok) return Buffer.from(await res.arrayBuffer()).toString("base64");
    const detail = (await res.text()).slice(0, 300);
    // The free plan allows only a few screenshots a minute.
    if (res.status !== 429 || attempt >= BUSY_RETRIES) throw new Error(`Rendering failed (${res.status}): ${detail}`);
    await new Promise((r) => setTimeout(r, BUSY_WAIT_MS));
  }
}
