'use strict';
const fs = require('fs');
const net = require('net');
const http = require('http');
const https = require('https');
const tls = require('tls');
const dns = require('dns').promises;
const crypto = require('crypto');
const { fileURLToPath } = require('url');

const TYPES = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', css: 'text/css' };

/** File extension for each MIME type the asset folder takes: raster images and fonts only, never SVG or anything a browser could run as a document. */
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/x-icon': 'ico', 'image/vnd.microsoft.icon': 'ico', 'font/woff2': 'woff2', 'font/woff': 'woff', 'font/ttf': 'ttf', 'font/otf': 'otf' };

/** @type {Set<string>} */
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Prefix that stands for the asset folder in an address until the page and its stylesheets are written (see `createFetcher`). */
const ASSET = 'anysnap-asset:';

/**
 * Parses an IP literal (IPv4, or IPv6 in any form: compressed, bracketed, with a zone or an embedded dotted IPv4) into its bytes.
 * @param {string} ip
 * @returns {number[]|null} 4 or 16 bytes, or null when it is not an IP
 */
function ipBytes(ip) {
  const h = String(ip).replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (net.isIPv4(h)) return h.split('.').map(Number);
  if (!net.isIPv6(h)) return null;
  let text = h;
  const tail = text.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const [a, b, c, d] = tail[1].split('.').map(Number);
    text = text.slice(0, -tail[1].length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
  }
  const [head, rest] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = rest ? rest.split(':') : [];
  const groups = rest === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return groups.flatMap((g) => { const n = parseInt(g, 16); return [n >> 8, n & 255]; });
}

/**
 * True for IPv4 addresses that are not public: this network, private, loopback, carrier-grade NAT, link-local, benchmarking and multicast or reserved.
 * @param {number[]} v4 four bytes
 * @returns {boolean}
 */
function privateV4([a, b]) {
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

/**
 * True for any address that is not plainly public. IPv6: unspecified, loopback and IPv4-compatible (::/96), IPv4-mapped (judged by its IPv4), NAT64 (64:ff9b::/96 and 64:ff9b:1::/48), 6to4 (judged by its IPv4), unique-local, link-local, site-local and multicast. Anything that does not parse counts as private.
 * @param {string} ip
 * @returns {boolean}
 */
function privateIp(ip) {
  const b = ipBytes(ip);
  if (!b) return true;
  if (b.length === 4) return privateV4(b);
  const zero = (from, to) => b.slice(from, to).every((x) => x === 0);
  if (zero(0, 12)) return true;
  if (zero(0, 10) && b[10] === 255 && b[11] === 255) return privateV4(b.slice(12));
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return true;
  if (b[0] === 0x20 && b[1] === 0x02) return privateV4(b.slice(2, 6));
  return (b[0] & 0xfe) === 0xfc || (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) || (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) || b[0] === 0xff;
}

/**
 * Resolves a host name to its addresses; an IP literal resolves to itself.
 * @param {string} hostname
 * @returns {Promise<{address: string, family: number}[]>}
 */
async function resolve(hostname) {
  const h = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(h)) return [{ address: h, family: net.isIP(h) }];
  return dns.lookup(h, { all: true });
}

/**
 * True when a host name resolves to any private address; also true when it does not resolve.
 * @param {string} hostname
 * @returns {Promise<boolean>}
 */
async function privateHost(hostname) {
  try {
    return (await resolve(hostname)).some((a) => privateIp(a.address));
  } catch (_) {
    return true;
  }
}

/**
 * The certificate authorities to trust over https: Node's own (with NODE_EXTRA_CA_CERTS) plus those of the operating system, so a
 * root the system trusts, such as that of an antivirus or a proxy that inspects TLS, is trusted without `--use-system-ca`.
 * @param {{getCACertificates?: (type: string) => string[]}} lib the `tls` module
 * @returns {string[]|undefined} undefined, which leaves Node's defaults, when this Node cannot list the system's certificates
 */
function systemCa(lib) {
  if (typeof lib.getCACertificates !== 'function') return undefined;
  try {
    return [...new Set([...lib.getCACertificates('default'), ...lib.getCACertificates('system')])];
  } catch (_) {
    return undefined;
  }
}

let trusted;

/**
 * One GET over Node's http or https, connecting only to the address given, so DNS cannot change between the check and the request. TLS still verifies the certificate
 * against the host name, trusting the certificate authorities of `systemCa`.
 * @param {string} url
 * @param {{address: string, family: number}} pinned
 * @param {Record<string, string>} headers
 * @param {number} limit bytes; a longer body gives null, at once when its `content-length` says so
 * @returns {Promise<{status: number, headers: object, body: Buffer}|null>}
 */
