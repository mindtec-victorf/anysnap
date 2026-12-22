'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const https = require('https');
const tls = require('tls');
const EventEmitter = require('events');
const { createFetcher, localTwin, privateIp, ipBytes, pinnedGet, fromLoaded, trackLoaded, systemCa } = require('../lib/assets');
const { inlineCss, preferWoff2 } = require('../lib/css');

/**
 * Starts a local server that answers every path with fixed responses and records each request.
 * @param {Record<string, {status?: number, body?: string, type?: string, location?: string}>} routes
 * @returns {Promise<{origin: string, seen: {url: string, host: string, cookie?: string}[], close: () => void}>}
 */
function server(routes) {
  const seen = [];
  const s = http.createServer((req, res) => {
    seen.push({ url: req.url, host: req.headers.host, cookie: req.headers.cookie });
    const r = routes[req.url] || { status: 404 };
    res.writeHead(r.status || 200, { 'content-type': r.type || 'text/plain', ...(r.location ? { location: r.location } : {}) });
    res.end(r.body || '');
  });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok({ origin: `http://127.0.0.1:${s.address().port}`, port: s.address().port, seen, close: () => s.close() })));
}

const session = { cookies: async () => 'sid=ok' };

test('IPv6 in every form is parsed to the same bytes', () => {
  const v4 = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 127, 0, 0, 1];
  for (const f of ['::ffff:127.0.0.1', '::ffff:7f00:1', '[::ffff:7f00:1]', '0:0:0:0:0:ffff:7f00:0001', '::FFFF:7F00:1']) assert.deepEqual(ipBytes(f), v4, f);
  assert.deepEqual(ipBytes('fe80::1%eth0').slice(0, 2), [0xfe, 0x80]);
  assert.equal(ipBytes('example.com'), null);
});

