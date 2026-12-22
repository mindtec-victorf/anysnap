'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { EXIT, fail } = require('./errors');
const { playwright } = require('./runtime');

/** Longest wait, in milliseconds, for every request to finish after the load event; past it only new content holds the freeze (see `trackNetwork`). */
const QUIET_MS = 5000;

/** Longest wait, in milliseconds, for new content after the load event before the page is frozen as it is. */
const CONTENT_MS = 20000;

/** Kinds of request that bring content the freeze cannot fetch by itself. */
const CONTENT = ['document', 'script', 'stylesheet', 'fetch', 'xhr'];

/** Bytes of a video or audio file asked for at a time (see `chunkMedia`). */
const MEDIA_CHUNK = 1024 * 1024;

/** How long, in milliseconds, no request may be in flight for the network to count as quiet. */
const QUIET_WINDOW_MS = 250;

/** @type {number} */
const CLOSE_MS = 10000;

/** @type {WeakMap<Object, number|null>} */
const PIDS = new WeakMap();

/** @type {string[]} */
const LEAN_ARGS = ['--in-process-gpu', '--no-zygote'];

/**
 * Makes `page` ask for its video and audio files MEDIA_CHUNK bytes at a time: the open-ended `Range` the player sends gets an end, and
 * the player asks for the next part when it needs it. A player that has enough keeps an open-ended answer waiting, and the browser
 * opens at most six connections to an HTTP/1.1 server, so six videos would hold back every image and script behind them. A server
 * without ranges answers as before.
 * @param {import('playwright').Page} page
 * @returns {Promise<void>}
 */
async function chunkMedia(page) {
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Fetch.requestPaused', ({ requestId, request }) => {
    const headers = Object.entries(request.headers).map(([name, value]) => {
      const from = /^range$/i.test(name) && /^bytes=(\d+)-$/.exec(value);
      return { name, value: from ? `${value}${Number(from[1]) + MEDIA_CHUNK - 1}` : value };
    });
    cdp.send('Fetch.continueRequest', { requestId, headers }).catch(() => null);
  });
  await cdp.send('Fetch.enable', { patterns: [{ resourceType: 'Media' }] });
}

/**
 * Starts following the requests of `page` in flight. Never followed: media, which a player keeps open while it plays, event
 * streams, and, once its size is known, an image above `maxBytes`, which the frozen page links instead of holding.
 * `reset` forgets the requests in flight, for a new navigation. `quiet` waits until no request has been in flight for
 * `QUIET_WINDOW_MS`, and the page's main thread was idle, or `QUIET_WINDOW_MS` went by, in the same time and is not busy at the end. After `QUIET_MS`, or
 * from the start with `since`, a time in ms, only new content counts, and with `since` it returns at once when none was asked for from then on:
 * a request of a kind in CONTENT whose method, address (numbers of ten digits or more, as in a time stamp, left out) and body
 * differ from every one already answered, so a page that polls is not waited for. It gives up after `cap` ms, and a later
 * call does not wait for the same requests again.
 * @param {import('playwright').Page} page
 * @param {number} maxBytes
 * @returns {{reset: () => void, quiet: (wait?: {cap?: number, since?: number}) => Promise<string[]>}} `quiet` gives the addresses,
 *   without their query, of the new content still in flight when it gave up; empty when the network went quiet
 */
