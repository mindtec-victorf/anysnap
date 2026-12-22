'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./fixtures/site');
const { snapshot, freeze, launch, close } = require('../lib/snapshot');

let havePw = true;
try { require('../lib/runtime').playwright(); } catch (_) { havePw = false; }
const opts = { skip: !havePw && 'Playwright not installed', timeout: 60000 };
const SIZE = { width: 1100, height: 900 };

let site, browser;
test.before(async () => {
  site = await start();
  if (havePw) browser = await launch(require('../lib/runtime').playwright().chromium);
});
test.after(async () => {
  if (browser) await close(browser);
  await site.close();
});

/** Runs in a page: the opacity, the top and the height of each element with an id, and the height of the document. */
const looks = () => ({
  doc: document.documentElement.scrollHeight,
  at: Object.fromEntries(Array.from(document.querySelectorAll('[id]'), (e) => { const b = e.getBoundingClientRect(); return [e.id, [Number(getComputedStyle(e).opacity), Math.round(b.top), Math.round(b.height)]]; })),
});

test('the copy looks as the page does at its top, and keeps what a taller window reveals or loads', opts, async () => {
  const live = await browser.newPage({ viewport: SIZE });
  await live.goto(`${site.url}/scrolly`);
  await live.waitForTimeout(300);
  const was = await live.evaluate(looks);
  assert.deepEqual([was.at.native[0], was.at.js[0], was.at.veil[0]], [1, 1, 0]);
  const r = await snapshot(`${site.url}/scrolly`, { browser, data: 'keep' });
  const copy = await browser.newPage({ viewport: SIZE });
  await copy.setContent(r.html);
  const now = await copy.evaluate(looks);
  for (const id of ['hero', 'native', 'js', 'veil', 'low', 'half']) assert.deepEqual(now.at[id], was.at[id], id);
  for (let i = 0; i < 5; i++) assert.deepEqual(now.at[`card${i}`], [1, ...was.at[`card${i}`].slice(1)], `card ${i} is shown, in its place`);
  assert.match(r.html, /id="list">Loaded</);
  assert.match(r.html, /height: 100vh/);
  assert.equal(r.height, was.doc);
  assert.deepEqual(r.warnings, []);
});

test('freeze(page) gives a page with scroll effects back as it was', opts, async () => {
  const page = await browser.newPage({ viewport: SIZE });
  await page.goto(`${site.url}/scrolly`);
  await page.waitForTimeout(300);
  const state = () => ({ rules: Array.from(document.styleSheets[0].cssRules, (r) => r.cssText), styles: ['native', 'js', 'veil', 'low'].map((i) => { const e = document.getElementById(i); return [e.style.length ? e.style.opacity : '', getComputedStyle(e).opacity]; }), marks: '__anysnapLive' in window });
  const was = await page.evaluate(state);
  await freeze(page, { data: 'keep' });
  await page.waitForTimeout(300);
  assert.deepEqual(await page.evaluate(state), was);
});

test('content requested by a busy page and answered after 7 s is in the copy', opts, async () => {
  const r = await snapshot(`${site.url}/late`, { browser });
  assert.match(r.html, /id="out">Loaded</);
  assert.deepEqual(r.warnings, []);
});

test('content that never arrives is not waited for for ever, and the report says so', opts, async () => {
  const t = Date.now();
  const r = await snapshot(`${site.url}/stuck`, { browser });
  assert.match(r.html, /Skeleton/);
  assert.deepEqual(r.warnings.map((w) => w.code), ['still-loading']);
  assert.match(r.warnings[0].message, /\/slow\)$/);
  assert.ok(Date.now() - t < 30000, `took ${Date.now() - t} ms`);
});

test('a video that never ends and an image above the limit do not hold the freeze', opts, async () => {
  const t = Date.now();
  const r = await snapshot(`${site.url}/heavy`, { browser });
  assert.ok(Date.now() - t < 4500, `took ${Date.now() - t} ms`);
  assert.match(r.html, /id="huge" src="http:/);
  assert.deepEqual(r.warnings, []);
  assert.ok(site.server.sent['/img/huge.png'] < 1024 * 1024, `${site.server.sent['/img/huge.png']} bytes sent`);
});

test('videos do not take every connection to the server from the images after them', opts, async () => {
  const t = Date.now();
  const r = await snapshot(`${site.url}/theater`, { browser });
  assert.ok(Date.now() - t < 4500, `took ${Date.now() - t} ms`);
  assert.match(r.html, /id="last" src="data:image\/svg/);
  assert.equal((r.html.match(/<video/g) || []).length, 8);
});