function pinnedGet(url, pinned, headers, limit) {
  const u = new URL(url);
  const lib = u.protocol === 'https:' ? https : http;
  const lookup = (_h, o, cb) => (o && o.all ? cb(null, [pinned]) : cb(null, pinned.address, pinned.family));
  const ca = lib === https ? (trusted ??= systemCa(tls)) : undefined;
  return new Promise((done) => {
    const req = lib.get(u, { headers, lookup, timeout: 30000, ...(ca ? { ca } : {}) }, (res) => {
      if (Number(res.headers['content-length']) > limit) { req.destroy(); done(null); return; }
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > limit) { req.destroy(); done(null); return; }
        chunks.push(c);
      });
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', () => done(null));
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done(null));
  });
}

/**
 * The address of `url` on the host of `target`, when `url` is http(s) on another loopback host (localhost, 127.0.0.1 or [::1])
 * with the same scheme and port as `target`: the same local server reached by another name, as a page whose app URL says
 * localhost does when opened at 127.0.0.1.
 * @param {string} target the page address
 * @param {string} url an address the page uses
 * @returns {string|null} null when `url` is not such an address
 */
function localTwin(target, url) {
  let t, u;
  try { t = new URL(target); u = new URL(url); } catch (_) { return null; }
  if (!/^https?:$/.test(u.protocol) || !LOOPBACK.has(u.hostname) || u.hostname === t.hostname || u.protocol !== t.protocol || u.port !== t.port) return null;
  u.hostname = t.hostname;
  return u.href;
}

/**
 * The MIME type for a data URI: the response's, or one guessed from the file extension when the response's is missing or generic.
 * @param {string} header
 * @param {string} url
 * @returns {string}
 */
function mimeOf(header, url) {
  const type = (header || '').split(';')[0].trim();
  const ext = ((new URL(url).pathname.match(/\.(\w+)$/) || [])[1] || '').toLowerCase();
  if ((!type || type === 'application/octet-stream' || type === 'text/plain') && TYPES[ext]) return TYPES[ext];
  return type || 'application/octet-stream';
}

/**
 * Creates the only way AnySnap fetches assets. Node decides each request: http(s) only (file: only when the target is a file), redirects followed by hand and checked again, each connection pinned to the address that was checked, and private, loopback or link-local addresses refused unless the target itself is local.
 * When the target is local, an address on another loopback host with the target's scheme and port is fetched from the target's host (see `localTwin`),
 * so a stylesheet at localhost is found when the page was opened at 127.0.0.1 and localhost resolves to ::1.
 * @param {{cookies: (url: string) => Promise<string>, userAgent?: string}} session the cookie header to send for a URL
 * @param {{target: string, maxBytes: number, files?: Map<string, Buffer>, loaded?: Map<string, {body: Buffer, type: string, ip: ?string}>}} opts `loaded` holds what the
 *   browser already received for a URL (see `trackLoaded`): an http(s) URL that passes the address checks is answered from it, without a request, when
 *   `fromLoaded` accepts the entry
 * @returns {Promise<{text: (url: string) => Promise<string|null>, asset: (url: string, max?: number) => Promise<string|null>, keep: (uri: string) => string}>}
 *   `asset` gives a data URI, or null above `max` bytes (default `maxBytes`, at most 20 MiB). `keep` gives back its argument
 *   without `files`; with `files`, a base64 data URI of a raster image or a font (see EXT) is stored there as `<first 16 hex digits of the SHA-256 of its bytes>.<extension>`
 *   and becomes ASSET followed by that name, which the caller turns into the path of the file it writes. Any other data URI, SVG among them, is given back as it is, so
 *   no file written can run script where the folder is served
 */