function trackNetwork(page, maxBytes) {
  const flying = new Map();
  const answered = new Set();
  let last = Date.now(), fresh = Date.now();
  const touch = (isNew) => { last = Date.now(); if (isNew) fresh = last; };
  page.on('request', (r) => {
    const kind = r.resourceType();
    if (['media', 'eventsource', 'websocket', 'ping'].includes(kind)) return;
    const key = `${r.method()} ${r.url().replace(/\d{10,}/g, '')} ${r.postData() || ''}`;
    const isNew = CONTENT.includes(kind) && !answered.has(key);
    flying.set(r, { key, isNew });
    touch(isNew);
  });
  const end = (r) => {
    const f = flying.get(r);
    if (!f) return;
    flying.delete(r);
    answered.add(f.key);
    touch(f.isNew);
  };
  page.on('requestfinished', end);
  page.on('requestfailed', end);
  page.on('response', (r) => {
    const h = r.headers();
    if (/^text\/event-stream/i.test(h['content-type'] || '') || (r.request().resourceType() === 'image' && Number(h['content-length']) > maxBytes)) end(r.request());
  });
  const turn = (timeout) => Promise.race([page.evaluate((ms) => new Promise((ok) => { requestIdleCallback(ok, { timeout: ms }); }), timeout).catch(() => null), page.waitForTimeout(1000).catch(() => null)]);
  const quiet = async ({ cap = CONTENT_MS, since = null } = {}) => {
    const start = Date.now();
    const late = () => since != null || Date.now() - start >= QUIET_MS;
    const news = () => [...flying].filter(([, f]) => f.isNew && !answered.has(f.key));
    const waiting = () => (late() ? news().length : flying.size);
    const stamp = () => (late() ? fresh : last);
    if (since != null) {
      await turn(100);
      if (fresh < since && !waiting()) return [];
    }
    let idle = {};
    while (Date.now() - start < cap) {
      const at = stamp();
      if (!waiting()) {
        if (idle.at !== at) {
          const mine = idle = { at, done: false };
          turn(QUIET_WINDOW_MS).then(() => { mine.done = true; });
        }
        if (idle.done && Date.now() - at >= QUIET_WINDOW_MS) {
          await turn(1);
          if (!waiting() && stamp() === at) return [];
        }
      }
      await page.waitForTimeout(25);
    }
    const left = news();
    for (const [, f] of left) f.isNew = false;
    return left.map(([r]) => r.url().split(/[?#]/)[0]);
  };
  return { reset: () => flying.clear(), quiet };
}

/**
 * Waits until the fonts of `page` are loaded and two frames have been painted, so the layout of the last change is on screen.
 * Resolves after 1 s at most, also when the page paints no frames, as a tab that is not shown does.
 * @param {import('playwright').Page} page
 * @returns {Promise<void>}
 */
async function painted(page) {
  await page.evaluate(() => new Promise((ok) => {
    setTimeout(ok, 1000);
    document.fonts.ready.then(() => requestAnimationFrame(() => requestAnimationFrame(ok)));
  }));
}
const { inPageMeasure, inPageScroll, inPageMark, inPageSettle, inPageTop, inPageKeepTop, inPageDialogs, inPagePin, inPageNest, inPageRestore, inPagePrepare, inPageSprites, inPageFreeze, inPageFinish } = require('./freeze');
const { inlineCss } = require('./css');
const { ASSET, createFetcher, trackLoaded, localTwin, privateHost } = require('./assets');
const { inPageCollect, inPageApply, collectArgs, plan, residual, zero } = require('./scrub');

const MODES = ['pii', 'keep', 'all'];
const MAX_HEIGHT = 12000;

/**
 * Checks and fills the options, throwing a usage error on bad input.
 * @param {string} url
 * @param {object} o
 * @returns {object}
 */
function normalize(url, o) {
  const bad = (m) => fail('usage', m, EXIT.USAGE);
  if (!/^(https?|file):/i.test(String(url || ''))) throw bad('url must start with http://, https:// or file://');
  const width = Number(o.width ?? 1100);
  if (!Number.isInteger(width) || width < 200 || width > 4000) throw bad('width must be an integer between 200 and 4000');
  const data = o.data ?? 'pii';
  if (!MODES.includes(data)) throw bad(`data must be one of ${MODES.join(', ')}`);
  const maxAssetKb = Number(o.maxAssetKb ?? 2048);
  if (!(maxAssetKb > 0)) throw bad('maxAssetKb must be a positive number');
  const clipSeconds = Number(o.clipSeconds ?? 3);
  if (!(clipSeconds >= 1 && clipSeconds <= 30)) throw bad('clipSeconds must be a number between 1 and 30');
  if (o.state && !fs.existsSync(o.state)) throw bad(`state file not found: ${o.state}`);
  if (o.cssDir && !o.out) throw bad('css-dir needs out: the page links the CSS file by a path relative to it');
  if (o.assetDir && !o.out) throw bad('asset-dir needs out: the page links the font and image files by a path relative to it');
  const scroll = o.scroll == null ? null : o.scroll;
  if (scroll && (typeof scroll !== 'object' || !((Number.isFinite(scroll.to) && scroll.to >= 0) || (typeof scroll.to === 'string' && scroll.to))
    || (scroll.selector != null && (typeof scroll.selector !== 'string' || !scroll.selector)))) {
    throw bad('scroll must be {selector?, to}: to is px from the top (a number) or the CSS selector of the element brought to the top');
  }
  const timeout = Number(o.timeout ?? 60000);
  if (!(Number.isFinite(timeout) && timeout > 0)) throw bad('timeout must be a positive number of milliseconds');
  const steps = [...[].concat(o.steps || []), ...[].concat(o.click || []).map((c) => ({ click: c })), ...[].concat(o.wait || []).map((w) => ({ wait: w }))];
  for (const s of steps) {
    const keys = s && typeof s === 'object' ? Object.keys(s) : [];
    const v = keys.length === 1 ? s[keys[0]] : null;
    const ok = keys.length === 1 && (['click', 'wait'].includes(keys[0]) ? typeof v === 'string' && v
      : ['fill', 'select'].includes(keys[0]) && v && typeof v === 'object' && typeof v.selector === 'string' && v.selector && typeof v.value === 'string');
    if (!ok) {
      throw bad('each step must be {"click": "<visible text or css>"}, {"wait": "<css>"}, {"fill": {"selector": "<css>", "value": "<text>"}} or {"select": {"selector": "<css>", "value": "<value or label>"}}');
    }
  }
  return {
    width, data, maxAssetKb, state: o.state, out: o.out, cssDir: o.cssDir, assetDir: o.assetDir, cdp: o.cdp || process.env.ANYSNAP_CDP || '',
    seed: o.seed != null ? String(o.seed) : crypto.randomBytes(16).toString('hex'),
    before: [].concat(o.before || []), steps, clip: [].concat(o.clip || []), clipSeconds,
    scroll: scroll && { selector: scroll.selector || null, to: scroll.to },
    timeout, images: o.images || new Map(), testForceResidual: Boolean(o.testForceResidual),
  };
}

/**
 * Clicks an element given as a CSS selector or as its visible text, then lets the page settle.
 * @param {import('playwright').Page} page
 * @param {string} what
 * @returns {Promise<void>}
 */
const CLIP_BYTES_PER_SECOND = 1024 * 1024;

/**
 * Records the canvases matched by the CSS selectors `selectors` as clips: each matching canvas with a size is recorded for
 * `seconds` seconds at 30 frames per second as a WebM video (VP9, else VP8; transparency kept where the browser encodes it), all at
 * once, and the video is stored on it as `data-anysnap-video` (a data URL), which the frozen page shows in its place as a
 * looping video (see `inPageFreeze`). A clip larger than CLIP_BYTES_PER_SECOND per second recorded, or one the browser cannot record, is dropped and the
 * canvas is frozen as a picture. Does nothing without selectors.
 * @param {import('playwright').Page} page
 * @param {string[]} selectors
 * @param {number} seconds length of each clip, from 1 to 30
 * @returns {Promise<void>}
 * @throws {Error} `clip_not_found` when a selector matches no canvas with a size
 */
async function recordClips(page, selectors, seconds) {
  if (!selectors.length) return;
  const missing = await page.evaluate(async ({ selectors, ms, maxBytes }) => {
    const pick = (sel) => Array.from(document.querySelectorAll(sel)).filter((c) => c instanceof HTMLCanvasElement && c.width && c.height);
    const miss = selectors.find((sel) => !pick(sel).length);
    if (miss) return miss;
    const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    const record = async (c) => {
      const rec = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: Math.min(8e6, Math.max(5e5, c.width * c.height * 30)) });
      const parts = [];
      rec.ondataavailable = (e) => parts.push(e.data);
      const stopped = new Promise((ok) => { rec.onstop = ok; });
      rec.start();
      await new Promise((ok) => setTimeout(ok, ms));
      rec.stop();
      await stopped;
      const blob = new Blob(parts, { type: 'video/webm' });
      if (!blob.size || blob.size > maxBytes) return;
      const url = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
      c.setAttribute('data-anysnap-video', url);
    };
    if (type) await Promise.all([...new Set(selectors.flatMap(pick))].map((c) => record(c).catch(() => null)));
    return null;
  }, { selectors, ms: seconds * 1000, maxBytes: seconds * CLIP_BYTES_PER_SECOND });
  if (missing) throw fail('clip_not_found', `no canvas to record for "${missing}"`, EXIT.PAGE_FAILED);
}

/**
 * Pictures every WebGL canvas of the live page (a canvas with a size whose 2D context is unavailable) as it is drawn on
 * screen, alone on a transparent background (the page background left out too), and stores the picture on it as `data-anysnap-canvas`, because reading such a
 * canvas back from script gives an empty image. A canvas that cannot be pictured keeps no picture.
 * @param {import('playwright').Page} page
 * @returns {Promise<void>}
 */
async function shootGl(page) {
  const n = await page.evaluate(() => {
    let i = 0;
    for (const c of document.querySelectorAll('canvas')) if (c.width && c.height && c.getContext('2d') === null) c.setAttribute('data-anysnap-gl', String(i++));
    return i;
  });
  if (!n) return;
  const hide = await page.addStyleTag({ content: '*{visibility:hidden!important}html,body{background:transparent!important}canvas[data-anysnap-gl]{visibility:visible!important}' });
  for (let i = 0; i < n; i++) {
    const el = page.locator(`canvas[data-anysnap-gl="${i}"]`);
    const png = await el.screenshot({ type: 'png', omitBackground: true, animations: 'disabled' }).catch(() => null);
    await el.evaluate((c, data) => { c.removeAttribute('data-anysnap-gl'); if (data) c.setAttribute('data-anysnap-canvas', data); }, png && `data:image/png;base64,${png.toString('base64')}`);
  }
  await hide.evaluate((s) => s.remove());
}

/**
 * Runs one step of `snapshot`: `{click}` waits for a visible element matching the CSS selector or, failing that, the exact
 * visible text, then any visible text containing it, clicks it and lets the page settle; `{wait}` waits for a visible element
 * matching the CSS selector; `{fill: {selector, value}}` types `value` into the visible field the selector matches and fires
 * `input` and `change`; `{select: {selector, value}}` chooses in the visible `<select>` the selector matches the option whose
 * value is `value` or, when none has it, whose label is, and fires `input` and `change`. A trailing `>> nth=<n>` on the
 * selector picks the n-th visible match, from 0 (default the first). Each looks again every 100 ms for up to `timeout` ms; past
 * it the step fails with exit code 4 (`click_not_found`, `wait_timeout`, `fill_not_found` or `select_not_found`; `click_failed`,
 * `fill_failed` or `select_failed` when the element was found but the action did not land, e.g. a select with no such
 * option), in a message that names the step, the selector and how many elements matched and how many of them were visible
 * the last time it looked.
 * @param {import('playwright').Page} page
 * @param {{click: string}|{wait: string}|{fill: {selector: string, value: string}}|{select: {selector: string, value: string}}} step
 * @param {number} timeout milliseconds
 * @returns {Promise<void>}
 */
async function runStep(page, step, timeout) {
  const kind = Object.keys(step)[0];
  const what = typeof step[kind] === 'string' ? step[kind] : step[kind].selector;
  const nthOf = /^(.*?)\s*>>\s*nth=(\d+)\s*$/.exec(what);
  const sel = nthOf ? nthOf[1] : what;
  const nth = nthOf ? Number(nthOf[2]) : 0;
  const ways = kind === 'click' ? [page.locator(sel), page.getByText(sel, { exact: true }), page.getByText(sel)] : [page.locator(sel)];
  const stop = Date.now() + timeout;
  let seen = { matched: 0, visible: 0 }, problem = '';
  for (;;) {
    for (const loc of ways) {
      let r;
      try {
        r = await loc.evaluateAll((els, n) => {
          const shown = els.map((e, i) => [e.getBoundingClientRect(), i]).filter(([b, i]) => b.width > 0 && b.height > 0 && getComputedStyle(els[i]).visibility !== 'hidden');
          return { matched: els.length, visible: shown.length, at: shown[n] ? shown[n][1] : -1 };
        }, nth);
      } catch (e) {
        problem = e.message.split('\n')[0];
        continue;
      }
      if (r.matched > seen.matched || r.visible > seen.visible) seen = r;
      if (r.at < 0) continue;
      if (kind === 'wait') return;
      const el = loc.nth(r.at);
      const left = Math.max(stop - Date.now(), 1000);
      try {
        if (kind === 'click') await el.click({ timeout: left });
        else if (kind === 'fill') {
          await el.fill(step.fill.value, { timeout: left });
          await el.dispatchEvent('change');
        } else {
          const byValue = await el.evaluate((s, v) => Array.from(s.options || []).some((o) => o.value === v), step.select.value);
          await el.selectOption(byValue ? { value: step.select.value } : { label: step.select.value }, { timeout: Math.min(left, 2000) });
        }
      } catch (e) {
        throw fail(`${kind}_failed`, `--${kind} "${what}": the element was found but ${kind === 'click' ? 'could not be clicked' : kind === 'fill' ? 'could not be filled' : 'has no such option'}: ${e.message.split('\n')[0]}`, EXIT.PAGE_FAILED);
      }
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => null);
      await page.waitForTimeout(300);
      return;
    }
    if (Date.now() >= stop) break;
    await page.waitForTimeout(100);
  }
  const counts = `${seen.matched} matched, ${seen.visible} visible${nthOf ? `, nth=${nth} asked` : ''}`;
  const why = seen.matched === 0 && problem ? `; ${problem}` : '';
  if (kind === 'wait') throw fail('wait_timeout', `--wait "${what}": no visible element after ${timeout} ms (${counts})${why}`, EXIT.PAGE_FAILED);
  throw fail(`${kind}_not_found`, `--${kind} "${what}": nothing visible to ${kind} after ${timeout} ms (${counts})${why}`, EXIT.PAGE_FAILED);
}

