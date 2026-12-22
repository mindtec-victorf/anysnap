'use strict';
const os = require('os');
const crypto = require('crypto');

/** Most images one browser shrinks at once, whatever the number of pages being frozen: each holds its decoded pixels in memory. */
const AT_ONCE = Math.min(6, os.availableParallelism());

/** The shrinking under way in each browser: how many images run, the ones that wait for their turn, and the page they share. */
const POOLS = new WeakMap();

/**
 * Runs in a page: decodes the image `u`, scales it so its longest side is at most `side` px and encodes it as WebP at quality 0.85.
 * @param {{u: string, side: number}} job
 * @returns {Promise<string>} a data URI; `u` itself when the result is not smaller or the image fails to decode
 */
async function inPageShrink({ u, side }) {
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
}

/**
 * Shrinks one image (see `inPageShrink`) when one of the AT_ONCE turns of `browser` is free. All the turns share one page, opened for the
 * first image and closed when no image is left.
 * @param {Object} browser
 * @param {string} u data URI
 * @param {number} side longest side in px
 * @returns {Promise<string>} the smaller data URI, or `u` when there is none or the page fails
 */
async function shrink(browser, u, side) {
  if (!POOLS.has(browser)) POOLS.set(browser, { running: 0, waiting: [], page: null });
  const pool = POOLS.get(browser);
  if (pool.running < AT_ONCE) pool.running++;
  else await new Promise((ok) => { pool.waiting.push(ok); });
  try {
    pool.page = pool.page || browser.newPage();
    return await (await pool.page).evaluate(inPageShrink, { u, side });
  } catch (_) {
    return u;
  } finally {
    const next = pool.waiting.shift();
    if (next) next();
    else if (!--pool.running) {
      const page = pool.page;
      pool.page = null;
      await page.then((p) => p.close()).catch(() => null);
    }
  }
}

/**
 * Shrink in place, in `list`, each PNG, JPEG or WebP data URI that is longer than 400 000 characters, or longer than 20 000 and
 * shown (per `boxes`) with a longest side of at most 400 CSS px: scaled so its longest side is at most `max` px and at most twice the
 * side it was shown at, and re-encoded as WebP, kept only when the result is smaller; AT_ONCE images at a time for the whole browser (see
 * `shrink`), each distinct image and size once for all the calls that share `done`, also when they run at once. Any other entry, and an
 * image that fails to decode, stays as it is.
 * @param {Object} browser the Playwright browser of the snapshot
 * @param {(string|null)[]} list data URIs or URLs, changed in place
 * @param {number[]} boxes longest side each entry was shown at, in CSS px (0 when unknown)
 * @param {number} max longest side in px
 * @param {Map<string, Promise<string>>} done images already shrunk or being shrunk, by size and SHA-256 of the data URI; grows here
 * @returns {Promise<void>}
 */
async function shrinkImages(browser, list, boxes, max, done) {
  const small = (i) => boxes[i] > 0 && boxes[i] <= 400;
  await Promise.all(list.map(async (u, i) => {
    if (typeof u !== 'string' || !(u.length > 400000 || (u.length > 20000 && small(i))) || !/^data:image\/(png|jpeg|webp)[;,]/.test(u)) return;
    const side = boxes[i] > 0 ? Math.min(max, boxes[i] * 2) : max;
    const key = `${side}:${crypto.createHash('sha256').update(u).digest('hex')}`;
    if (!done.has(key)) done.set(key, shrink(browser, u, side));
    list[i] = await done.get(key);
  }));
}

module.exports = { shrinkImages, AT_ONCE };
