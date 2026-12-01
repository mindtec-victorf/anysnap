'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EXIT, fail } = require('./errors');
const { playwright } = require('./runtime');
const { inPageMeasure, inPagePrepare, inPageFreeze, inPageFinish } = require('./freeze');
const { inlineCss } = require('./css');
const { createFetcher } = require('./assets');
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
  if (o.state && !fs.existsSync(o.state)) throw bad(`state file not found: ${o.state}`);
  return {
    width, data, maxAssetKb, state: o.state, out: o.out,
    seed: o.seed != null ? String(o.seed) : crypto.randomBytes(16).toString('hex'),
    before: [].concat(o.before || []), click: [].concat(o.click || []), wait: o.wait,
    timeout: Number(o.timeout ?? 60000), testForceResidual: Boolean(o.testForceResidual),
  };
}

/**
 * Clicks an element given as a CSS selector or as its visible text, then lets the page settle.
 * @param {import('playwright').Page} page
 * @param {string} what
 * @returns {Promise<void>}
 */
async function click(page, what) {
  const visible = async (loc) => {
    try {
      const n = Math.min(await loc.count(), 20);
      for (let i = 0; i < n; i++) if (await loc.nth(i).isVisible()) return loc.nth(i);
    } catch (_) { return null; }
    return null;
  };
  const target = (await visible(page.locator(what))) || (await visible(page.getByText(what, { exact: true }))) || (await visible(page.getByText(what)));
  if (!target) throw fail('click_not_found', `nothing visible to click for "${what}"`, EXIT.PAGE_FAILED);
  await target.click({ timeout: 10000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => null);
  await page.waitForTimeout(300);
}

/**
 * Grows the viewport until inner scroll areas show all their content: at most three rounds, capped at 12000 px.
 * @param {import('playwright').Page} page
 * @param {number} width
 * @returns {Promise<number>} the final viewport height
 */
async function fit(page, width) {
  let height = 900;
  for (let i = 0; i < 3; i++) {
    const m = await page.evaluate(inPageMeasure);
    const need = Math.min(MAX_HEIGHT, Math.max(m.doc, height + m.extra));
    if (need <= height) break;
    height = need;
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(250);
  }
  return height;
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
 * @param {string|string[]} [options.click] CSS selectors or visible texts clicked in order before freezing
 * @param {string} [options.wait] CSS selector to wait for
 * @param {number} [options.maxAssetKb=2048] assets above this size keep their absolute URL
 * @param {number} [options.timeout=60000] navigation timeout in milliseconds
 * @param {boolean} [options.testForceResidual] test-only: skips the replacement so the safety net must fail
 * @returns {Promise<{file?: string, html: string, url: string, title: string, width: number, height: number, bytes: number, replaced: Record<string, number>}>}
 */
async function snapshot(url, options = {}) {
  const o = normalize(url, options);
  const { chromium } = playwright();
  let browser;
  try {
    browser = await chromium.launch();
  } catch (e) {
    throw fail('missing_browser', `Chromium did not start: ${e.message.split('\n')[0]}. Install it: npx playwright install chromium`, EXIT.MISSING_BROWSER);
  }
  let html, title, height, replaced = zero();
  try {
    const context = await browser.newContext({ viewport: { width: o.width, height: 900 }, storageState: o.state });
    const page = await context.newPage();
    const go = async (u) => {
      try {
        await page.goto(u, { waitUntil: 'networkidle', timeout: o.timeout });
      } catch (e) {
        throw fail('page_failed', `could not open ${u}: ${e.message.split('\n')[0]}`, EXIT.PAGE_FAILED);
      }
    };
    for (const b of o.before) await go(b);
    await go(url);
    for (const c of o.click) await click(page, c);
    if (o.wait) {
      await page.waitForSelector(o.wait, { timeout: 30000 }).catch(() => {
        throw fail('wait_timeout', `selector did not appear: ${o.wait}`, EXIT.PAGE_FAILED);
      });
    }
    await page.waitForTimeout(300);
    height = await fit(page, o.width);
    const live = await page.evaluate(inPagePrepare);
    title = live.title;
    await page.close();
    const quiet = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
    const load = (markup) => quiet.evaluate((m) => { window.__anysnapDoc = Document.parseHTMLUnsafe(m); return window.__anysnapDoc.title; }, markup);
    await load(live.markup);
    let planned = null;
    if (o.data !== 'keep') {
      const targets = await quiet.evaluate(inPageCollect, collectArgs());
      planned = plan(targets, { mode: o.data, seed: o.seed });
      if (!o.testForceResidual) await quiet.evaluate(inPageApply, planned.edits);
      replaced = planned.counts;
    }
    const needs = await quiet.evaluate(inPageFreeze, { base: live.base });
    const session = {
      userAgent: live.userAgent,
      cookies: async (u) => (await context.cookies(u)).map((c) => `${c.name}=${c.value}`).join('; '),
    };
    const fetcher = await createFetcher(session, { target: url, maxBytes: o.maxAssetKb * 1024 });
    const [styles, attrs, media] = await Promise.all([
      Promise.all(needs.styles.map(async (st) => {
        if (st.text != null) return inlineCss(st.text, live.base, fetcher);
        const css = await fetcher.text(st.href);
        return css == null ? null : inlineCss(css, st.href, fetcher);
      })),
      Promise.all(needs.attrs.map((a) => inlineCss(a, live.base, fetcher))),
      Promise.all(needs.media.map((u) => fetcher.asset(u))),
    ]);
    html = await quiet.evaluate(inPageFinish, { styles, attrs, media });
    if (planned) {
      title = await load(html);
      const left = residual(await quiet.evaluate(inPageCollect, collectArgs()), html, planned);
      if (Object.keys(left).length) {
        throw fail('residual_pii', `personal data left after replacement (${Object.entries(left).map(([k, v]) => `${k}: ${v}`).join(', ')}); nothing was written`, EXIT.RESIDUAL_PII, { residual: left });
      }
    }
  } finally {
    await browser.close().catch(() => null);
  }
  const bytes = Buffer.byteLength(html, 'utf8');
  const result = { html, url, title, width: o.width, height, bytes, replaced };
  if (o.out) {
    try {
      fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
      fs.writeFileSync(o.out, html, 'utf8');
    } catch (e) {
      throw fail('write_failed', `could not write ${o.out}: ${e.message}`, EXIT.ERROR);
    }
    result.file = path.resolve(o.out);
  }
  return result;
}

module.exports = { snapshot, EXIT, MODES };