/**
 * Grows the viewport until the page and its inner scroll areas show all their content: at most three rounds, capped at 12000 px.
 * An inner area that a taller viewport did not help, because its height is fixed, stops counting.
 * @param {import('playwright').Page} page
 * @param {number} width
 * @returns {Promise<number>} the final viewport height
 */
async function fit(page, width) {
  let height = 900, hidden = Infinity;
  for (let i = 0; i < 3; i++) {
    const m = await page.evaluate(inPageMeasure);
    const need = Math.min(MAX_HEIGHT, Math.max(m.doc, m.extra < hidden ? height + m.extra : 0));
    hidden = m.extra;
    if (need <= height) break;
    height = need;
    await page.setViewportSize({ width, height });
    await painted(page);
  }
  return height;
}

/**
 * Shrink in place, in `list`, each PNG, JPEG or WebP data URI that is longer than 400 000 characters, or longer than 20 000 and
 * shown (per `boxes`) with a longest side of at most 400 CSS px: decoded in a new page of `browser`, scaled so its longest side is
 * at most `max` px and at most twice the side it was shown at, and re-encoded as WebP at quality 0.85, kept only when the result is
 * smaller; one image at a time, each distinct image and size once for all the calls that share `done`, also when they run at once. Any other entry, and an image that fails to decode, stays as it is.
 * The page is opened only when there is an image to shrink that `done` lacks.
 * @param {Object} browser the Playwright browser of the snapshot
 * @param {(string|null)[]} list data URIs or URLs, changed in place
 * @param {number[]} boxes longest side each entry was shown at, in CSS px (0 when unknown)
 * @param {number} max longest side in px
 * @param {Map<string, Promise<string>>} done images already shrunk or being shrunk, by size and SHA-256 of the data URI; grows here
 * @returns {Promise<void>}
 */
