'use strict';

/**
 * Runs in the page: how tall the document is and how much content inner scroll areas hide.
 * @returns {{doc: number, extra: number}}
 */
function inPageMeasure() {
  let extra = 0;
  for (const el of document.querySelectorAll('*')) {
    const oy = getComputedStyle(el).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) extra = Math.max(extra, el.scrollHeight - el.clientHeight);
  }
  return { doc: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0), extra };
}

/**
 * Runs in the page: records live state as markup (form values, canvas pixels, chosen image sources, CSSOM and adopted styles), then parses the page with its open shadow roots as declarative shadow DOM into `window.__anysnapDoc`, a script-free copy.
 * @returns {string} the page title
 */
function inPagePrepare() {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  const all = (sel) => roots.flatMap((r) => Array.from(r.querySelectorAll(sel)));
  for (const el of all('input')) {
    if (el.type === 'checkbox' || el.type === 'radio') el.toggleAttribute('checked', el.checked);
    else if (el.type === 'password') el.removeAttribute('value');
    else if (el.type !== 'file') el.setAttribute('value', el.value);
  }
  for (const el of all('textarea')) el.textContent = el.value;
  for (const el of all('option')) el.toggleAttribute('selected', el.selected);
  for (const el of all('details')) el.toggleAttribute('open', el.open);
  for (const el of all('canvas')) {
    const r = el.getBoundingClientRect();
    el.setAttribute('data-anysnap-size', `${r.width}x${r.height}`);
    try { el.setAttribute('data-anysnap-canvas', el.toDataURL('image/png')); } catch (_) { continue; }
  }
  for (const el of all('img')) if (el.currentSrc) el.setAttribute('data-anysnap-src', el.currentSrc);
  for (const el of all('style')) {
    try {
      const rules = Array.from(el.sheet.cssRules, (r) => r.cssText).join('\n');
      if (rules) el.textContent = rules;
    } catch (_) { continue; }
  }
  for (const root of roots) {
    const sheets = root.adoptedStyleSheets || [];
    if (!sheets.length) continue;
    const st = document.createElement('style');
    st.textContent = sheets.map((s) => Array.from(s.cssRules, (r) => r.cssText).join('\n')).join('\n');
    if (root === document) document.head.append(st); else root.prepend(st);
  }
  const html = document.documentElement;
  const attrs = Array.from(html.attributes, (a) => ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
  const markup = `<!doctype html><html${attrs}>${html.getHTML({ serializableShadowRoots: true, shadowRoots: roots.slice(1) })}</html>`;
  window.__anysnapDoc = Document.parseHTMLUnsafe(markup);
  return document.title;
}

/**
 * Runs in the page on `window.__anysnapDoc`: removes scripts and handlers, inlines stylesheets, fonts and images as data URIs through the `__anysnapAsset` and `__anysnapText` bindings, turns canvases into images and serializes one self-contained HTML document.
 * @param {{token: string}} arg the binding token
 * @returns {Promise<string>}
 */
async function inPageFreeze({ token }) {
  const doc = window.__anysnapDoc;
  const base = document.baseURI;
  const roots = [doc];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  const all = (sel) => roots.flatMap((r) => Array.from(r.querySelectorAll(sel)));
  const abs = (u) => { try { return new URL(u, base).href; } catch (_) { return u; } };
  const cache = new Map();
  const toData = (u) => {
    if (!cache.has(u)) {
      cache.set(u, (async () => {
        if (!u.startsWith('blob:')) return (await window.__anysnapAsset(token, u)) || u;
        try {
          const b = await (await fetch(u)).blob();
          return await new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(b); });
        } catch (_) { return u; }
      })());
    }
    return cache.get(u);
  };
  const preferWoff2 = (css) => css.replace(/@font-face\s*{[^}]*}/g, (face) => face.replace(/src\s*:([^;}]*)/g, (whole, list) => {
    const w2 = list.split(/,(?![^(]*\))/).find((p) => /format\(\s*["']?woff2/i.test(p));
    return w2 ? 'src:' + w2.trim() : whole;
  }));
  const inlineCss = async (css, from, depth) => {
    css = preferWoff2(css);
    for (const m of [...css.matchAll(/@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/g)]) {
      let inner = '';
      if (depth < 5) {
        const href = new URL(m[1], from).href;
        const text = await window.__anysnapText(token, href);
        if (text != null) inner = await inlineCss(text, href, depth + 1);
        else inner = m[0];
      }
      const media = m[2].trim();
      css = css.split(m[0]).join(media && !/^(layer|supports)/.test(media) && inner !== m[0] ? `@media ${media}{${inner}}` : inner);
    }
    const urls = [...new Set([...css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/g)].map((m) => m[0]))];
    await Promise.all(urls.map(async (whole) => {
      const raw = whole.replace(/^url\(\s*["']?|["']?\s*\)$/g, '');
      if (/^(data:|#|about:)/.test(raw) || !raw) return;
      css = css.split(whole).join(`url("${await toData(new URL(raw, from).href)}")`);
    }));
    return css;
  };
  all('script,noscript,link[rel~=modulepreload],link[rel~=preload],link[rel~=prefetch],link[rel~=dns-prefetch],link[rel~=preconnect],base,meta[http-equiv],meta[charset]').forEach((n) => n.remove());
  for (const root of roots) {
    const walker = doc.createTreeWalker(root === doc ? doc.documentElement : root, NodeFilter.SHOW_COMMENT);
    const dead = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) dead.push(n);
    dead.forEach((n) => n.remove());
  }
  for (const n of all('*')) {
    for (const a of Array.from(n.attributes)) {
      if (/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) n.removeAttribute(a.name);
    }
  }
  for (const c of all('canvas')) {
    const data = c.getAttribute('data-anysnap-canvas');
    const [w, h] = (c.getAttribute('data-anysnap-size') || '0x0').split('x');
    c.removeAttribute('data-anysnap-canvas');
    c.removeAttribute('data-anysnap-size');
    if (!data) continue;
    const img = doc.createElement('img');
    for (const a of Array.from(c.attributes)) if (!['width', 'height'].includes(a.name)) img.setAttribute(a.name, a.value);
    img.setAttribute('src', data);
    img.setAttribute('alt', c.getAttribute('aria-label') || '');
    img.setAttribute('style', `${c.getAttribute('style') || ''};width:${w}px;height:${h}px`.replace(/^;/, ''));
    c.replaceWith(img);
  }
  await Promise.all(all('link[rel~=stylesheet][href]').map(async (link) => {
    const href = abs(link.getAttribute('href'));
    const text = await window.__anysnapText(token, href);
    if (text == null) { link.setAttribute('href', href); return; }
    const style = doc.createElement('style');
    if (link.getAttribute('media')) style.setAttribute('media', link.getAttribute('media'));
    style.textContent = await inlineCss(text, href, 0);
    link.replaceWith(style);
  }));
  await Promise.all(all('style').map(async (s) => { s.textContent = await inlineCss(s.textContent, base, 0); }));
  await Promise.all(all('[style*="url("]').map(async (n) => { n.setAttribute('style', await inlineCss(n.getAttribute('style'), base, 0)); }));
  all('picture > source').forEach((n) => n.remove());
  const media = [['img', 'src'], ['video', 'poster'], ['image', 'href'], ['image', 'xlink:href'], ['input[type=image]', 'src'], ['link[rel~=icon]', 'href']];
  await Promise.all(media.flatMap(([sel, attr]) => all(sel).map(async (el) => {
    const v = (attr === 'src' && el.getAttribute('data-anysnap-src')) || el.getAttribute(attr);
    el.removeAttribute('data-anysnap-src');
    if (el.tagName === 'IMG') ['srcset', 'sizes', 'loading'].forEach((a) => el.removeAttribute(a));
    if (v && !v.startsWith('data:')) el.setAttribute(attr, await toData(abs(v)));
  })));
  for (const n of all('[href],[src],[action],[poster],[xlink\\:href]')) {
    for (const attr of ['href', 'src', 'action', 'poster', 'xlink:href']) {
      const v = n.getAttribute(attr);
      if (v != null && !/^(data:|#|mailto:|tel:|blob:|about:)/i.test(v)) n.setAttribute(attr, abs(v));
    }
  }
  const head = doc.head || doc.documentElement;
  const meta = doc.createElement('meta');
  meta.setAttribute('charset', 'utf-8');
  head.prepend(meta);
  const html = doc.documentElement;
  const attrs = Array.from(html.attributes, (a) => ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
  return `<!doctype html>\n<html${attrs}>${html.getHTML({ serializableShadowRoots: true, shadowRoots: roots.slice(1) })}</html>\n`;
}

module.exports = { inPageMeasure, inPagePrepare, inPageFreeze };
