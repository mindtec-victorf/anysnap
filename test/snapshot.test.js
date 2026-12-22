'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { start, PII } = require('./fixtures/site');
const { snapshot, freeze, launch, close } = require('../lib/snapshot');
const { validCpf, validCnpj } = require('../lib/detect');

const CLI = path.join(__dirname, '../bin/anysnap.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anysnap-test-'));
let havePw = true;
try { require('../lib/runtime').playwright(); } catch (_) { havePw = false; }
const opts = { skip: !havePw && 'Playwright not installed', timeout: 120000 };

let site;
const results = {};
test.before(async () => { site = await start(); });
test.after(async () => { await site.close(); fs.rmSync(dir, { recursive: true, force: true }); });

/**
 * Runs the CLI and collects its exit code and output.
 * @param {string[]} args
 * @param {object} [env]
 * @returns {Promise<{code: number, stdout: string, stderr: string}>}
 */
function cli(args, env = {}) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, ...args], { env: { ...process.env, ...env } });
    let stdout = '', stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    p.on('close', (code) => resolve({ code, stdout, stderr }));
  });
}

/**
 * Freezes the fixture app once per key and caches the result.
 * @param {string} key
 * @param {object} options
 * @returns {Promise<object>}
 */
async function app(key, options) {
  if (!results[key]) results[key] = await snapshot(`${site.url}/app`, { click: ['Open details'], ...options });
  return results[key];
}

const textOf = (html, id) => (html.match(new RegExp(`id="${id}"[^>]*>([^<]*)`)) || [])[1];

test('freezes the page: no scripts, handlers, preloads, comments or base', opts, async () => {
  const { html } = await app('pii', { seed: 'one' });
  assert.ok(!/<script|<noscript|onclick=|rel="preload"|<base|<!--/i.test(html));
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<meta charset="utf-8">/);
});