async function shrinkImages(browser, list, boxes, max, done) {
  const small = (i) => boxes[i] > 0 && boxes[i] <= 400;
  const big = list.map((u, i) => (typeof u === 'string' && (u.length > 400000 || (u.length > 20000 && small(i))) && /^data:image\/(png|jpeg|webp)[;,]/.test(u) ? i : -1)).filter((i) => i >= 0);
  let page = null;
  const shrink = async (u, side) => {
    page = page || await browser.newPage();
    return page.evaluate(async ({ u, side }) => {
      try {
        const bmp = await createImageBitmap(await (await fetch(u)).blob());
        const k = Math.min(1, side / Math.max(bmp.width, bmp.height));
        const c = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * k)), Math.max(1, Math.round(bmp.height * k)));
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        bmp.close();
        const blob = await c.convertToBlob({ type: 'image/webp', quality: 0.85 });
        const data = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(blob); });
        return data.length < u.length ? data : u;
      } catch (_) {
        return u;
      }
    }, { u, side }).catch(() => u);
  };
  try {
    for (const i of big) {
      const side = boxes[i] > 0 ? Math.min(max, boxes[i] * 2) : max;
      const key = `${side}:${crypto.createHash('sha256').update(list[i]).digest('hex')}`;
      if (!done.has(key)) done.set(key, shrink(list[i], side));
      list[i] = await done.get(key);
    }
  } finally {
    if (page) await page.close().catch(() => null);
  }
}

/**
 * Start a headless browser: Playwright's own Chromium when it is installed, else the Chrome installed on this machine,
 * else the installed Edge, so nothing has to be downloaded where Chrome or Edge exists. A started browser runs its GPU
 * work inside the browser process and, on Linux, without the zygote processes, which takes about 100 MB off each
 * browser while pages render the same, WebGL included. With `cdp` it connects to that
 * running browser instead (its DevTools endpoint); closing the result then only disconnects and drops the contexts this
 * snapshot made. A browser it starts has its browser process id recorded, so `close` can kill it; a browser it
 * connects to has none. Throws a `missing_browser` error when no browser starts or `cdp` does not answer.
 * @param {Object} chromium Playwright's chromium launcher
 * @param {string} [cdp] DevTools endpoint of a running browser, e.g. http://127.0.0.1:9222
 * @returns {Promise<Object>} the browser
 */
async function launch(chromium, cdp) {
  if (cdp) {
    try {
      return await chromium.connectOverCDP(cdp);
    } catch (e) {
      throw fail('missing_browser', `No browser answered at ${cdp}: ${e.message.split('\n')[0]}`, EXIT.MISSING_BROWSER);
    }
  }
  let last;
  for (const channel of [undefined, 'chrome', 'msedge']) {
    let browser;
    try {
      browser = await chromium.launch({ channel, args: LEAN_ARGS });
    } catch (e) {
      last = e;
      continue;
    }
    PIDS.set(browser, await browserPid(browser));
    return browser;
  }
  throw fail('missing_browser', `No browser started (Chrome, Edge or Chromium): ${last.message.split('\n')[0]}. Install Chrome, or run: npx playwright install chromium`, EXIT.MISSING_BROWSER);
}

/**
 * Captures the live page as shown at its top: marks the scrolled elements and open popovers (see `inPageMark`), scrolls to the top, brings its animations to their end state (see `inPageSettle`), gives modal dialogs their backdrop (see `inPageDialogs`), pins its fixed elements, grows the viewport to `width` and the
 * content height without letting that change how the first screen looks (see `inPageTop` and `inPageKeepTop`), waits with `quiet` for what the taller window made the page ask for, settles the animations it started, records the canvases matched by `clips` (see `recordClips`), photographs WebGL canvases, keeps links inside links together (see `inPageNest`) and serializes
 * the page and its same-origin frames. It changes the live page: `inPageRestore` takes the DOM changes back.
 * @param {import('playwright').Page} page
 * @param {number} width viewport width in CSS pixels
 * @param {string[]} [clips] CSS selectors of the canvases recorded as clips
 * @param {number} [clipSeconds] length of each clip in seconds
 * @param {((since: number) => Promise<void>)|null} [quiet] waits for the content requested since a time in ms, when the viewport started to grow; not called when it did not
 * @returns {Promise<{height: number, live: object, frames: {live: object, kids: object[]}[], scrolled: number, popovers: number}>}
 *   `live` is what inPagePrepare returned; `scrolled` and `popovers` count the marks of `inPageMark`
 */