async function createFetcher(session, { target, maxBytes, files, loaded }) {
  const t = new URL(target);
  const fileTarget = t.protocol === 'file:';
  const local = fileTarget || (await privateHost(t.hostname));
  const limit = Math.max(maxBytes, 20 * 1024 * 1024);
  const cache = new Map();
  const get = async (url, most, hops = 0) => {
    let u;
    try { u = new URL(url); } catch (_) { return null; }
    if (u.protocol === 'file:') {
      if (!fileTarget) return null;
      try { return { body: fs.readFileSync(fileURLToPath(u)), type: mimeOf('', url) }; } catch (_) { return null; }
    }
    if (!/^https?:$/.test(u.protocol)) return null;
    const twin = local && localTwin(target, url);
    if (twin) u = new URL(twin);
    let addrs;
    try { addrs = await resolve(u.hostname); } catch (_) { return null; }
    if (!addrs.length || (!local && addrs.some((a) => privateIp(a.address)))) return null;
    const hit = fromLoaded(loaded, url, local);
    if (hit) return hit;
    const headers = { 'accept-encoding': 'identity', 'user-agent': session.userAgent || 'anysnap' };
    const cookie = await session.cookies(u.href).catch(() => '');
    if (cookie) headers.cookie = cookie;
    const res = await pinnedGet(u.href, addrs[0], headers, most);
    if (!res) return null;
    if (res.status >= 300 && res.status < 400 && res.headers.location && hops < 5) return get(new URL(res.headers.location, url).href, most, hops + 1);
    if (res.status < 200 || res.status >= 300) return null;
    return { body: res.body, type: mimeOf(res.headers['content-type'], url) };
  };
  const once = (url, most) => {
    const key = `${most} ${url}`;
    if (!cache.has(key)) cache.set(key, get(url, most).catch(() => null));
    return cache.get(key);
  };
  return {
    text: async (url) => { const r = await once(url, limit); return r ? r.body.toString('utf8') : null; },
    asset: async (url, max = maxBytes) => {
      const most = Math.min(max, limit);
      const r = await once(url, most);
      return r && r.body.length <= most ? `data:${r.type};base64,${r.body.toString('base64')}` : null;
    },
    keep: (uri) => {
      const m = files && /^data:([^;,]+)[^,]*;base64,(.*)$/s.exec(uri);
      const ext = m && EXT[m[1].toLowerCase()];
      if (!ext) return uri;
      const body = Buffer.from(m[2], 'base64');
      const name = `${crypto.createHash('sha256').update(body).digest('hex').slice(0, 16)}.${ext}`;
      files.set(name, body);
      return ASSET + name;
    },
  };
}

/** Largest body, in bytes, `trackLoaded` keeps. */
const LOADED_MAX = 20 * 1024 * 1024;

/**
 * Returns the entry of `loaded` for `url` when the address the browser received it from is known and allowed by the rule of
 * `createFetcher` (a private address only when the target is local), so a host name that resolved elsewhere for the browser
 * (DNS rebinding) is never reused; any other entry is dropped from `loaded` and null is returned.
 * @param {Map<string, {body: Buffer, type: string, ip: ?string}>|undefined} loaded
 * @param {string} url
 * @param {boolean} local whether the target is local
 * @returns {{body: Buffer, type: string}|null}
 */
function fromLoaded(loaded, url, local) {
  const hit = loaded && loaded.get(url);
  if (!hit) return null;
  if (hit.ip && ipBytes(hit.ip) && (local || !privateIp(hit.ip))) return { body: hit.body, type: hit.type };
  loaded.delete(url);
  return null;
}

/**
 * Keeps, from now on, the body and the server address of every successful response of `page` for a stylesheet, font or
 * image whose `content-length`, when given, and body are at most LOADED_MAX bytes, by the URL of the response, so the freeze
 * reuses what the browser received instead of asking the server again.
 * @param {{on: Function}} page a Playwright page
 * @param {number} [maxBytes] an image announced above this size is kept if it arrives, but `settled` does not wait for it
 * @returns {{settled: (ms: number) => Promise<Map<string, {body: Buffer, type: string, ip: ?string}>>}} `settled` waits at most `ms`
 *   for the bodies still being read and gives the entries read by then; a body still pending is left out
 */
function trackLoaded(page, maxBytes = LOADED_MAX) {
  const loaded = new Map();
  const reading = [];
  page.on('response', (r) => {
    if (!['stylesheet', 'font', 'image'].includes(r.request().resourceType()) || r.status() !== 200 || !/^https?:/i.test(r.url())) return;
    const size = Number(r.headers()['content-length']);
    if (size > LOADED_MAX) return;
    const body = Promise.all([r.body(), r.serverAddr()]).then(([body, addr]) => {
      if (body.length <= LOADED_MAX) loaded.set(r.url(), { body, type: mimeOf(r.headers()['content-type'], r.url()), ip: addr ? addr.ipAddress : null });
    }, () => null);
    if (r.request().resourceType() !== 'image' || !(size > maxBytes)) reading.push(body);
  });
  return {
    settled: async (ms) => {
      let timer;
      await Promise.race([Promise.all(reading), new Promise((ok) => { timer = setTimeout(ok, ms); })]);
      clearTimeout(timer);
      return new Map(loaded);
    },
  };
}

module.exports = { ASSET, createFetcher, localTwin, trackLoaded, fromLoaded, privateIp, privateHost, ipBytes, pinnedGet, systemCa };
