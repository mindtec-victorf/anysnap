'use strict';
const fs = require('fs');
const net = require('net');
const dns = require('dns').promises;
const { fileURLToPath } = require('url');

const TYPES = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff2: 'font/woff2', woff: 'font/woff', ttf: 'font/ttf', otf: 'font/otf', css: 'text/css' };

/**
 * True for loopback, private, link-local, carrier-grade NAT, unspecified and unique-local addresses, IPv4 or IPv6.
 * @param {string} ip
 * @returns {boolean}
 */
function privateIp(ip) {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return privateIp(mapped[1]);
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
}

/**
 * True when a host name resolves to any private address; also true when it does not resolve.
 * @param {string} hostname
 * @returns {Promise<boolean>}
 */
async function privateHost(hostname) {
  const h = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(h)) return privateIp(h);
  try {
    return (await dns.lookup(h, { all: true })).some((a) => privateIp(a.address));
  } catch (_) {
    return true;
  }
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
 * Creates the only way AnySnap fetches assets. Node decides each request: http(s) only (file: only when the target is a file), redirects followed by hand and checked again, and private, loopback or link-local addresses refused unless the target itself is local.
 * @param {import('playwright').APIRequestContext} request carries the session cookies
 * @param {{target: string, maxBytes: number}} opts
 * @returns {Promise<{text: (url: string) => Promise<string|null>, asset: (url: string) => Promise<string|null>, allowed: (url: string) => Promise<boolean>}>}
 */
async function createFetcher(request, { target, maxBytes }) {
  const t = new URL(target);
  const fileTarget = t.protocol === 'file:';
  const local = fileTarget || (await privateHost(t.hostname));
  const cache = new Map();
  const allowed = async (url) => {
    let u;
    try { u = new URL(url); } catch (_) { return false; }
    if (u.protocol === 'file:') return fileTarget;
    if (!/^https?:$/.test(u.protocol)) return false;
    return local || !(await privateHost(u.hostname));
  };
  const get = async (url, hops = 0) => {
    if (!(await allowed(url))) return null;
    if (url.startsWith('file:')) {
      try {
        const body = fs.readFileSync(fileURLToPath(url));
        return { status: 200, body, type: mimeOf('', url) };
      } catch (_) { return null; }
    }
    const res = await request.get(url, { maxRedirects: 0, failOnStatusCode: false, timeout: 30000 }).catch(() => null);
    if (!res) return null;
    const loc = res.headers().location;
    if (res.status() >= 300 && res.status() < 400 && loc && hops < 5) return get(new URL(loc, url).href, hops + 1);
    if (!res.ok()) return null;
    const body = await res.body().catch(() => null);
    return body && { status: res.status(), body, type: mimeOf(res.headers()['content-type'], url) };
  };
  const once = (url) => {
    if (!cache.has(url)) cache.set(url, get(url).catch(() => null));
    return cache.get(url);
  };
  return {
    allowed,
    text: async (url) => { const r = await once(url); return r ? r.body.toString('utf8') : null; },
    asset: async (url) => {
      const r = await once(url);
      return r && r.body.length <= maxBytes ? `data:${r.type};base64,${r.body.toString('base64')}` : null;
    },
  };
}

module.exports = { createFetcher, privateIp, privateHost };