async function captureLive(page, width, clips = [], clipSeconds = 3, quiet = null) {
  const { scrolled, popovers } = await page.evaluate(inPageMark);
  await page.evaluate(() => window.scrollTo({ top: 0, left: 0, behavior: 'instant' }));
  await page.evaluate(inPageSettle);
  await page.evaluate(inPageDialogs);
  await page.evaluate(inPagePin);
  await page.evaluate(inPageTop);
  const before = Date.now();
  const height = await fit(page, width);
  if (quiet && height > 900) await quiet(before);
  await page.evaluate(inPageSettle, true);
  await page.evaluate(inPageKeepTop);
  await recordClips(page, clips, clipSeconds);
  await shootGl(page);
  const origin = new URL(page.url()).origin;
  /**
   * Captures the same-origin child frames of `frame`, deepest first, marking each frame element with its index in
   * the returned list so the frozen frame can be put back in its `srcdoc`.
   * @param {import('playwright').Frame} frame
   * @returns {Promise<{live: object, kids: object[]}[]>}
   */
  const capture = async (frame) => {
    const list = [];
    for (const f of frame.childFrames()) {
      let same = false;
      try { same = /^about:(blank|srcdoc)$/.test(f.url()) || new URL(f.url()).origin === origin; } catch (_) { same = false; }
      const el = same ? await f.frameElement().catch(() => null) : null;
      if (!el) continue;
      const kids = await capture(f);
      const inner = await f.evaluate(inPageNest).then(() => f.evaluate(inPagePrepare)).catch(() => null);
      if (!inner) continue;
      await el.evaluate((n, i) => n.setAttribute('data-anysnap-frame', String(i)), list.length);
      list.push({ live: inner, kids });
    }
    return list;
  };
  const frames = await capture(page.mainFrame());
  await page.evaluate(inPageNest);
  const live = await page.evaluate(inPagePrepare);
  return { height, live, frames, scrolled, popovers };
}

/**
 * Turns every address of the asset folder in `text` (ASSET followed by a file name) into the path of that file in
 * `assetDir`, relative to the folder `from`, with / separators.
 * @param {string} text
 * @param {string} from folder the addresses are read from
 * @param {string} assetDir
 * @returns {string}
 */
function place(text, from, assetDir) {
  const rel = path.relative(path.resolve(from), path.resolve(assetDir)).split(path.sep).join('/');
  return text.split(ASSET).join(rel ? `${rel}/` : '');
}

/**
 * Writes `data` to `file`, creating its folder, unless the file exists; through a temporary file, so writers running at
 * once never leave half a file.
 * @param {string} file
 * @param {string|Buffer} data
 * @returns {void}
 */
