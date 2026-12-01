'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFetcher, privateIp } = require('../lib/assets');
const { inlineCss, preferWoff2 } = require('../lib/css');

/**
 * A fake Playwright request context that serves fixed responses and records every URL asked.
 * @param {Record<string, {status?: number, body?: string, type?: string, location?: string}>} routes
 * @returns {{get: Function, asked: string[]}}
 */
function fakeRequest(routes) {
  const asked = [];
  return {
    asked,
    get: async (url) => {
      asked.push(url);
      const r = routes[url] || { status: 404 };
      const status = r.status || 200;
      return {
        status: () => status, ok: () => status >= 200 && status < 300,
        headers: () => ({ 'content-type': r.type || 'text/plain', ...(r.location ? { location: r.location } : {}) }),
        body: async () => Buffer.from(r.body || ''),
      };
    },
  };
}

test('private, loopback and link-local addresses', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) assert.ok(privateIp(ip), ip);
  for (const ip of ['93.184.215.14', '8.8.8.8', '2606:4700::1111', '172.32.0.1']) assert.ok(!privateIp(ip), ip);
});

test('a public target never reaches internal addresses, not even through a redirect', async () => {
  const req = fakeRequest({
    'http://93.184.215.14/a.png': { body: 'png', type: 'image/png' },
    'http://93.184.215.14/hop': { status: 302, location: 'http://169.254.169.254/latest/meta-data' },
  });
  const f = await createFetcher(req, { target: 'http://93.184.215.14/page', maxBytes: 1024 });
  assert.equal(await f.asset('http://127.0.0.1:8080/secret'), null);
  assert.equal(await f.text('http://169.254.169.254/latest/meta-data'), null);
  assert.equal(await f.text('http://[::1]/x'), null);
  assert.equal(await f.text('http://93.184.215.14/hop'), null);
  assert.equal(await f.asset('file:///etc/passwd'), null);
  assert.equal(await f.asset('http://93.184.215.14/a.png'), 'data:image/png;base64,cG5n');
  assert.deepEqual(req.asked, ['http://93.184.215.14/hop', 'http://93.184.215.14/a.png']);
});

test('a local target may load local assets, within the size limit', async () => {
  const req = fakeRequest({ 'http://127.0.0.1:9/a.svg': { body: '<svg/>', type: 'application/octet-stream' }, 'http://127.0.0.1:9/big.png': { body: 'x'.repeat(2000) } });
  const f = await createFetcher(req, { target: 'http://127.0.0.1:9/app', maxBytes: 1024 });
  assert.equal(await f.asset('http://127.0.0.1:9/a.svg'), `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`);
  assert.equal(await f.asset('http://127.0.0.1:9/big.png'), null);
});

test('CSS: nested imports, media lists, woff2 only, absolute fallback', async () => {
  const files = { 'http://h/a.css': '@import "b.css" print;\n.x{background:url(i.png)}', 'http://h/b.css': '.y{color:red}' };
  const fetcher = { text: async (u) => files[u] ?? null, asset: async (u) => (u.endsWith('i.png') ? 'data:image/png;base64,AA' : null) };
  const css = await inlineCss('@import url(a.css);\n.z{background:url("missing.gif")}', 'http://h/', fetcher);
  assert.equal(css, '@media print{.y{color:red}}\n.x{background:url("data:image/png;base64,AA")}\n.z{background:url("http://h/missing.gif")}');
  assert.equal(preferWoff2('@font-face{font-family:F;src:url(f.woff2) format("woff2"), url(f.ttf) format("truetype")}'), '@font-face{font-family:F;src:url(f.woff2) format("woff2")}');
});