test('private, loopback, link-local and tunnelling addresses are refused in every form', () => {
  const refused = ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '198.18.0.1',
    '::', '::1', '[::1]', '0:0:0:0:0:0:0:1', '::7f00:1', '::127.0.0.1', '::ffff:127.0.0.1', '::ffff:7f00:1', '[::ffff:a9fe:a9fe]', '::ffff:10.0.0.1',
    '64:ff9b::7f00:1', '64:ff9b::8.8.8.8', '64:ff9b:1::1', '2002:7f00:1::', 'fc00::1', 'fd12:3456::1', 'fe80::1', 'febf::1', 'fec0::1', 'ff02::1', 'nonsense'];
  for (const ip of refused) assert.ok(privateIp(ip), ip);
  for (const ip of ['93.184.215.14', '8.8.8.8', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8', '::ffff:808:808', '2002:808:808::1']) assert.ok(!privateIp(ip), ip);
});

test('a public target never reaches internal addresses', async () => {
  const s = await server({ '/secret': { body: 'TOPSECRET' } });
  const f = await createFetcher(session, { target: 'http://93.184.215.14/page', maxBytes: 1024 });
  for (const u of [`${s.origin}/secret`, `http://[::ffff:7f00:1]:${s.port}/secret`, `http://localhost:${s.port}/secret`, `http://2130706433:${s.port}/secret`, 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd', 'ftp://93.184.215.14/x']) {
    assert.equal(await f.text(u), null, u);
  }
  assert.equal(s.seen.length, 0);
  s.close();
});

test('the connection goes to the checked address, whatever DNS says later', async () => {
  const s = await server({ '/x': { body: 'pinned' } });
  const res = await pinnedGet(`http://rebind.invalid:${s.port}/x`, { address: '127.0.0.1', family: 4 }, {}, 1024);
  assert.equal(res.body.toString(), 'pinned');
  assert.equal(s.seen[0].host, `rebind.invalid:${s.port}`);
  s.close();
});

/**
 * Loads a fresh copy of lib/assets with `getCACertificates` set as given on the tls module, calls its pinnedGet once over https
 * with https.get stubbed, and gives the options https.get received.
 * @param {Function|undefined} getCACertificates
 * @returns {Promise<object>}
 */
async function httpsOptions(getCACertificates) {
  const real = { list: tls.getCACertificates, get: https.get };
  const path = require.resolve('../lib/assets');
  let seen;
  tls.getCACertificates = getCACertificates;
  https.get = (_u, o) => { seen = o; const req = new EventEmitter(); req.destroy = () => {}; setImmediate(() => req.emit('error', new Error('stub'))); return req; };
  delete require.cache[path];
  try {
    assert.equal(await require(path).pinnedGet('https://example.com/', { address: '93.184.215.14', family: 4 }, {}, 1024), null);
  } finally {
    tls.getCACertificates = real.list;
    https.get = real.get;
    delete require.cache[path];
  }
  return seen;
}

test('https trusts the system certificate authorities too, and a Node without tls.getCACertificates keeps its defaults', async () => {
  assert.equal(systemCa({}), undefined);
  assert.equal(systemCa({ getCACertificates: () => { throw new Error('no store'); } }), undefined);
  assert.deepEqual(systemCa({ getCACertificates: (t) => (t === 'system' ? ['B', 'C'] : ['A', 'B']) }), ['A', 'B', 'C']);
  assert.equal('ca' in (await httpsOptions(undefined)), false);
  assert.deepEqual((await httpsOptions((t) => (t === 'system' ? ['S'] : ['D']))).ca, ['D', 'S']);
  const s = await server({ '/x': { body: 'old node' } });
  const real = tls.getCACertificates;
  tls.getCACertificates = undefined;
  try {
    assert.equal((await pinnedGet(`${s.origin}/x`, { address: '127.0.0.1', family: 4 }, {}, 1024)).body.toString(), 'old node');
  } finally {
    tls.getCACertificates = real;
    s.close();
  }
});

test('a local target loads local assets with the session, follows redirects, keeps the size limit', async () => {
  const s = await server({ '/a.svg': { body: '<svg/>', type: 'application/octet-stream' }, '/big.png': { body: 'x'.repeat(2000) }, '/hop': { status: 302, location: '/a.svg' } });
  const f = await createFetcher(session, { target: `${s.origin}/app`, maxBytes: 1024 });
  const svg = `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}`;
  assert.equal(await f.asset(`${s.origin}/a.svg`), svg);
  assert.equal(await f.asset(`${s.origin}/hop`), svg);
  assert.equal(await f.asset(`${s.origin}/big.png`), null);
  assert.equal(s.seen[0].cookie, 'sid=ok');
  s.close();
});

test('a local target fetches another loopback host on its port from its own host, from a server on IPv4 only', async () => {
  const s = await server({ '/a.css': { body: '.a{}', type: 'text/css' } });
  const f = await createFetcher(session, { target: `${s.origin}/app`, maxBytes: 1024 });
  assert.equal(await f.text(`http://localhost:${s.port}/a.css`), '.a{}');
  assert.equal(await f.text(`http://[::1]:${s.port}/a.css`), '.a{}');
  assert.deepEqual(s.seen.map((r) => r.host), [`127.0.0.1:${s.port}`, `127.0.0.1:${s.port}`]);
  assert.equal(localTwin(`${s.origin}/app`, `http://localhost:${s.port + 1}/a.css`), null);
  assert.equal(localTwin(`${s.origin}/app`, `https://localhost:${s.port}/a.css`), null);
  assert.equal(localTwin(`${s.origin}/app`, `http://10.0.0.1:${s.port}/a.css`), null);
  assert.equal(localTwin(`http://localhost:${s.port}/`, `http://127.0.0.1:${s.port}/a.css`), `http://localhost:${s.port}/a.css`);
  s.close();
});

test('CSS: nested imports, media lists, woff2 only, absolute fallback', async () => {
  const files = { 'http://h/a.css': '@import "b.css" print;\n.x{background:url(i.png)}', 'http://h/b.css': '.y{color:red}' };
  const fetcher = { text: async (u) => files[u] ?? null, asset: async (u) => (u.endsWith('i.png') ? 'data:image/png;base64,AA' : null) };
  const css = await inlineCss('@import url(a.css);\n.z{background:url("missing.gif")}', 'http://h/', fetcher);
  assert.equal(css, '@media print{.y{color:red}}\n.x{background:url("data:image/png;base64,AA")}\n.z{background:url("http://h/missing.gif")}');
  assert.equal(preferWoff2('@font-face{font-family:F;src:url(f.woff2) format("woff2"), url(f.ttf) format("truetype")}'), '@font-face{font-family:F;src:url(f.woff2) format("woff2")}');
});

test('keep writes raster images and fonts to the asset folder, never an SVG or another type', async () => {
  const files = new Map();
  const f = await createFetcher(session, { target: 'http://127.0.0.1/', maxBytes: 1024, files });
  const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64')}`;
  assert.equal(f.keep(svg), svg);
  const html = `data:text/html;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
  assert.equal(f.keep(html), html);
  assert.equal(files.size, 0);
  assert.match(f.keep('data:image/png;base64,AA'), /^anysnap-asset:[0-9a-f]{16}\.png$/);
  assert.match(f.keep('data:font/woff2;base64,AA'), /^anysnap-asset:[0-9a-f]{16}\.woff2$/);
  assert.deepEqual([...files.keys()].map((n) => n.split('.')[1]), ['png', 'woff2']);
  const none = await createFetcher(session, { target: 'http://127.0.0.1/', maxBytes: 1024 });
  assert.equal(none.keep('data:image/png;base64,AA'), 'data:image/png;base64,AA');
});

test('a body the browser received is reused only from an address the target may reach', async () => {
  const entry = (ip) => new Map([['http://h/a.woff2', { body: Buffer.from('x'), type: 'font/woff2', ip }]]);
  assert.equal(fromLoaded(entry('10.0.0.5'), 'http://h/a.woff2', false), null);
  assert.equal(fromLoaded(entry(null), 'http://h/a.woff2', true), null);
  assert.deepEqual(fromLoaded(entry('10.0.0.5'), 'http://h/a.woff2', true), { body: Buffer.from('x'), type: 'font/woff2' });
  assert.deepEqual(fromLoaded(entry('192.0.2.1'), 'http://h/a.woff2', false), { body: Buffer.from('x'), type: 'font/woff2' });
  const rebound = entry('127.0.0.1');
  assert.equal(fromLoaded(rebound, 'http://h/a.woff2', false), null);
  assert.equal(rebound.size, 0);
  const f = await createFetcher(session, { target: 'http://192.0.2.1/', maxBytes: 1024, loaded: new Map([['http://192.0.2.1/a.png', { body: Buffer.from('png'), type: 'image/png', ip: '192.0.2.1' }]]) });
  assert.equal(await f.asset('http://192.0.2.1/a.png'), `data:image/png;base64,${Buffer.from('png').toString('base64')}`);
});

test('a response body that never ends, or one announced too large, does not hold the freeze', async () => {
  const handlers = [];
  const page = { on: (_e, h) => handlers.push(h) };
  const received = trackLoaded(page);
  let bigRead = false;
  const response = (url, body, length) => ({
    url: () => url, status: () => 200, request: () => ({ resourceType: () => 'font' }),
    headers: () => ({ 'content-type': 'font/woff2', ...(length ? { 'content-length': String(length) } : {}) }),
    body: () => body(), serverAddr: async () => ({ ipAddress: '127.0.0.1', port: 80 }),
  });
  handlers[0](response('http://h/hang.woff2', () => new Promise(() => {})));
  handlers[0](response('http://h/ok.woff2', async () => Buffer.from('ok')));
  handlers[0](response('http://h/big.woff2', async () => { bigRead = true; return Buffer.from('big'); }, 21 * 1024 * 1024));
  const started = Date.now();
  const loaded = await received.settled(200);
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual([...loaded.keys()], ['http://h/ok.woff2']);
  assert.equal(bigRead, false);
});

test('a body announced above the limit is refused before it is downloaded', async () => {
  let sent = 0;
  const s = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': 5 * 1024 * 1024 });
    const step = setInterval(() => { sent += 1024; res.write(Buffer.alloc(1024)); }, 20);
    res.on('close', () => clearInterval(step));
  });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${s.address().port}`;
  const t = Date.now();
  const f = await createFetcher(session, { target: origin, maxBytes: 2048 });
  assert.equal(await f.asset(`${origin}/big.png`), null);
  assert.ok(Date.now() - t < 1000 && sent < 64 * 1024, `${Date.now() - t} ms, ${sent} bytes`);
  s.closeAllConnections();
  s.close();
});