function writeOnce(file, data) {
  if (fs.existsSync(file)) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

/**
 * Freezes a captured page into one HTML file in a scriptless page of `browser`: replaces personal data (`o.data`),
 * inlines styles and media fetched with the cookies of `context`, puts the frames back and checks for residual personal
 * data. Contexts it opens are pushed to `made` for the caller to close.
 * @param {import('playwright').Browser} browser
 * @param {import('playwright').BrowserContext} context the context of the captured page
 * @param {string} url the page address, the origin of its assets
 * @param {object} o normalized options
 * @param {{live: object, frames: object[], loaded?: Map<string, {body: Buffer, type: string}>}} captured what captureLive returned, with what the
 *   browser received for the page's stylesheets, fonts and images (see `trackLoaded`), reused instead of asking the server again
 * @param {object[]} made contexts to close
 * @returns {Promise<{html: string, title: string, sheets: {file: string, text: string}[], files: Map<string, Buffer>, replaced: Record<string, number>}>}
 *   `sheets` are the stylesheets moved to `o.cssDir`; `files` the fonts and images bound for `o.assetDir`, by file name
 */
async function freezeCaptured(browser, context, url, o, captured, made) {
  const page0 = captured.live;
  let title = page0.title;
  const sheets = [];
  const files = new Map();
  const replaced = zero();
  const quietContext = await browser.newContext({ javaScriptEnabled: false });
  made.push(quietContext);
  const quiet = await quietContext.newPage();
  const load = (markup) => quiet.evaluate((m) => { window.__anysnapDoc = Document.parseHTMLUnsafe(m); return window.__anysnapDoc.title; }, markup);
  const session = {
    userAgent: page0.userAgent,
    cookies: async (u) => (await context.cookies(u)).map((c) => `${c.name}=${c.value}`).join('; '),
  };
  const fetcher = await createFetcher(session, { target: url, maxBytes: o.maxAssetKb * 1024, files: o.assetDir ? files : undefined, loaded: captured.loaded });
  /**
   * Freezes one captured document (the page, or a same-origin frame when `main` is false): replaces personal data,
   * draws sprites, inlines styles and media, checks for residual personal data and returns the HTML. Only the page
   * moves its head stylesheets to `sheets`; every document adds its replacement counts to `replaced`.
   * @param {{markup: string, base: string}} live what inPagePrepare returned
   * @param {boolean} main true for the page itself
   * @returns {Promise<string>}
   */
  const freezeDoc = async (live, main) => {
    await load(live.markup);
    let planned = null;
    if (o.data !== 'keep') {
      const targets = await quiet.evaluate(inPageCollect, collectArgs());
      planned = plan(targets, { mode: o.data, seed: o.seed });
      if (!o.testForceResidual) await quiet.evaluate(inPageApply, planned.edits);
      for (const [k, v] of Object.entries(planned.counts)) replaced[k] = (replaced[k] || 0) + v;
    }
    const spriteUrls = await quiet.evaluate(inPageSprites, { base: live.base });
    const sprites = Object.fromEntries(await Promise.all(spriteUrls.map(async (u) => [u, await fetcher.text(u)])));
    const needs = await quiet.evaluate(inPageFreeze, { base: live.base, sprites });
    const [styles, attrs, media] = await Promise.all([
      Promise.all(needs.styles.map(async (st) => {
        if (st.text != null) return inlineCss(st.text, live.base, fetcher);
        const css = await fetcher.text(st.href);
        return css == null ? null : inlineCss(css, st.href, fetcher);
      })),
      Promise.all(needs.attrs.map((a) => inlineCss(a, live.base, fetcher))),
      Promise.all(needs.media.map((u, i) => (u.startsWith('data:') ? u : fetcher.asset(u, needs.boxes[i] > 0 && needs.boxes[i] <= 400 ? 20 * 1024 * 1024 : undefined)))),
    ]);
    await shrinkImages(browser, media, needs.boxes, Math.max(1600, o.width * 2), o.images);
    needs.media.forEach((u, i) => { if (media[i] && !u.startsWith('data:')) media[i] = fetcher.keep(media[i]); });
    let shared = null;
    if (main && o.cssDir) {
      shared = needs.styles.flatMap((st, i) => {
        if (!st.head || !styles[i]) return [];
        const text = o.assetDir ? place(styles[i], o.cssDir, o.assetDir) : styles[i];
        const file = path.resolve(o.cssDir, `${crypto.createHash('sha256').update(text).digest('hex').slice(0, 12)}.css`);
        sheets.push({ file, text });
        return [{ i, href: path.relative(path.dirname(path.resolve(o.out)), file).split(path.sep).join('/') }];
      });
    }
    const out = await quiet.evaluate(inPageFinish, { styles, attrs, media, shared });
    if (planned) {
      const t = await load(out);
      if (main) title = t;
      const left = residual(await quiet.evaluate(inPageCollect, collectArgs()), main && sheets.length ? [out, ...sheets.map((sh) => sh.text)].join('\n') : out, planned);
      if (Object.keys(left).length) {
        throw fail('residual_pii', `personal data left after replacement (${Object.entries(left).map(([k, v]) => `${k}: ${v}`).join(', ')}); nothing was written`, EXIT.RESIDUAL_PII, { residual: left });
      }
    }
    return out;
  };
  /**
   * Freezes a captured document and its frames: each frame is frozen first and put in the `srcdoc` of its marked
   * frame element; frame elements whose frame could not be frozen keep their `src`.
   * @param {object} live what inPagePrepare returned
   * @param {{live: object, kids: object[]}[]} kids its captured frames
   * @param {boolean} main true for the page itself
   * @returns {Promise<string>}
   */
  const freezeTree = async (live, kids, main) => {
    const inner = [];
    for (const k of kids) inner.push(await freezeTree(k.live, k.kids, false));
    const out = await freezeDoc(live, main);
    if (!inner.length) return out;
    return quiet.evaluate(({ page, docs }) => {
      const doc = Document.parseHTMLUnsafe(page);
      for (const el of Array.from(doc.querySelectorAll('iframe[data-anysnap-frame]'))) {
        const i = Number(el.getAttribute('data-anysnap-frame'));
        el.removeAttribute('data-anysnap-frame');
        if (docs[i] == null) continue;
        el.removeAttribute('src');
        el.setAttribute('srcdoc', docs[i]);
      }
      return (doc.doctype ? '<!DOCTYPE html>' : '') + doc.documentElement.outerHTML;
    }, { page: out, docs: inner });
  };
  const html = await freezeTree(page0, captured.frames, true);
  return { html, title, sheets, files, replaced };
}

/**
 * Builds the result of a freeze and, when `o.out` is set, writes the HTML there, and each moved stylesheet and each font
 * or image file of the asset folder once (see `writeOnce`); the addresses of the asset folder become paths relative to the page.
 * @param {object} o normalized options
 * @param {string} url
 * @param {{html: string, title: string, sheets: {file: string, text: string}[], files: Map<string, Buffer>, replaced: Record<string, number>}} frozen
 * @param {number} height viewport height of the capture
 * @returns {{file?: string, css?: string[], html: string, url: string, title: string, width: number, height: number, bytes: number, replaced: Record<string, number>}}
 */
function finish(o, url, { html, title, sheets, files, replaced }, height) {
  if (o.assetDir) html = place(html, path.dirname(path.resolve(o.out)), o.assetDir);
  const bytes = Buffer.byteLength(html, 'utf8');
  const result = { html, url, title, width: o.width, height, bytes, replaced };
  if (o.out) {
    try {
      for (const [name, body] of files) writeOnce(path.resolve(o.assetDir, name), body);
      for (const sh of sheets) writeOnce(sh.file, sh.text);
      if (sheets.length) result.css = [...new Set(sheets.map((sh) => sh.file))];
      fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
      fs.writeFileSync(o.out, html, 'utf8');
    } catch (e) {
      throw fail('write_failed', `could not write ${o.out}: ${e.message}`, EXIT.ERROR);
    }
    result.file = path.resolve(o.out);
  }
  return result;
}

/**
 * Asks a running browser for the process id of its browser process.
 * @param {Object} browser a Playwright Chromium browser
 * @returns {Promise<number|null>} the process id, or null when the browser does not tell it
 */
async function browserPid(browser) {
  try {
    const session = await browser.newBrowserCDPSession();
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    await session.detach().catch(() => null);
    return processInfo.find((p) => p.type === 'browser')?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Kills a process with its child processes: `taskkill /T /F` on Windows, SIGKILL to its process group elsewhere
 * (Playwright starts the browser as the leader of its own group), or to the process alone when it leads none.
 * @param {number} pid
 * @returns {boolean} whether the kill was delivered
 */
function killTree(pid) {
  if (process.platform === 'win32') return spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true }).status === 0;
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, 'SIGKILL');
      return true;
    } catch {
      continue;
    }
  }
  return false;
}

/**
 * Closes a browser and waits for it up to `ms`. A browser started by `launch` that is still open then is killed with
 * its child processes; a browser `launch` connected to (`cdp`) is never killed. When the browser did not close in
 * time, the notice is written to stderr as one line starting with `anysnap: ` and returned. Never throws.
 * @param {Object} browser a browser from `launch`
 * @param {number} [ms=10000] longest wait for the browser to close, in milliseconds
 * @returns {Promise<string|null>} null when the browser closed in time, else the notice: the process killed, or why
 *   nothing was killed
 */
async function close(browser, ms = CLOSE_MS) {
  let timer;
  const closed = Promise.resolve().then(() => browser.close()).then(() => true, () => true);
  const done = await Promise.race([closed, new Promise((r) => { timer = setTimeout(r, ms, false); })]);
  clearTimeout(timer);
  if (done) return null;
  const pid = PIDS.get(browser);
  const secs = `${ms / 1000} s`;
  const notice = !pid ? `the browser did not close in ${secs} and was left running: anysnap did not start it or does not know its process`
    : killTree(pid) ? `the browser did not close in ${secs}; its process ${pid} and child processes were killed`
      : `the browser did not close in ${secs} and its process ${pid} could not be killed`;
  process.stderr.write(`anysnap: ${notice}\n`);
  return notice;
}