test('inlines stylesheets with @import, fonts as woff2 only, and images', opts, async () => {
  const { html } = await app('pii', { seed: 'one' });
  assert.ok(!/<link[^>]+stylesheet/.test(html));
  assert.match(html, /\.hero\{background:url\("data:image\/png;base64,/);
  assert.match(html, /url\("data:font\/woff2;base64,/);
  assert.ok(!/demo\.ttf|truetype|@import/.test(html));
  assert.match(html, /id="logo" src="data:image\/svg\+xml;base64,/);
});

test('keeps JS-rendered content, the modal opened by --click and form state', opts, async () => {
  const { html } = await app('pii', { seed: 'one' });
  assert.match(html, /<nav id="menu"><a href="http:\/\/127\.0\.0\.1:\d+\/home"><svg class="icon"/);
  assert.match(html, /class="modal open"/);
  assert.match(html, /Details panel/);
  assert.match(html, /id="agree" type="checkbox" checked/);
  assert.match(html, /<option selected="">Two<\/option>/);
  assert.ok(!html.includes('hunter2'));
});

test('a fixed element stays in the first screen', opts, async () => {
  const { html } = await app('pii', { seed: 'one' });
  const style = html.match(/<div id="chat" style="([^"]+)"/)[1];
  assert.match(style, /position: absolute !important/);
  assert.match(style, /inset: 864px auto auto \d+px !important/);
});

test('measures the full height of an inner scroll area', opts, async () => {
  const r = await app('pii', { seed: 'one' });
  assert.ok(r.height > 60 * 40, `height ${r.height}`);
  assert.ok(r.height <= 12000);
});

test('turns a canvas into an image and keeps the shadow DOM', opts, async (t) => {
  const { html } = await app('pii', { seed: 'one' });
  assert.ok(!html.includes('<canvas'));
  assert.match(html, /<img id="chart" src="data:image\/png;base64,[^"]+"[^>]*style="width:200px;height:100px"/);
  const gl = Buffer.from(html.match(/<img id="gl" src="data:image\/png;base64,([^"]+)"/)[1], 'base64');
  const at = (b, i) => b.readUInt32BE(i);
  const idat = [];
  for (let i = 8; i < gl.length; i += 12 + at(gl, i)) if (gl.toString('latin1', i + 4, i + 8) === 'IDAT') idat.push(gl.subarray(i + 8, i + 8 + at(gl, i)));
  const [r, g, , a] = require('zlib').inflateSync(Buffer.concat(idat)).subarray(1, 5);
  if (html.includes('id="nogl"')) t.diagnostic('this browser has no WebGL, so the WebGL pixels are not checked');
  else assert.ok(g > 100 && r < 50 && a > 100 && a < 160, `a WebGL canvas keeps its pixels and their transparency over a white page: ${[r, g, a]}`);
  assert.match(html, /<x-card id="card"><template shadowrootmode="open"><style>p \{ color: rgb\(1, 2, 3\); \}<\/style><p class="inner">Shadow hello /);
});

test('a canvas named with clip becomes a looping video, the others images', opts, async () => {
  assert.match((await app('pii', { seed: 'one' })).html, /<img id="anim"[^>]*src="data:image\/png;base64,/);
  const { html } = await app('clip', { seed: 'one', clip: ['#anim'], clipSeconds: 1 });
  const clip = html.match(/<video[^>]*id="anim"[^>]*>/);
  assert.ok(clip, 'the canvas named with clip is a video');
  for (const a of ['autoplay', 'loop', 'muted', 'playsinline']) assert.match(clip[0], new RegExp(`\\s${a}[\\s=>]`));
  assert.match(clip[0], /src="data:video\/webm;base64,[^"]{200,}"/);
  assert.match(clip[0], /poster="data:image\/png;base64,/);
  assert.match(clip[0], /class="spin"/);
  assert.match(clip[0], /width:32px;height:32px/);
  assert.match(html, /<img id="chart" src="data:image\/png;base64,/);
  await assert.rejects(snapshot(`${site.url}/app`, { clip: ['#nothing'] }), /no canvas to record for "#nothing"/);
  for (const clipSeconds of [0, 31, 'x']) await assert.rejects(snapshot(`${site.url}/app`, { clip: ['#anim'], clipSeconds }), /clipSeconds must be a number between 1 and 30/);
});

test('replaces every personal value, with the same fake for the same value', opts, async () => {
  const r = await app('pii', { seed: 'one' });
  const all = [PII.email, PII.cpf, PII.cpfBare, PII.cnpj, PII.phone, PII.card, PII.user, PII.inputCpf, ...PII.names];
  for (const v of all) assert.ok(!r.html.includes(v), `left: ${v}`);
  assert.equal(r.html.includes(PII.inputName), true);
  assert.ok(r.html.includes('placeholder="voce@empresa.com"'), 'a placeholder is a hint, not data');
  const fakeEmail = textOf(r.html, 'contact').match(/\S+@example\.com/)[0];
  assert.ok(r.html.includes(`Shadow hello ${fakeEmail}`));
  assert.ok(r.html.includes(`Call ${fakeEmail}`));
  const fakePhone = textOf(r.html, 'contact').match(/\(\d\d\) 9\d{4}-\d{4}/)[0];
  assert.ok(r.html.includes(`Owner phone ${fakePhone}`));
  const firstName = r.html.match(/<tbody><tr><td>([^<]+)</)[1];
  assert.equal(textOf(r.html, 'mention'), `Last edited by ${firstName}.`);
  assert.ok(!r.title.includes(PII.user));
  assert.deepEqual(Object.keys(r.replaced), ['email', 'cpf', 'cnpj', 'phone', 'card', 'iban', 'ssn', 'dni', 'nino', 'rut', 'curp', 'cf', 'cuit', 'nit', 'aadhaar', 'postal', 'name', 'data']);
  assert.ok(r.replaced.email >= 3 && r.replaced.cpf >= 3 && r.replaced.name >= 4 && r.replaced.data === 0);
});

test('CPF and CNPJ fakes have valid check digits and the same mask', opts, async () => {
  const { html } = await app('pii', { seed: 'one' });
  const contact = textOf(html, 'contact');
  const cpf = contact.match(/CPF (\d{3}\.\d{3}\.\d{3}-\d{2})/)[1];
  const cnpj = contact.match(/CNPJ (\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})/)[1];
  assert.ok(validCpf(cpf) && validCnpj(cnpj));
  const bare = textOf(html, 'bare').match(/\d{11}/)[0];
  assert.ok(validCpf(bare));
});

test('the same seed gives the same fakes across runs', opts, async () => {
  const a = await app('pii', { seed: 'one' });
  const b = await app('pii-again', { seed: 'one' });
  const c = await app('pii-other', { seed: 'two' });
  assert.equal(textOf(a.html, 'contact'), textOf(b.html, 'contact'));
  assert.notEqual(textOf(a.html, 'contact'), textOf(c.html, 'contact'));
});

test('keep mode replaces nothing', opts, async () => {
  const r = await app('keep', { data: 'keep' });
  for (const v of [PII.email, PII.cpf, PII.card, PII.names[0], PII.user]) assert.ok(r.html.includes(v), v);
  assert.equal(Object.values(r.replaced).reduce((a, b) => a + b, 0), 0);
});

test('all mode replaces table numbers, dates and inputs keeping their shape', opts, async () => {
  const r = await snapshot(`${site.url}/data`, { data: 'all', seed: 's' });
  const cells = [...r.html.match(/<tbody>(.*)<\/tbody>/s)[1].matchAll(/<td>([^<]*)<\/td>/g)].map((m) => m[1]);
  const before = ['10234', '03/11/2024', 'R$ 1.234,56', 'Shipped', '10235', '2024-02-29', 'R$ 87,10', 'Pending'];
  const shape = (s) => s.replace(/\d/g, '9').replace(/\p{Ll}/gu, 'a').replace(/\p{Lu}/gu, 'A');
  cells.forEach((c, i) => { assert.notEqual(c, before[i]); assert.equal(shape(c), shape(before[i])); });
  assert.match(cells[1], /^(0[1-9]|1\d|2[0-8])\/(0[1-9]|1[0-2])\/\d{4}$/);
  assert.match(textOf(r.html, 'free'), /^Paid \d{4} on \d\d\/\d\d\/\d{4} at \d\d:\d\d, contact [a-z]+\.[a-z]+@example\.com\.$/);
  assert.ok(!textOf(r.html, 'free').includes('4321'));
  assert.ok(r.html.includes('<h1>Orders 2024</h1>') && r.html.includes('<label>Total 2024</label>') && r.html.includes('Pay 99'));
  assert.ok(!r.html.includes('value="12345"'));
  assert.ok(r.replaced.data >= 9 && r.replaced.email === 1);
});

test('a cookie-protected page is reached through --before', opts, async () => {
  const out = path.join(dir, 'secure.html');
  const denied = await snapshot(`${site.url}/secure`, {});
  assert.match(denied.html, /Unauthorized/);
  const res = await cli([`${site.url}/secure`, '--out', out, '--before', `${site.url}/test-login`, '--json']);
  assert.equal(res.code, 0, res.stdout + res.stderr);
  const report = JSON.parse(res.stdout);
  assert.deepEqual(Object.keys(report), ['file', 'url', 'title', 'width', 'height', 'bytes', 'replaced', 'requests', 'warnings', 'scrolled', 'popovers']);
  assert.deepEqual(report.warnings, []);
  assert.deepEqual(report.requests, [`${site.url}/secure`]);
  assert.equal(report.title, 'Secure');
  assert.equal(res.stderr, '');
  assert.match(fs.readFileSync(out, 'utf8'), /Signed-in area/);
});

test('the safety net refuses to write when personal data remains (test-only switch)', opts, async () => {
  const out = path.join(dir, 'residual.html');
  const res = await cli([`${site.url}/app`, '--out', out, '--json'], { ANYSNAP_TEST_FORCE_RESIDUAL: '1' });
  assert.equal(res.code, 5);
  const report = JSON.parse(res.stdout);
  assert.equal(report.error, 'residual_pii');
  assert.ok(report.residual.cpf >= 1 && report.residual.email >= 1);
  assert.ok(!res.stdout.includes(PII.cpf) && !res.stdout.includes(PII.email));
  assert.equal(fs.existsSync(out), false);
});

test('the signed-in user beside a logout link: name, code and avatar initials', opts, async () => {
  const r = await snapshot(`${site.url}/navbar`, { seed: 's' });
  const name = textOf(r.html, 'uname');
  assert.notEqual(name, 'Ana Beatriz Moreira');
  assert.ok(!r.html.includes('Ana Beatriz Moreira'));
  const words = name.split(' ');
  const initials = (words[0][0] + words[words.length - 1][0]).toUpperCase();
  assert.equal(textOf(r.html, 'av'), initials);
  assert.match(r.html, new RegExp(`aria-label="${initials}"`));
  assert.match(textOf(r.html, 'umat'), /^\d{4}$/);
  assert.notEqual(textOf(r.html, 'umat'), '0001');
  assert.ok(r.html.includes('>Reports<') && r.html.includes('>Portal<') && r.html.includes('>Sair<') && r.html.includes('Plain text MA stays.'));
  assert.ok(r.replaced.name >= 1);
});

test('the signed-in user in a user block that is a sibling of the logout tools', opts, async () => {
  const r = await snapshot(`${site.url}/navbar-split`, { seed: 's' });
  assert.ok(!r.html.includes('Ana Beatriz Moreira'));
  assert.match(textOf(r.html, 'umat'), /^\d{4}$/);
  assert.notEqual(textOf(r.html, 'umat'), '0001');
  assert.ok(!r.html.includes('title="0001"'));
  assert.ok(r.html.includes('>DEV<') && r.html.includes('>#Interno#<'));
  assert.ok(r.replaced.name >= 1);
});

test('a screen title beside the avatar is not a person: headings and the current menu item stay', opts, async () => {
  const r = await snapshot(`${site.url}/phonebar`, { seed: 's' });
  assert.equal(textOf(r.html, 'title'), 'Deals');
  assert.equal(textOf(r.html, 'sub'), 'Pipeline');
});

test('page scripts get no privileged function to fetch internal URLs', opts, async () => {
  const r = await snapshot(`${site.url}/evil`, { data: 'keep' });
  assert.equal(site.server.secretHits || 0, 0);
  assert.ok(!r.html.includes('TOPSECRET'));
  assert.match(r.html, /id="out">idle</);
});

test('--version prints only the version number, without Playwright or a URL', async () => {
  const r = await cli(['--version'], { ANYSNAP_PLAYWRIGHT_DIR: path.join(dir, 'none') });
  assert.deepEqual(r, { code: 0, stdout: `${require('../package.json').version}\n`, stderr: '' });
});

test('human output and exit codes for bad usage and failed pages', opts, async () => {
  const out = path.join(dir, 'human.html');
  const ok = await cli([`${site.url}/data`, '--out', out, '--data', 'all']);
  assert.equal(ok.code, 0);
  assert.match(ok.stdout, /human\.html \(\d+ KB, 1100x900\) replaced: .*data/);
  assert.equal((await cli([`${site.url}/data`])).code, 2);
  assert.equal((await cli([`${site.url}/data`, '--out', out, '--data', 'nope'])).code, 2);
  assert.equal((await cli([`${site.url}/data`, '--out', out, '--bogus'])).code, 2);
  assert.equal((await cli(['--help'])).code, 0);
  const miss = await cli([`${site.url}/data`, '--out', out, '--click', 'No such button', '--timeout', '1000', '--json']);
  assert.equal(miss.code, 4);
  assert.equal(JSON.parse(miss.stdout).error, 'click_not_found');
  assert.equal((await cli(['http://127.0.0.1:1/x', '--out', out])).code, 4);
});

test('without --css-dir and --asset-dir the HTML is the same as before them', opts, async () => {
  const r = await snapshot(`${site.url}/app`, { click: ['Open details'], seed: 'golden' });
  const html = r.html.split(site.url).join('http://SITE').replace(/(<(?:img|video)[^>]*id="(?:chart|gl|anim)"[^>]*>)/g, (t) => t.replace(/data:[^"]*/g, 'data:'));
  assert.equal(html, fs.readFileSync(path.join(__dirname, 'fixtures', 'app.golden.html'), 'utf8').replace(/\r\n/g, '\n'));
});

test('--css-dir moves the head CSS into one shared file per content and links it', opts, async () => {
  const root = path.join(dir, 'flow');
  const shared = path.join(root, 'shared');
  const a = await snapshot(`${site.url}/app`, { out: path.join(root, 'screens', 'a.html'), cssDir: shared, seed: 'one', click: ['Open details'] });
  const b = await snapshot(`${site.url}/app`, { out: path.join(root, 'screens', 'b.html'), cssDir: shared, seed: 'two' });
  assert.deepEqual(a.css, b.css);
  assert.equal(a.css.length, 1);
  assert.deepEqual(fs.readdirSync(shared), [path.basename(a.css[0])]);
  assert.match(path.basename(a.css[0]), /^[0-9a-f]{12}\.css$/);
  assert.match(a.html, new RegExp(`<link rel="stylesheet" href="\.\./shared/${path.basename(a.css[0])}">`));
  assert.ok(!/\.hero\{/.test(a.html));
  const css = fs.readFileSync(a.css[0], 'utf8');
  assert.match(css, /\.hero\{background:url\("data:image\/png;base64,/);
  assert.match(css, /url\("data:font\/woff2;base64,/);
  assert.match(fs.readFileSync(path.join(root, 'screens', 'a.html'), 'utf8'), /id="modal"/);
});

test('--css-dir needs --out and the CLI reports the CSS file', opts, async () => {
  await assert.rejects(snapshot(`${site.url}/app`, { cssDir: path.join(dir, 'x') }), /css-dir needs out/);
  await assert.rejects(snapshot(`${site.url}/app`, { assetDir: path.join(dir, 'x') }), /asset-dir needs out/);
  const out = path.join(dir, 'cli-flow', 'screens', 'c.html');
  const r = await cli([`${site.url}/app`, '--out', out, '--css-dir', path.join(dir, 'cli-flow', 'shared'), '--json']);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const report = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.ok(report.css.length && report.css.every((f) => fs.existsSync(f)));
});

/**
 * Returns the files a frozen page or stylesheet links by relative address (link href, img src, url()), resolved against its folder.
 * @param {string} file
 * @returns {string[]}
 */
function linked(file) {
  const text = fs.readFileSync(file, 'utf8');
  const refs = [...text.matchAll(/(?:href|src)="([^"#:]+)"|url\("([^"#:]+)"\)/g)].map((m) => m[1] || m[2]);
  return refs.map((r) => path.resolve(path.dirname(file), r));
}

test('--css-dir writes one file per head stylesheet, in order, and two pages share the common one', opts, async () => {
  const root = path.join(dir, 'sheets');
  const shared = path.join(root, 'shared');
  const one = await snapshot(`${site.url}/one`, { out: path.join(root, 'screens', 'one.html'), cssDir: shared });
  const two = await snapshot(`${site.url}/two`, { out: path.join(root, 'screens', 'two.html'), cssDir: shared });
  assert.equal(one.css.length, 2);
  assert.equal(two.css.length, 3);
  assert.equal(one.css[0], two.css[0]);
  assert.match(fs.readFileSync(one.css[0], 'utf8'), /\.hero\{/);
  assert.match(fs.readFileSync(one.css[1], 'utf8'), /\.one\{/);
  assert.match(fs.readFileSync(two.css[2], 'utf8'), /^\.two \{ margin: 0px; \}$/);
  assert.equal(fs.readdirSync(shared).length, 4);
  const links = (html) => [...html.matchAll(/<link rel="stylesheet" href="\.\.\/shared\/([0-9a-f]{12}\.css)"( media="screen")?>/g)].map((m) => m[1] + (m[2] || ''));
  assert.deepEqual(links(one.html), [path.basename(one.css[0]), path.basename(one.css[1]) + ' media="screen"']);
  assert.deepEqual(links(two.html), two.css.map((f) => path.basename(f)));
  assert.ok(!/<style/.test(two.html));
});

test('--asset-dir writes the fonts and raster images the page loads as files linked by relative path; SVG stays a data URI', opts, async () => {
  const root = path.join(dir, 'assets');
  const shared = path.join(root, 'shared');
  const assets = path.join(shared, 'assets');
  const one = await snapshot(`${site.url}/one`, { out: path.join(root, 'screens', 'one.html'), cssDir: shared, assetDir: assets });
  const two = await snapshot(`${site.url}/two`, { out: path.join(root, 'screens', 'two.html'), cssDir: shared, assetDir: assets });
  const names = fs.readdirSync(assets).sort();
  assert.deepEqual(names.map((n) => n.split('.')[1]).sort(), ['png', 'woff2']);
  assert.ok(names.every((n) => /^[0-9a-f]{16}\.\w+$/.test(n)));
  for (const f of [one.file, two.file, ...one.css, ...two.css]) {
    assert.ok(!/data:(?!image\/svg\+xml)/.test(fs.readFileSync(f, 'utf8')), f);
    for (const l of linked(f)) assert.ok(fs.existsSync(l), `${f} links ${l}`);
  }
  assert.match(one.html, /<img id="logo" src="data:image\/svg\+xml;base64,/);
  assert.match(fs.readFileSync(one.css[0], 'utf8'), /url\("assets\/[0-9a-f]{16}\.woff2"\)/);
  const inline = await snapshot(`${site.url}/one`, { out: path.join(root, 'alone.html'), assetDir: assets });
  assert.match(inline.html, /url\("shared\/assets\/[0-9a-f]{16}\.woff2"\)/);
  assert.ok(!/data:(?!image\/svg\+xml)/.test(inline.html));
  assert.equal(fs.readdirSync(assets).length, 2);
});

test('a large font the browser received becomes an asset file even when the server would not answer AnySnap again', opts, async () => {
  const root = path.join(dir, 'slowfont');
  const started = Date.now();
  const r = await snapshot(`${site.url}/slowfont`, { out: path.join(root, 'screens', 's.html'), cssDir: path.join(root, 'shared'), assetDir: path.join(root, 'shared', 'assets') });
  assert.ok(Date.now() - started < 25000);
  const [font] = fs.readdirSync(path.join(root, 'shared', 'assets'));
  assert.match(font, /^[0-9a-f]{16}\.woff2$/);
  assert.equal(fs.statSync(path.join(root, 'shared', 'assets', font)).size, 600 * 1024);
  assert.ok(!r.html.includes(site.url) && !r.html.includes('data:'));
});

test('a same-origin iframe is frozen into srcdoc with its personal data replaced', opts, async () => {
  fs.writeFileSync(path.join(dir, 'inner.html'), '<!doctype html><p id="who">Contato: maria.silva@acme.com</p><script>document.body.dataset.ran = "1"</script>');
  const page = path.join(dir, 'outer.html');
  fs.writeFileSync(page, '<!doctype html><h1>Outer</h1><iframe id="f" src="inner.html" width="300" height="100"></iframe>');
  const r = await snapshot(require('url').pathToFileURL(page).href, {});
  assert.doesNotMatch(r.html, /maria\.silva@acme\.com/);
  assert.doesNotMatch(r.html, /src="inner\.html"/);
  assert.doesNotMatch(r.html, /data-anysnap-frame/);
  assert.match(r.html, /<iframe id="f"[^>]*srcdoc="[^"]*Contato: /);
  assert.equal(r.replaced.email, 1);
});

test('a frame inside a same-origin frame is frozen too', opts, async () => {
  fs.writeFileSync(path.join(dir, 'deep.html'), '<!doctype html><p>Fale com joao.souza@acme.com</p>');
  fs.writeFileSync(path.join(dir, 'mid.html'), '<!doctype html><p>Meio</p><iframe src="deep.html"></iframe>');
  const page = path.join(dir, 'top.html');
  fs.writeFileSync(page, '<!doctype html><iframe src="mid.html"></iframe>');
  const r = await snapshot(require('url').pathToFileURL(page).href, {});
  assert.doesNotMatch(r.html, /joao\.souza@acme\.com|deep\.html|mid\.html|data-anysnap-frame/);
  assert.match(r.html, /Fale com /);
  assert.equal(r.replaced.email, 1);
});

test('an SVG sprite icon is drawn in place of its <use>', opts, async () => {
  const page = path.join(dir, 'sprite.html');
  fs.writeFileSync(page, '<svg style="display:none"><symbol id="i-dot" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></symbol>'
    + '<g id="i-sq"><rect width="3" height="3"/></g></svg>'
    + '<svg id="a" width="20" height="20"><use href="#i-dot" class="ic"/></svg>'
    + '<svg id="b" width="20" height="20"><use xlink:href="#i-sq" x="2" y="4"/></svg>');
  const { html } = await snapshot(require('url').pathToFileURL(page).href, {});
  assert.doesNotMatch(html, /<use/);
  assert.match(html, /<svg id="a"[^>]*><svg viewBox="0 0 10 10" x="0" y="0" width="100%" height="100%" class="ic"><circle/);
  assert.match(html, /<svg id="b"[^>]*><g transform="translate\(2 4\)"><g><rect/);
  assert.equal((html.match(/id="i-sq"/g) || []).length, 1);
});

test('an icon of an external SVG sprite file is drawn in place, without the scripts of the file', opts, async () => {
  fs.writeFileSync(path.join(dir, 'icons.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script>'
    + '<symbol id="i-star" viewBox="0 0 8 8" onload="alert(2)"><path d="M4 0L8 8H0z"/></symbol></svg>');
  const page = path.join(dir, 'external-sprite.html');
  fs.writeFileSync(page, '<svg id="s" width="16" height="16"><use href="icons.svg#i-star"/></svg><svg id="m" width="16" height="16"><use href="icons.svg#nope"/></svg>');
  const { html } = await snapshot(require('url').pathToFileURL(page).href, {});
  assert.match(html, /<svg id="s"[^>]*><svg viewBox="0 0 8 8"[^>]*><path d="M4 0L8 8H0z"/);
  assert.doesNotMatch(html, /alert/);
  assert.doesNotMatch(html, /icons\.svg#i-star/);
});

test('a huge image is scaled down and re-encoded as WebP', opts, async () => {
  const zlib = require('zlib');
  const [w, h] = [2000, 1000];
  const raw = require('crypto').randomBytes((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([len, Buffer.from(type), data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
  fs.writeFileSync(path.join(dir, 'big.png'), png);
  const page = path.join(dir, 'big.html');
  fs.writeFileSync(page, '<img id="hero" src="big.png" style="width:400px">');
  const { html } = await snapshot(require('url').pathToFileURL(page).href, { width: 600, maxAssetKb: 20000 });
  const src = html.match(/<img id="hero" src="([^"]+)"/)[1];
  assert.match(src, /^data:image\/webp;base64,/);
  assert.ok(src.length < png.length * 4 / 3, `${src.length} not below ${png.length * 4 / 3}`);
});

test('a thumbnail keeps only twice the pixels it is shown at', opts, async () => {
  const zlib = require('zlib');
  const [w, h] = [600, 600];
  const raw = require('crypto').randomBytes((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(Buffer.concat([Buffer.from(type), data])));
    return Buffer.concat([len, Buffer.from(type), data, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  fs.writeFileSync(path.join(dir, 'thumb.png'), Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
  const page = path.join(dir, 'thumb.html');
  fs.writeFileSync(page, '<img id="t" src="thumb.png" style="width:32px;height:32px">');
  const { html } = await snapshot(require('url').pathToFileURL(page).href, { maxAssetKb: 20000 });
  const src = html.match(/<img id="t" src="([^"]+)"/)[1];
  assert.match(src, /^data:image\/webp;base64,/);
  assert.ok(src.length < 20000, `${src.length} characters`);
  assert.doesNotMatch(html, /data-anysnap-box/);
});

test('snapshots given the same images Map scale down an image they share once, also when they run at once', opts, async () => {
  const page = path.join(dir, 'thumb.html');
  const url = require('url').pathToFileURL(page).href;
  const src = (r) => r.html.match(/<img id="t" src="([^"]+)"/)[1];
  const browser = await launch(require('../lib/runtime').playwright().chromium);
  try {
    let pages = 0;
    const real = browser.newPage;
    browser.newPage = (...a) => { pages++; return real.apply(browser, a); };
    const images = new Map();
    const [a, b] = await Promise.all([1, 2].map(() => snapshot(url, { maxAssetKb: 20000, browser, images })));
    const c = await snapshot(url, { maxAssetKb: 20000, browser, images });
    assert.equal(pages, 1);
    assert.equal(images.size, 1);
    assert.match(src(a), /^data:image\/webp;base64,/);
    assert.equal(src(b), src(a));
    assert.equal(src(c), src(a));
    assert.equal(src(await snapshot(url, { maxAssetKb: 20000, browser })), src(a), 'the same image without the Map');
  } finally {
    await close(browser);
  }
});

test('--cdp freezes in a tab of a running browser, with its session, and leaves it open', opts, async () => {
  const { chromium } = require('../lib/runtime').playwright();
  const port = await new Promise((resolve) => { const s = require('net').createServer().listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  let own;
  for (const channel of [undefined, 'chrome', 'msedge']) {
    own = await chromium.launch({ ...(channel ? { channel } : {}), args: [`--remote-debugging-port=${port}`] }).catch(() => null);
    if (own) break;
  }
  try {
    const peer = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const login = await peer.contexts()[0].newPage();
    await login.goto(`${site.url}/test-login`);
    await peer.close();
    const out = path.join(dir, 'cdp.html');
    const res = await cli([`${site.url}/secure`, '--out', out, '--json'], { ANYSNAP_CDP: `http://127.0.0.1:${port}` });
    assert.equal(res.code, 0, res.stdout + res.stderr);
    assert.match(fs.readFileSync(out, 'utf8'), /Signed-in area/);
    assert.ok(own.isConnected());
    const page = await own.newPage();
    await page.close();
    const gone = await cli([`${site.url}/app`, '--out', out, '--cdp', 'http://127.0.0.1:1', '--json']);
    assert.equal(gone.code, 3);
    assert.equal(JSON.parse(gone.stdout).error, 'missing_browser');
  } finally {
    await own.close();
  }
});

test('--batch freezes many pages in one browser, one line per job in order', opts, async () => {
  const jobs = path.join(dir, 'jobs.json');
  const outs = ['b1', 'b2', 'b3', 'b4'].map((n) => path.join(dir, `${n}.html`));
  fs.writeFileSync(jobs, JSON.stringify([
    { url: `${site.url}/app`, out: outs[0], click: ['Open details'] },
    { url: 'http://127.0.0.1:1/nothing', out: outs[1], timeout: 5000 },
    { url: `${site.url}/data`, out: outs[2], data: 'all', seed: 's' },
    { url: `${site.url}/one`, out: outs[3], cssDir: path.join(dir, 'bshared'), assetDir: path.join(dir, 'bshared', 'assets') },
  ]));
  const res = await cli(['--batch', jobs]);
  const lines = res.stdout.trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 4);
  assert.equal(lines[0].file, path.resolve(outs[0]));
  assert.equal(lines[1].error, 'page_failed');
  assert.equal(lines[2].file, path.resolve(outs[2]));
  assert.equal(lines[3].css.length, 2);
  assert.equal(fs.readdirSync(path.join(dir, 'bshared', 'assets')).length, 2);
  assert.equal(res.code, 4);
  assert.ok(fs.existsSync(outs[0]) && !fs.existsSync(outs[1]) && fs.existsSync(outs[2]));
  const bad = await cli(['--batch', path.join(dir, 'missing.json')]);
  assert.equal(bad.code, 2);
  assert.equal(JSON.parse(bad.stdout).error, 'usage');
});

/**
 * Reads the value of attribute `name` on the start tag of the element with id `id`, or of `<html>` when `id` is null.
 * @param {string} html
 * @param {?string} id
 * @param {string} name
 * @returns {string|undefined}
 */
const attrOf = (html, id, name) => {
  const tag = (html.match(id == null ? /<html[^>]*>/ : new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`)) || [''])[0];
  return (tag.match(new RegExp(`\\s${name}="([^"]*)"`)) || [])[1];
};

test('--batch prints each line as soon as it and the ones before it are ready', opts, async () => {
  const jobs = path.join(dir, 'flow-jobs.json');
  fs.writeFileSync(jobs, JSON.stringify([
    { url: `${site.url}/data`, out: path.join(dir, 'f1.html') },
    { url: `${site.url}/steps?late=4000`, out: path.join(dir, 'f2.html'), steps: [{ wait: '#late' }] },
    { url: `${site.url}/data`, out: path.join(dir, 'f3.html') },
  ]));
  const seen = [];
  const code = await new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, '--batch', jobs]);
    require('readline').createInterface({ input: p.stdout }).on('line', (l) => seen.push([JSON.parse(l).file, Date.now()]));
    p.on('close', resolve);
  });
  assert.equal(code, 0);
  assert.deepEqual(seen.map(([f]) => path.basename(f)), ['f1.html', 'f2.html', 'f3.html']);
  assert.ok(seen[1][1] - seen[0][1] > 1000, `the first line came ${seen[1][1] - seen[0][1]} ms before the second`);
});

test('--batch --as-ready prints each line as its page ends, with the index of its job, failures too', opts, async () => {
  const jobs = path.join(dir, 'ready-jobs.json');
  fs.writeFileSync(jobs, JSON.stringify([
    { url: `${site.url}/steps?late=4000`, out: path.join(dir, 'r0.html'), steps: [{ wait: '#late' }] },
    { url: `${site.url}/data`, out: path.join(dir, 'r1.html') },
    { url: 'http://127.0.0.1:1/nothing', out: path.join(dir, 'r2.html'), timeout: 5000 },
  ]));
  const seen = [];
  const code = await new Promise((resolve) => {
    const p = spawn(process.execPath, [CLI, '--batch', jobs, '--as-ready']);
    require('readline').createInterface({ input: p.stdout }).on('line', (l) => seen.push([JSON.parse(l), Date.now()]));
    p.on('close', resolve);
  });
  assert.equal(code, 4);
  assert.equal(seen.length, 3);
  assert.equal(seen[2][0].index, 0);
  assert.ok(seen[2][1] - seen[1][1] > 1000, `the slow page came ${seen[2][1] - seen[1][1]} ms after the others`);
  for (const [r] of seen) assert.equal(r.index === 2 ? r.error : path.basename(r.file), ['r0.html', 'r1.html', 'page_failed'][r.index]);
  const bad = await cli([`${site.url}/data`, '--out', path.join(dir, 'r3.html'), '--as-ready']);
  assert.equal(bad.code, 2);
});

test('--batch reports the URLs of the page origin each page requested, each once, without the --before pages', opts, async () => {
  const jobs = path.join(dir, 'req-jobs.json');
  fs.writeFileSync(jobs, JSON.stringify([
    { url: `${site.url}/scroll`, out: path.join(dir, 'req1.html'), data: 'keep', before: [`${site.url}/test-login`] },
    { url: `${site.url}/scroll?again`, out: path.join(dir, 'req2.html'), data: 'keep' },
  ]));
  const res = await cli(['--batch', jobs]);
  assert.equal(res.code, 0, res.stdout);
  const [a, b] = res.stdout.trim().split('\n').map((l) => JSON.parse(l));
  for (const [r, doc] of [[a, `${site.url}/scroll`], [b, `${site.url}/scroll?again`]]) {
    assert.equal(r.requests[0], doc);
    for (const u of [`${site.url}/css/base.css`, `${site.url}/img/logo.svg?v=1`, `${site.url}/poll?late=1`]) {
      assert.ok(r.requests.includes(u), `${u} in ${r.requests}`);
    }
    assert.equal(new Set(r.requests).size, r.requests.length);
    assert.ok(r.requests.every((u) => u.startsWith(`${site.url}/`)), String(r.requests));
    assert.ok(!r.requests.some((u) => u.includes('/test-login')));
  }
});

test('the scroll of the window and of inner areas is written as data-anysnap-scroll, and --scroll is applied first', opts, async () => {
  const r = await snapshot(`${site.url}/scroll`, { data: 'all', seed: 's', scroll: { to: 300 } });
  assert.equal(attrOf(r.html, null, 'data-anysnap-scroll'), '300,0');
  assert.equal(attrOf(r.html, 'side', 'data-anysnap-scroll'), '50,0');
  assert.equal(attrOf(r.html, 'panel', 'data-anysnap-scroll'), undefined);
  assert.equal(r.scrolled, 2);
  const out = path.join(dir, 'scroll-in.html');
  const res = await cli([`${site.url}/scroll`, '--out', out, '--data', 'keep', '--scroll', '[data-snap-anchor]', '--scroll-in', '#panel', '--json']);
  assert.equal(res.code, 0, res.stdout);
  const html = fs.readFileSync(out, 'utf8');
  assert.equal(attrOf(html, 'panel', 'data-anysnap-scroll'), '600,0');
  assert.equal(attrOf(html, null, 'data-anysnap-scroll'), undefined);
  assert.equal(JSON.parse(res.stdout).scrolled, 2);
  const near = await snapshot(`${site.url}/scroll`, { data: 'keep', scroll: { to: '[data-snap-anchor]' } });
  assert.equal(attrOf(near.html, 'panel', 'data-anysnap-scroll'), '600,0');
  assert.equal((await cli([`${site.url}/scroll`, '--out', out, '--scroll-in', '#panel'])).code, 2);
  const missing = await cli([`${site.url}/scroll`, '--out', out, '--scroll', '#nothing', '--json']);
  assert.equal(missing.code, 4);
  assert.equal(JSON.parse(missing.stdout).error, 'scroll_not_found');
  assert.equal((await cli([`${site.url}/scroll`, '--out', out, '--scroll', 'a[', '--json'])).code, 4);
  await assert.rejects(snapshot(`${site.url}/scroll`, { scroll: { to: -1 } }), /scroll must be/);
});

test('an open popover is written as data-anysnap-popover and an open details keeps open', opts, async () => {
  const r = await snapshot(`${site.url}/scroll`, { data: 'keep' });
  assert.equal(attrOf(r.html, 'pop', 'data-anysnap-popover'), 'open');
  assert.equal(attrOf(r.html, 'shut', 'data-anysnap-popover'), undefined);
  assert.equal(attrOf(r.html, 'more', 'open'), '');
  assert.equal(r.popovers, 1);
});

test('freeze(page) freezes an open page as the test left it and gives the page back unchanged', opts, async () => {
  const browser = await launch(require('../lib/runtime').playwright().chromium);
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 } });
    await page.goto(`${site.url}/app`);
    await page.click('#open');
    await page.fill('#notes', 'typed in the test');
    const chat = await page.evaluate(() => document.getElementById('chat').getAttribute('style'));
    const r = await freeze(page, { seed: 's' });
    assert.match(r.html, /class="modal open"/);
    assert.match(r.html, /typed in the test/);
    assert.ok(!/<script/i.test(r.html));
    assert.equal(r.width, 900);
    assert.ok(r.replaced.email > 0);
    assert.deepEqual(page.viewportSize(), { width: 900, height: 600 });
    const after = await page.evaluate(() => ({
      chat: document.getElementById('chat').getAttribute('style'),
      marks: Array.from(document.querySelectorAll('*')).some((e) => Array.from(e.attributes).some((a) => a.name.startsWith('data-anysnap-'))),
      live: '__anysnapLive' in window,
    }));
    assert.deepEqual(after, { chat, marks: false, live: false });
  } finally {
    await close(browser);
  }
});

test('CSS at localhost on the port of a page opened at 127.0.0.1 is inlined, with the origin-mismatch warning', opts, async () => {
  const r = await snapshot(`${site.url}/twin`, { data: 'keep' });
  assert.match(r.html, /\.two\s*\{\s*color:\s*#222/);
  assert.deepEqual(r.warnings.map((w) => w.code), ['origin-mismatch']);
  assert.match(r.warnings[0].message, /localhost:\d+/);
});

test('a failed request under /_next/ gives the no-hydration warning, in the CLI report too', opts, async () => {
  const out = path.join(dir, 'next.html');
  const res = await cli([`${site.url}/nextjs`, '--out', out, '--data', 'keep', '--json']);
  assert.equal(res.code, 0, res.stdout + res.stderr);
  const report = JSON.parse(res.stdout);
  assert.deepEqual(report.warnings.map((w) => w.code), ['no-hydration']);
  assert.match(report.warnings[0].message, /_next\/static\/chunks\/main\.js \(404\)/);
  assert.deepEqual((await snapshot(`${site.url}/one`, { data: 'keep' })).warnings, []);
});

test('a page that never stops fetching is frozen after a short wait for a quiet network', opts, async () => {
  const t = Date.now();
  const r = await snapshot(`${site.url}/busy`, { out: path.join(dir, 'busy.html'), timeout: 60000 });
  assert.match(r.html, /Skeleton/);
  assert.ok(Date.now() - t < 20000, `took ${Date.now() - t} ms`);
});

test('a page that paints no frames, like a tab that is not shown, is still frozen', opts, async () => {
  const browser = await launch(require('../lib/runtime').playwright().chromium);
  try {
    const page = await browser.newPage();
    await page.goto(`${site.url}/busy`);
    await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<div style="height:3000px"></div>'); window.requestAnimationFrame = () => 0; });
    const t = Date.now();
    const r = await freeze(page, { seed: 's' });
    assert.match(r.html, /Skeleton/);
    assert.ok(Date.now() - t < 15000, `took ${Date.now() - t} ms`);
  } finally {
    await close(browser);
  }
});

test('a browser that does not close in time is killed, with a notice', opts, async () => {
  const browser = await launch(require('../lib/runtime').playwright().chromium);
  const gone = new Promise((r) => browser.on('disconnected', r));
  browser.close = () => new Promise(() => {});
  const t = Date.now();
  const notice = await close(browser, 1000);
  assert.ok(Date.now() - t < 5000, `took ${Date.now() - t} ms`);
  assert.match(notice, /^the browser did not close in 1 s; its process \d+ and child processes were killed$/);
  await gone;
});

test('--click and --wait run in the order given, so a button that only exists after a wait is clicked', opts, async () => {
  const out = path.join(dir, 'steps-order.html');
  const res = await cli([`${site.url}/steps`, '--out', out, '--data', 'keep', '--click', '#a', '--wait', '#b', '--click', '#c', '--wait', '#d', '--json']);
  assert.equal(res.code, 0, res.stdout);
  assert.match(fs.readFileSync(out, 'utf8'), /<p id="d">Done<\/p>/);
});

test('a step that fails names the selector and how many elements matched and were visible, with exit code 4', opts, async () => {
  const res = await cli([`${site.url}/steps`, '--out', path.join(dir, 'ghost.html'), '--wait', '.ghost', '--timeout', '500', '--json']);
  assert.equal(res.code, 4);
  const r = JSON.parse(res.stdout);
  assert.equal(r.error, 'wait_timeout');
  assert.match(r.message, /--wait "\.ghost": .*\(3 matched, 0 visible\)/);
  const nth = await cli([`${site.url}/steps`, '--out', path.join(dir, 'nth.html'), '--click', '.btn-editar >> nth=5', '--timeout', '500', '--json']);
  assert.equal(nth.code, 4);
  assert.match(JSON.parse(nth.stdout).message, /--click "\.btn-editar >> nth=5": .*\(3 matched, 3 visible, nth=5 asked\)/);
});

test('>> nth=<n> picks the n-th visible match of --click', opts, async () => {
  const first = await snapshot(`${site.url}/steps`, { data: 'keep', steps: [{ click: '.btn-editar >> nth=0' }] });
  assert.match(first.html, /<p id="out">edited 0<\/p>/);
  const third = await snapshot(`${site.url}/steps`, { data: 'keep', steps: [{ click: '.btn-editar >> nth=2' }, { wait: '#out >> nth=0' }] });
  assert.match(third.html, /<p id="out">edited 2<\/p>/);
});

test('--click waits for a button that shows late, up to --timeout', opts, async () => {
  const out = path.join(dir, 'late.html');
  const ok = await cli([`${site.url}/steps?late=5000`, '--out', out, '--data', 'keep', '--click', '#late', '--json']);
  assert.equal(ok.code, 0, ok.stdout);
  assert.match(fs.readFileSync(out, 'utf8'), /<p id="out">late clicked<\/p>/);
  const short = await cli([`${site.url}/steps?late=5000`, '--out', path.join(dir, 'late2.html'), '--click', '#late', '--timeout', '1000', '--json']);
  assert.equal(short.code, 4);
  assert.match(JSON.parse(short.stdout).message, /--click "#late": nothing visible to click after 1000 ms \(0 matched, 0 visible\)/);
  assert.equal((await cli([`${site.url}/steps`, '--out', out, '--timeout', 'x'])).code, 2);
  await assert.rejects(snapshot(`${site.url}/steps`, { steps: [{ hover: '#a' }] }), /each step must be/);
});

test('--batch takes steps per job, and the older click and wait fields give the same page as before', opts, async () => {
  const jobs = path.join(dir, 'steps-jobs.json');
  const outs = ['old', 'new'].map((n) => path.join(dir, `steps-${n}.html`));
  fs.writeFileSync(jobs, JSON.stringify([
    { url: `${site.url}/app`, out: outs[0], seed: 'golden', click: ['Open details'], wait: '#modal' },
    { url: `${site.url}/app`, out: outs[1], seed: 'golden', steps: [{ click: 'Open details' }, { wait: '#modal' }] },
  ]));
  const res = await cli(['--batch', jobs]);
  assert.equal(res.code, 0, res.stdout);
  const golden = fs.readFileSync(path.join(__dirname, 'fixtures', 'app.golden.html'), 'utf8').replace(/\r\n/g, '\n');
  for (const o of outs) {
    const html = fs.readFileSync(o, 'utf8').split(site.url).join('http://SITE').replace(/(<(?:img|video)[^>]*id="(?:chart|gl|anim)"[^>]*>)/g, (t) => t.replace(/data:[^"]*/g, 'data:'));
    assert.equal(html, golden);
  }
});

test('--select "#portabilidade=Sim" picks by label, a value works too, and the change handler runs', opts, async () => {
  const byLabel = await cli([`${site.url}/form`, '--out', path.join(dir, 'sel1.html'), '--data', 'keep', '--select', '#portabilidade=Sim', '--json']);
  assert.equal(byLabel.code, 0, byLabel.stdout);
  assert.match(fs.readFileSync(path.join(dir, 'sel1.html'), 'utf8'), /<p id="aviso">Portability warning<\/p>/);
  const byValue = await snapshot(`${site.url}/form`, { data: 'keep', steps: [{ select: { selector: '#portabilidade', value: 'N' } }] });
  assert.match(byValue.html, /<p id="aviso"><\/p>/);
  const nope = await cli([`${site.url}/form`, '--out', path.join(dir, 'sel2.html'), '--select', '#portabilidade=Talvez', '--timeout', '1000', '--json']);
  assert.equal(nope.code, 4);
  assert.equal(JSON.parse(nope.stdout).error, 'select_failed');
});

test('--fill types, fires input and change, and the selector ends at the first = outside brackets', opts, async () => {
  const out = path.join(dir, 'fill.html');
  const res = await cli([`${site.url}/form`, '--out', out, '--data', 'keep', '--fill', 'input[name=cpf]=123', '--click', 'Salvar', '--json']);
  assert.equal(res.code, 0, res.stdout);
  const html = fs.readFileSync(out, 'utf8');
  assert.match(html, /<p id="msg">CPF invalid<\/p>/);
  assert.match(html, /<p id="ev">input;change;/);
  const ok = await snapshot(`${site.url}/form`, { data: 'keep', steps: [{ fill: { selector: 'input >> nth=1', value: '12345678901' } }, { click: 'Salvar' }] });
  assert.match(ok.html, /<p id="msg">ok<\/p>/);
  const gone = await cli([`${site.url}/form`, '--out', out, '--fill', '#nada=1', '--timeout', '500', '--json']);
  assert.equal(gone.code, 4);
  assert.match(JSON.parse(gone.stdout).message, /--fill "#nada": .*\(0 matched, 0 visible\)/);
  assert.equal((await cli([`${site.url}/form`, '--out', out, '--fill', 'no-equals'])).code, 2);
});

test('fill, select, click and wait keep the order given, in the CLI and in --batch', opts, async () => {
  const jobs = path.join(dir, 'form-jobs.json');
  const out = path.join(dir, 'mixed.html');
  fs.writeFileSync(jobs, JSON.stringify([{ url: `${site.url}/form`, out, data: 'keep', steps: [
    { select: { selector: '#portabilidade', value: 'Sim' } }, { wait: '#aviso' }, { fill: { selector: '#cpf', value: '12345678901' } }, { click: 'Salvar' }] }]));
  const res = await cli(['--batch', jobs]);
  assert.equal(res.code, 0, res.stdout);
  const html = fs.readFileSync(out, 'utf8');
  assert.match(html, /Portability warning/);
  assert.match(html, /<p id="msg">ok<\/p>/);
  const cl = await cli([`${site.url}/form`, '--out', out, '--data', 'keep', '--fill', '#cpf=1', '--click', 'Salvar', '--fill', '#cpf=12345678901', '--click', 'Salvar', '--json']);
  assert.equal(cl.code, 0, cl.stdout);
  assert.match(fs.readFileSync(out, 'utf8'), /<p id="msg">ok<\/p>/);
});

test('animations end, a modal dialog keeps its backdrop and place, a full-width fixed bar follows the width; same seed, same HTML', opts, async () => {
  const a = await snapshot(`${site.url}/fidelity`, { width: 390, seed: 'same' });
  const b = await snapshot(`${site.url}/fidelity`, { width: 390, seed: 'same' });
  assert.equal(a.html, b.html);
  const browser = await launch(require('../lib/runtime').playwright().chromium);
  try {
    const live = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await live.goto(`${site.url}/fidelity`);
    const box = (p, sel) => p.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); }, sel);
    const dialog = await box(live, '#dlg');
    const page = await browser.newPage({ viewport: { width: 390, height: 900 } });
    await page.setContent(a.html);
    const state = await page.evaluate(() => ({
      opacity: ['r1', 'r2', 'js'].map((id) => getComputedStyle(document.getElementById(id)).opacity),
      spin: getComputedStyle(document.getElementById('spin')).transform,
      playing: document.getAnimations().length,
      backdrop: (() => { const el = document.querySelector('[data-anysnap-backdrop]'); const r = el.getBoundingClientRect(); return [getComputedStyle(el).backgroundColor, r.width, r.height]; })(),
    }));
    assert.deepEqual(state, { opacity: ['1', '1', '1'], spin: 'matrix(1, 0, 0, 1, 0, 0)', playing: 0, backdrop: ['rgba(0, 0, 0, 0.5)', 390, 900] });
    assert.deepEqual(await box(page, '#dlg'), dialog);
    const fab = await box(page, '#fab');
    assert.deepEqual(fab.slice(2), [48, 48]);
    assert.equal((await box(page, '#bar'))[2], 390);
    await page.setViewportSize({ width: 1100, height: 900 });
    assert.deepEqual(await box(page, '#bar'), [0, 0, 1100, 40]);
    assert.deepEqual(await box(page, '#fab'), fab);
  } finally {
    await close(browser);
  }
});

test('a link inside a link keeps its place, size, address and parent link when the frozen page is read again', opts, async () => {
  const layout = () => Object.fromEntries(Array.from(document.querySelectorAll('#root [id], #after'), (e) => {
    const b = e.getBoundingClientRect();
    const up = e.parentElement.closest('a');
    return [e.id, { box: [b.x, b.y, b.width, b.height].map(Math.round), href: e.href ? new URL(e.href).pathname : null, inside: up ? up.id : null, text: e.textContent }];
  }));
  const browser = await launch(require('../lib/runtime').playwright().chromium);
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    await page.goto(`${site.url}/nested`);
    const live = await page.evaluate(layout);
    const before = await page.evaluate(() => document.body.innerHTML);
    const picture = await page.screenshot({ animations: 'disabled' });
    assert.equal(live.inner.inside, 'outer');
    const frozen = {};
    for (const data of ['keep', 'pii']) frozen[data] = (await freeze(page, { data, seed: 's' })).html;
    assert.equal(await page.evaluate(() => document.body.innerHTML), before, 'the live page is given back as it was');
    const read = await browser.newPage({ viewport: { width: 1100, height: 900 } });
    for (const [data, html] of Object.entries(frozen)) {
      await read.setContent(html);
      assert.deepEqual(await read.evaluate(layout), live, data);
      assert.ok(picture.equals(await read.screenshot({ animations: 'disabled' })), `${data}: the frozen page looks the same, pixel by pixel`);
    }
  } finally {
    await close(browser);
  }
});