/**
 * Watches the requests of `page` from now on for the causes of a frozen page that differs from the live one and gives them
 * as warnings: `origin-mismatch` when the page asked for resources at another loopback host on the port of a local `url`
 * (see `localTwin`; AnySnap fetches them from the host of `url`), and `no-hydration` when a request under `/_next/` failed,
 * other than by being aborted, or got a 4xx or 5xx answer, so the Next.js app did not run its JavaScript (on `next dev`,
 * the host is missing from `allowedDevOrigins`).
 * @param {import('playwright').Page} page
 * @param {string} url the page address
 * @returns {{list: () => Promise<{code: string, message: string}[]>}} `list` gives the warnings for the requests seen so far
 */
function watchWarnings(page, url) {
  const twins = new Set();
  const next = [];
  const isNext = (u) => /^https?:\/\/[^/]+\/_next\//i.test(u);
  page.on('request', (r) => { if (localTwin(url, r.url())) twins.add(new URL(r.url()).host); });
  page.on('response', (r) => { if (isNext(r.url()) && r.status() >= 400) next.push(`${r.url()} (${r.status()})`); });
  page.on('requestfailed', (r) => {
    const why = (r.failure() || {}).errorText || 'failed';
    if (isNext(r.url()) && !/ERR_ABORTED/.test(why)) next.push(`${r.url()} (${why})`);
  });
  return {
    list: async () => {
      const out = [];
      const host = new URL(url).host;
      if (twins.size && await privateHost(new URL(url).hostname)) {
        out.push({ code: 'origin-mismatch', message: `the page was opened at ${host} but asked for resources at ${[...twins].join(', ')}, which AnySnap fetched from ${host}; open the page at the host the app links to (its APP_URL) or set the app URL to ${host}` });
      }
      if (next.length) {
        out.push({ code: 'no-hydration', message: `${next.length} request(s) under /_next/ failed, so the page was frozen without its JavaScript (first: ${next[0]}); on next dev, add ${new URL(url).hostname} to allowedDevOrigins in next.config` });
      }
      return out;
    },
  };
}

/**
 * Freezes a web page into one self-contained HTML file, with personal data replaced by deterministic fakes.
 * @param {string} url the page to freeze (http, https or file)
 * @param {object} [options]
 * @param {string} [options.out] file to write; without it only `html` is returned
 * @param {number} [options.width=1100] viewport width in CSS pixels
 * @param {'pii'|'keep'|'all'} [options.data='pii'] pii: replace personal data; keep: replace nothing; all: also replace numbers, dates, table cells and input values
 * @param {string} [options.seed] same seed, same fakes; random per run when omitted
 * @param {string|string[]} [options.before] URLs visited first in the same session (a test-login route)
 * @param {string} [options.state] Playwright storageState file to load
 * @param {Array<{click: string}|{wait: string}|{fill: {selector: string, value: string}}|{select: {selector: string, value: string}}>} [options.steps]
 *   steps run in order after the page loads, before freezing: `{click}` clicks a CSS selector or visible text, `{wait}` waits
 *   for a CSS selector, `{fill}` types into a field and `{select}` chooses an option of a `<select>`, each waiting up to
 *   `timeout` for a visible match; a trailing `>> nth=<n>` on the selector picks the n-th visible match (see `runStep`)
 * @param {string|string[]} [options.click] steps `{click}` run after `steps`, in order
 * @param {string|string[]} [options.clip] CSS selectors of animated canvases recorded as looping clips (see `recordClips`)
 * @param {number} [options.clipSeconds=3] length of each clip in seconds, from 1 to 30
 * @param {string|string[]} [options.wait] steps `{wait}` run after `steps` and `click`, in order
 * @param {{selector?: string, to: number|string}} [options.scroll] scroll applied after the steps, before the
 *   freeze: the container `selector` is scrolled `to` px from the top, or until the element matching the CSS selector `to`
 *   is at its top; without `selector`, the window for a number and the nearest scrolling ancestor of the target for a
 *   selector. A selector that matches nothing fails the page with `scroll_not_found`
 * @param {number} [options.maxAssetKb=2048] assets above this size keep their absolute URL
 * @param {string} [options.cssDir] folder for the stylesheets of the document head: each one is written as its own file named by the first 12 hex digits of the SHA-256 of its content
 *   (pages that load the same stylesheet share its file, and snapshots running at once never leave it half written) and the page links each in its place, in the original order and with its
 *   media list, by a path relative to `out`; needs `out`
 * @param {string} [options.assetDir] folder for the fonts and raster images (png, jpeg, gif, webp, avif, ico; never SVG, which stays a data URI) the page and its stylesheets load by URL: each one fetched is written once as
 *   `<first 16 hex digits of the SHA-256 of its bytes>.<extension>` and linked by a path relative to the file that uses it (the page, or the stylesheet in
 *   `cssDir`) instead of a data URI; without it they are data URIs. Needs `out`
 * @param {string} [options.cdp] DevTools endpoint of a running Chrome or Edge to use instead of starting one (default
 *   the ANYSNAP_CDP environment variable): the page opens in a new tab of that browser's session, so it is signed in
 *   wherever that browser is, unless `state` is given; the tab closes and the browser stays open after the snapshot
 * @param {Object} [options.browser] a Playwright browser to work in instead of starting one (see `launch`): the snapshot
 *   closes only the contexts it opened, so one browser can serve many snapshots
 * @param {Map<string, Promise<string>>} [options.images] a Map given to every snapshot of a set, also those running at once, so
 *   an image their pages share is scaled down once (see `shrinkImages`); it holds the scaled images for as long as it lives
 * @param {number} [options.timeout=60000] longest wait for the load event, and for each step, in milliseconds; past it the page fails. After
 *   the load event the network gets up to 5 s to go quiet (250 ms with no request in flight), and up to 20 s when new content is
 *   still on its way (see `trackNetwork`); a page still fetching then is frozen as it is
 * @param {boolean} [options.testForceResidual] test-only: skips the replacement so the safety net must fail
 * @returns {Promise<{file?: string, css?: string[], warning?: string, html: string, url: string, title: string, width: number, height: number, bytes: number, replaced: Record<string, number>, requests: string[], warnings: {code: string, message: string}[], scrolled: number, popovers: number}>}
 *   `warnings` lists the `origin-mismatch` and `no-hydration` warnings of the page (see `watchWarnings`) and `still-loading`, when content was still in flight as the wait ended; `css` lists the stylesheet files of the page when `cssDir` moved any CSS; `warning` is the notice of `close` when the browser
 *   this snapshot started did not close in time; `requests` lists the http(s) URLs of the origin of `url` the page
 *   requested from the navigation to `url` until the capture (`before` pages left out), with their query, each once, in
 *   the order first requested; `scrolled` counts the elements marked `data-anysnap-scroll` and `popovers` those marked
 *   `data-anysnap-popover` (see `inPageMark`)
 */
async function snapshot(url, options = {}) {
  const o = normalize(url, options);
  const browser = options.browser || await launch(playwright().chromium, o.cdp);
  const made = [];
  let html, title, height, sheets = [], files = new Map(), replaced = zero(), warning = null, requests = [], warnings = [], scrolled = 0, popovers = 0;
  const origin = new URL(url).origin;
  try {
    const shared = o.cdp && !o.state && !options.browser ? browser.contexts()[0] : null;
    const context = shared || await browser.newContext({ viewport: { width: o.width, height: 900 }, storageState: o.state });
    if (!shared) made.push(context);
    const page = await context.newPage();
    await chunkMedia(page);
    const network = trackNetwork(page, o.maxAssetKb * 1024);
    const received = trackLoaded(page, o.maxAssetKb * 1024);
    const pending = new Set();
    const quiet = async (wait) => { for (const u of await network.quiet(wait)) pending.add(u); };
    if (shared) await page.setViewportSize({ width: o.width, height: 900 });
    const go = async (u) => {
      network.reset();
      pending.clear();
      try {
        await page.goto(u, { waitUntil: 'load', timeout: o.timeout });
      } catch (e) {
        throw fail('page_failed', `could not open ${u}: ${e.message.split('\n')[0]}`, EXIT.PAGE_FAILED);
      }
      await quiet();
    };
    for (const b of o.before) await go(b);
    const seen = new Set();
    page.on('request', (r) => { if (/^https?:/i.test(r.url()) && new URL(r.url()).origin === origin) seen.add(r.url()); });
    const watched = watchWarnings(page, url);
    await go(url);
    for (const s of o.steps) await runStep(page, s, o.timeout);
    if (o.scroll) {
      const missing = await page.evaluate(inPageScroll, o.scroll);
      if (missing) throw fail('scroll_not_found', `nothing to scroll for "${missing}"`, EXIT.PAGE_FAILED);
    }
    await painted(page);
    const captured = await captureLive(page, o.width, o.clip, o.clipSeconds, (since) => quiet({ cap: QUIET_MS, since }));
    ({ height, scrolled, popovers } = captured);
    requests = [...seen];
    warnings = await watched.list();
    if (pending.size) warnings.push({ code: 'still-loading', message: `${pending.size} request(s) had no full answer in time, so part of the page may be frozen while loading (first: ${[...pending][0]})` });
    captured.loaded = await received.settled(QUIET_MS);
    await page.close();
    ({ html, title, sheets, files, replaced } = await freezeCaptured(browser, context, url, o, captured, made));
  } finally {
    for (const c of made) await c.close().catch(() => null);
    if (!options.browser) warning = await close(browser);
  }
  const result = Object.assign(finish(o, url, { html, title, sheets, files, replaced }, height), { requests, warnings, scrolled, popovers });
  if (warning) result.warning = warning;
  return result;
}

/**
 * Freezes a page that is already open (a test's page, with its session, open modal and typed data) into one
 * self-contained HTML file, with personal data replaced like `snapshot`. The capture grows the viewport to the content
 * and pins fixed elements; afterwards the page gets back its viewport, scroll position, the `style` of the pinned and
 * settled elements, its endless animations playing, and loses the `data-anysnap-*` marks and modal backdrops, so the test
 * goes on as before; animations the capture finished stay finished. Form values stay mirrored in their
 * attributes. Needs a page of a browser from `launch()` or `connect()`: a persistent context has no browser for the
 * scriptless page and throws a usage error.
 * @param {import('playwright').Page} page the open page
 * @param {object} [options] `data`, `seed`, `out`, `cssDir`, `assetDir`, `maxAssetKb`, `clip` and `clipSeconds` as in `snapshot`
 * @param {number} [options.width] capture width in CSS pixels; the page's viewport width by default
 * @returns {Promise<{file?: string, css?: string[], html: string, url: string, title: string, width: number, height: number, bytes: number, replaced: Record<string, number>, scrolled: number, popovers: number}>}
 *   `scrolled` and `popovers` as in `snapshot`
 */
async function freeze(page, options = {}) {
  const view = page.viewportSize();
  const url = page.url();
  const o = normalize(url, { width: view ? view.width : undefined, ...options });
  const context = page.context();
  const browser = context.browser();
  if (!browser) throw fail('usage', 'freeze needs a page of a browser from launch() or connect(), not of a persistent context', EXIT.USAGE);
  const scroll = await page.evaluate(() => [window.scrollX, window.scrollY]);
  let captured;
  try {
    captured = await captureLive(page, o.width, o.clip, o.clipSeconds);
  } finally {
    await page.evaluate(inPageRestore).catch(() => null);
    if (view) await page.setViewportSize(view).catch(() => null);
    await page.evaluate(([x, y]) => window.scrollTo(x, y), scroll).catch(() => null);
  }
  const made = [];
  try {
    return Object.assign(finish(o, url, await freezeCaptured(browser, context, url, o, captured, made), captured.height), { scrolled: captured.scrolled, popovers: captured.popovers });
  } finally {
    for (const c of made) await c.close().catch(() => null);
  }
}

module.exports = { launch, close, snapshot, freeze, EXIT, MODES };
