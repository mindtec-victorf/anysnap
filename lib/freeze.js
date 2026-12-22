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
 * Runs in the live page: scrolls the container `selector` so that `to` shows. `to` as a number is the scroll offset from
 * the top in px; as a string it is the CSS selector of the element brought to the top of the container. Without
 * selector` the container is the window when `to` is a number, and the nearest ancestor of the target that scrolls
 * vertically (else the window) when `to` is a selector. The scroll is instant, also where the page asks for smooth
 * scrolling. A selector that is not valid CSS counts as matching nothing.
 * @param {{selector?: string|null, to: number|string}} arg
 * @returns {string|null} the selector that matched nothing, or null when the page scrolled
 */
function inPageScroll({ selector, to }) {
  const find = (sel) => { try { return document.querySelector(sel); } catch (_) { return null; } };
  const box = selector ? find(selector) : null;
  if (selector && !box) return selector;
  const target = typeof to === 'string' ? find(to) : null;
  if (typeof to === 'string' && !target) return to;
  const scrolls = (el) => /auto|scroll|overlay/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight;
  let el = box;
  if (!el && target) for (let p = target.parentElement; p && p !== document.body && p !== document.documentElement && !el; p = p.parentElement) if (scrolls(p)) el = p;
  if (!el || el === document.documentElement || el === document.body) {
    window.scrollTo({ top: target ? window.scrollY + target.getBoundingClientRect().top : to, behavior: 'instant' });
    return null;
  }
  el.scrollTo({ top: target ? el.scrollTop + target.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientTop : to, behavior: 'instant' });
  return null;
}

/**
 * Runs in the live page before the capture moves anything: marks every element scrolled away from its start with
 * `data-anysnap-scroll="<top>,<left>"` (whole CSS px; the window's scroll goes on `<html>`) and every element open as a
 * popover (`:popover-open`) with `data-anysnap-popover="open"`, in the document and its open shadow roots. An open
 * `<details>` keeps its `open` attribute instead (see `inPagePrepare`).
 * @returns {{scrolled: number, popovers: number}} how many elements got each mark
 */
function inPageMark() {
  const roots = [document];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  const all = roots.flatMap((r) => Array.from(r.querySelectorAll('*')));
  const html = document.documentElement;
  const page = document.scrollingElement;
  let scrolled = 0, popovers = 0;
  const mark = (el, top, left) => {
    if (top <= 0 && left <= 0) return;
    el.setAttribute('data-anysnap-scroll', `${Math.round(top)},${Math.round(left)}`);
    scrolled++;
  };
  mark(html, window.scrollY, window.scrollX);
  for (const el of all) {
    if (el !== html && el !== page) mark(el, el.scrollTop, el.scrollLeft);
    let open = false;
    try { open = el.matches(':popover-open'); } catch (_) { open = false; }
    if (open) { el.setAttribute('data-anysnap-popover', 'open'); popovers++; }
  }
  return { scrolled, popovers };
}

/**
 * Runs in the live page, scrolled to its top: brings every animation and transition of the document to its end state with
 * `finish()`, and pauses an endless one (infinite iterations) at its start. An animation driven by the scroll (a scroll or view
 * timeline) keeps the value it has now when its element shows in the window; elsewhere it is finished too, unless that
 * would make the element more transparent. After two frames (or 100 ms) for the page's
 * finish handlers, each element still held by an animation gets the current computed value of every animated property,
 * with `animation: none` and `transition: none`, written into its `style` attribute as `!important`, so the frozen page
 * shows that state without playing anything. Animations of pseudo-elements are settled in the live page but not written.
 * The previous `style` attributes and the animations to play again are kept on `window.__anysnapLive` for `inPageRestore`;
 * other finished animations stay finished.
 * @param {boolean} [again] true for a later call, once the viewport has grown: animations driven by the scroll are left alone,
 *   and nothing is done when no other animation is running
 * @returns {Promise<number>} how many elements got their animated values written
 */
async function inPageSettle(again = false) {
  const live = window.__anysnapLive = window.__anysnapLive || { pinned: [], added: [] };
  live.paused = live.paused || [];
  const byScroll = (a) => Boolean(a.timeline) && !(a.timeline instanceof DocumentTimeline);
  const mine = () => document.getAnimations().filter((a) => !again || !byScroll(a));
  if (again && !mine().some((a) => a.playState === 'running')) return 0;
  for (const a of mine()) {
    if (byScroll(a)) {
      const el = a.effect && a.effect.target;
      const r = el && el.getBoundingClientRect();
      if (!el || (r.bottom > 0 && r.top < window.innerHeight)) continue;
      const shown = Number(getComputedStyle(el).opacity);
      try { a.finish(); } catch (_) { continue; }
      if (Number(getComputedStyle(el).opacity) < shown) a.play(); else live.paused.push(a);
      continue;
    }
    if (a.effect && a.effect.getComputedTiming().endTime === Infinity) { a.pause(); a.currentTime = 0; live.paused.push(a); continue; }
    try { a.finish(); } catch (_) { a.pause(); }
  }
  await new Promise((ok) => { setTimeout(ok, 100); requestAnimationFrame(() => requestAnimationFrame(ok)); });
  const held = new Map();
  for (const a of mine()) {
    const el = a.effect && !a.effect.pseudoElement ? a.effect.target : null;
    if (!el) continue;
    const props = held.get(el) || new Set();
    held.set(el, props);
    for (const k of a.effect.getKeyframes()) {
      for (const p of Object.keys(k)) {
        if (['offset', 'computedOffset', 'easing', 'composite'].includes(p)) continue;
        props.add(p === 'cssFloat' ? 'float' : p === 'cssOffset' ? 'offset' : p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
      }
    }
  }
  for (const [el, props] of held) {
    const cs = getComputedStyle(el);
    const values = [...props].map((p) => [p, cs.getPropertyValue(p)]);
    live.pinned.push([el, el.getAttribute('style')]);
    el.style.setProperty('animation', 'none', 'important');
    el.style.setProperty('transition', 'none', 'important');
    for (const [p, v] of values) if (v) el.style.setProperty(p, v, 'important');
  }
  return held.size;
}

/**
 * Runs in the live page before `inPagePin`: for each `<dialog>` open with `showModal()`, puts before it a `<div>` marked
 * `data-anysnap-backdrop`, fixed over the whole viewport with the background, backdrop filter and opacity computed for
 * the dialog's `::backdrop`, and raises the dialog above it, since the frozen page has no top layer. `inPagePin` then
 * pins the dialog where it shows and leaves the backdrop fixed, so it covers the page at any size.
 * The added backdrops and the previous `style` of each dialog are kept on `window.__anysnapLive` for `inPageRestore`.
 * @returns {number} how many modal dialogs got a backdrop
 */
function inPageDialogs() {
  const live = window.__anysnapLive = window.__anysnapLive || { pinned: [], added: [] };
  const modals = Array.from(document.querySelectorAll('dialog')).filter((d) => d.matches(':modal'));
  for (const d of modals) {
    const b = getComputedStyle(d, '::backdrop');
    const back = document.createElement('div');
    back.setAttribute('data-anysnap-backdrop', '');
    back.setAttribute('style', 'position:fixed;inset:0;margin:0;padding:0;border:0;z-index:2147483647');
    for (const p of ['background-color', 'background-image', 'backdrop-filter', 'opacity']) back.style.setProperty(p, b.getPropertyValue(p));
    d.before(back);
    live.added.push(back);
    live.pinned.push([d, d.getAttribute('style')]);
    d.style.setProperty('z-index', '2147483647', 'important');
  }
  return modals.length;
}

/**
 * Runs in the live page at its first viewport: pins every fixed element where it shows now, as an absolutely placed element
 * of the same border-box size, so it stays in the first screen when the viewport grows to the whole page instead of sliding to its
 * bottom. An element that spans the whole width of the window gets `left: 0; right: 0` and no width, so it follows the
 * width the frozen page is shown at; the others keep their width in px. Fixed elements that are not shown (no size) and
 * the backdrops of `inPageDialogs` are left as they are.
 * The previous `style` attribute of each pinned element is kept on `window.__anysnapLive` for `inPageRestore`.
 * @returns {number} how many elements were pinned
 */
function inPagePin() {
  const live = window.__anysnapLive = window.__anysnapLive || { pinned: [], added: [] };
  const fixed = Array.from(document.querySelectorAll('body *')).filter((el) => getComputedStyle(el).position === 'fixed' && !el.hasAttribute('data-anysnap-backdrop'))
    .map((el) => [el, el.getBoundingClientRect()]).filter(([, r]) => r.width && r.height);
  const full = document.documentElement.clientWidth;
  for (const [el, r] of fixed) {
    live.pinned.push([el, el.getAttribute('style')]);
    const s = el.style;
    s.setProperty('position', 'absolute', 'important');
    for (const k of ['right', 'bottom', 'margin', 'inset', 'transform']) s.setProperty(k, k === 'transform' ? 'none' : k === 'margin' ? '0' : 'auto', 'important');
    s.setProperty('box-sizing', 'border-box', 'important');
    s.setProperty('width', `${r.width}px`, 'important');
    s.setProperty('height', `${r.height}px`, 'important');
    s.setProperty('top', '0px', 'important');
    s.setProperty('left', '0px', 'important');
    const o = el.getBoundingClientRect();
    s.setProperty('top', `${r.top - o.top}px`, 'important');
    s.setProperty('left', `${r.left - o.left}px`, 'important');
    if (r.left > 0.5 || r.right < full - 0.5) continue;
    s.setProperty('left', '0px', 'important');
    s.setProperty('right', '0px', 'important');
    s.setProperty('width', 'auto', 'important');
    const w = el.getBoundingClientRect();
    if (Math.abs(w.left - r.left) > 0.5 || Math.abs(w.right - r.right) > 0.5) {
      s.setProperty('left', `${r.left - o.left}px`, 'important');
      s.setProperty('right', 'auto', 'important');
      s.setProperty('width', `${r.width}px`, 'important');
    }
  }
  return fixed.length;
}

/**
 * Runs in the live page, scrolled to its top, before the viewport grows: remembers on `window.__anysnapLive` how each element
 * looks, for `inPageKeepTop`, and, when the document itself scrolls, writes the viewport height units (vh, svh, lvh, dvh) of the
 * readable style rules and `style` attributes as px of the current window, so a section as tall as the window does not grow with
 * it and push the rest of the page away. `inPagePrepare` and `inPageRestore` write the units back.
 * @returns {void}
 */
function inPageTop() {
  const live = window.__anysnapLive = window.__anysnapLive || { pinned: [], added: [] };
  const looks = ['opacity', 'visibility', 'transform', 'translate', 'scale', 'rotate', 'filter', 'clip-path'];
  live.top = Array.from(document.body.querySelectorAll('*')).filter((el) => el.style).map((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const waits = cs.opacity === '0' && r.top > window.innerHeight / 2 && r.bottom > window.innerHeight + 1;
    return { el, shown: r.bottom > 0 && r.top < window.innerHeight && !waits, inline: new Map(Array.from(el.style, (p) => [p, el.style.getPropertyValue(p)])), look: new Map(looks.map((p) => [p, cs.getPropertyValue(p)])) };
  });
  live.units = [];
  if (document.documentElement.scrollHeight <= window.innerHeight + 1) return;
  const unit = window.innerHeight / 100;
  const hold = (style) => {
    const text = style.cssText;
    if (!/\d[sld]?vh\b/i.test(text)) return;
    style.cssText = text.replace(/(\d*\.?\d+)[sld]?vh\b/gi, (_, n) => `${Number(n) * unit}px`);
    live.units.push([style, text, style.cssText]);
  };
  const walk = (rules) => {
    for (const r of rules) {
      if (r instanceof CSSStyleRule) hold(r.style);
      if (r.cssRules && !(r instanceof CSSKeyframesRule)) walk(r.cssRules);
    }
  };
  const roots = [document];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  for (const root of roots) {
    for (const sheet of [...root.styleSheets, ...(root.adoptedStyleSheets || [])]) {
      try { walk(sheet.cssRules); } catch (_) { continue; }
    }
    root.querySelectorAll('[style*="vh"]').forEach((el) => hold(el.style));
  }
}

/**
 * Runs in the live page after the viewport has grown: takes back what the page's scripts wrote in `style` attributes because the
 * window grew, as a scroll effect does when nothing is left to scroll. An element that showed in the window at the top of the page
 * gets back its opacity, visibility, transform, translate, scale, rotate, filter, clip-path and custom properties of that moment (see
 * `inPageTop`), as `!important`. Any other element, and one still invisible that the bottom edge of the window cuts, gets back only its opacity and visibility, and only when it became more
 * transparent, so what the grown window revealed stays. The previous `style` attributes are kept on `window.__anysnapLive`.
 * @returns {number} how many elements were changed
 */
function inPageKeepTop() {
  const live = window.__anysnapLive;
  let changed = 0;
  for (const { el, shown, inline, look } of live.top || []) {
    if (!el.isConnected) continue;
    const names = shown ? [...look.keys(), ...[...inline.keys()].filter((p) => p.startsWith('--'))] : ['opacity', 'visibility'];
    const moved = names.filter((p) => el.style.getPropertyValue(p) !== (inline.get(p) || ''));
    if (!moved.length || (!shown && Number(getComputedStyle(el).opacity) >= Number(look.get('opacity')))) continue;
    live.pinned.push([el, el.getAttribute('style')]);
    el.style.setProperty('transition', 'none', 'important');
    for (const p of moved) el.style.setProperty(p, inline.get(p) || look.get(p), 'important');
    changed++;
  }
  delete live.top;
  return changed;
}

/**
 * Runs in the live page before `inPagePrepare`: puts each HTML link that sits inside another link, which only a script can
 * build, in an `<applet>` with `display: contents`. When the frozen page is read, the HTML parser closes the outer link at an
 * inner one, unless one of the elements it treats as a boundary is between them; `<applet>` is one, and browsers give it no
 * behaviour. A link that already has a boundary up to its outer link (a table cell, say) is left as it is. An element beside or
 * inside a wrapped link whose computed style changes, because a selector counted on the link being a child or a sibling,
 * gets the previous values written in its `style` attribute as `!important`: first every property but sizes and offsets, then
 * the sizes and offsets that still differ. The wrappers and the previous `style` attributes are kept on
 * `window.__anysnapLive` for `inPageRestore`.
 * @returns {number} how many links were wrapped
 */
function inPageNest() {
  const live = window.__anysnapLive = window.__anysnapLive || { pinned: [], added: [] };
  live.wrapped = live.wrapped || [];
  const roots = [document];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  const splits = (a) => { const up = a.parentElement.closest('a,applet,caption,marquee,object,td,template,th'); return up instanceof HTMLAnchorElement; };
  const inner = roots.flatMap((r) => Array.from(r.querySelectorAll('a a'))).filter((a) => a instanceof HTMLAnchorElement && splits(a));
  if (!inner.length) return 0;
  const near = [...new Set(inner.flatMap((a) => Array.from(a.parentElement.querySelectorAll('*'))))];
  const read = (el) => { const cs = getComputedStyle(el); return new Map(Array.from(cs, (p) => [p, cs.getPropertyValue(p)])); };
  const before = near.map(read);
  for (const a of inner) {
    const box = document.createElement('applet');
    box.style.setProperty('display', 'contents', 'important');
    a.before(box);
    box.append(a);
    live.wrapped.push(box);
  }
  const held = new Set();
  for (const sized of [false, true]) {
    const changes = near.map((el, i) => { const now = read(el); return [...before[i]].filter(([p, v]) => now.get(p) !== v && (sized || !/^(width|height|inline-size|block-size|top|right|bottom|left|inset-.*|.*-origin)$/.test(p))); });
    changes.forEach((list, i) => {
      if (!list.length) return;
      const el = near[i];
      if (!held.has(el)) live.pinned.push([el, el.getAttribute('style')]);
      held.add(el);
      el.style.setProperty('transition', 'none', 'important');
      for (const [p, v] of list) el.style.setProperty(p, v, 'important');
    });
  }
  return inner.length;
}

/**
 * Runs in the live page after a capture: puts back the `style` attribute of each element `inPagePin` or `inPageNest` pinned,
 * takes the links out of the wrappers of `inPageNest`, writes back the viewport units of `inPageTop`, removes the
 * `<style>` elements `inPagePrepare` added for adopted stylesheets and every `data-anysnap-*` attribute, in the document,
 * its open shadow roots and its same-origin frames. Form values mirrored into attributes stay: they match the live state.
 * @returns {void}
 */
function inPageRestore() {
  const restore = (win) => {
    const live = win.__anysnapLive;
    if (live) {
      for (const [el, style] of live.pinned.reverse()) { if (style == null) el.removeAttribute('style'); else el.setAttribute('style', style); }
      for (const [style, text, held] of live.units || []) if (style.cssText === held) style.cssText = text;
      for (const a of live.paused || []) a.play();
      for (const el of live.wrapped || []) el.replaceWith(...el.childNodes);
      for (const el of live.added) el.remove();
      delete win.__anysnapLive;
    }
    const roots = [win.document];
    for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
    for (const el of roots.flatMap((r) => Array.from(r.querySelectorAll('*')))) {
      for (const a of Array.from(el.attributes)) if (a.name.startsWith('data-anysnap-')) el.removeAttribute(a.name);
    }
    for (const f of Array.from(win.document.querySelectorAll('iframe,frame'))) {
      try { if (f.contentWindow && f.contentWindow.document) restore(f.contentWindow); } catch (_) { continue; }
    }
  };
  restore(window);
}

/**
 * Runs in the live page: writes back the viewport units `inPageTop` held, once sizes are read, records live state as markup (form values, canvas pixels unless a WebGL picture was already taken, chosen image sources, CSSOM and adopted styles) and serializes the page with its open shadow roots as declarative shadow DOM.
 * @returns {{markup: string, title: string, base: string, userAgent: string}}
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
    if (el.hasAttribute('data-anysnap-canvas')) continue;
    try { el.setAttribute('data-anysnap-canvas', el.toDataURL('image/png')); } catch (_) { continue; }
  }
  for (const el of all('img')) {
    if (el.currentSrc) el.setAttribute('data-anysnap-src', el.currentSrc);
    const r = el.getBoundingClientRect();
    if (r.width && r.height) el.setAttribute('data-anysnap-box', String(Math.ceil(Math.max(r.width, r.height))));
  }
  const live = window.__anysnapLive || {};
  live.units = (live.units || []).filter(([style, text, held]) => {
    if (style.cssText !== held) return true;
    style.cssText = text;
    return false;
  });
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
    (window.__anysnapLive = window.__anysnapLive || { pinned: [], added: [] }).added.push(st);
  }
  const html = document.documentElement;
  const attrs = Array.from(html.attributes, (a) => ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
  const markup = `<!doctype html><html${attrs}>${html.getHTML({ serializableShadowRoots: true, shadowRoots: roots.slice(1) })}</html>`;
  return { markup, title: document.title, base: document.baseURI, userAgent: navigator.userAgent };
}

/**
 * Runs in the scriptless page on `window.__anysnapDoc` and lists the absolute addresses, without the hash, of the SVG files that `<use>` elements point into (`<use href="sprite.svg#id">`), each once.
 * @param {{base: string}} arg base URL of the original page
 * @returns {string[]} sprite file addresses
 */
function inPageSprites({ base }) {
  const doc = window.__anysnapDoc;
  const roots = [doc];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  const out = new Set();
  for (const u of roots.flatMap((r) => Array.from(r.querySelectorAll('use')))) {
    const ref = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
    if (!ref || ref.startsWith('#') || !ref.includes('#')) continue;
    try { out.add(new URL(ref.split('#')[0], base).href); } catch (_) { continue; }
  }
  return [...out];
}

/**
 * Runs in the scriptless page on `window.__anysnapDoc`: removes scripts, handlers, comments and preloads, draws each SVG `<use>` of an element of the same page, or of an element of a sprite file in `sprites` (its scripts left out), in its place (a symbol becomes a nested `<svg>` with its viewBox, any other element a translated copy without its id), turns each canvas into an image of its pixels, or into a looping muted video when a clip was recorded for it (with the image as poster), makes links absolute and lists the stylesheets, style attributes and media whose assets Node inlines (media already given as a data URI are listed too, so they can be shrunk). Nothing is fetched here.
 * @param {{base: string, sprites?: Object<string, string|null>}} arg base URL of the original page and the SVG text of each sprite file, by the address `inPageSprites` gave
 * @returns {{styles: {href?: string, text?: string, head: boolean, media: string}[], attrs: string[], media: string[], boxes: number[]}} `head` marks the stylesheets placed directly in the document head and `media` is their media attribute; `boxes` gives, per media entry, the longest side in CSS px it was shown at (0 when unknown)
 */
function inPageFreeze({ base, sprites = {} }) {
  const doc = window.__anysnapDoc;
  const roots = [doc];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  const all = (sel) => roots.flatMap((r) => Array.from(r.querySelectorAll(sel)));
  const abs = (u) => { try { return new URL(u, base).href; } catch (_) { return u; } };
  all('script,noscript,link[rel~=modulepreload],link[rel~=preload],link[rel~=prefetch],link[rel~=dns-prefetch],link[rel~=preconnect],base,meta[http-equiv],meta[charset]').forEach((n) => n.remove());
  for (const root of roots) {
    const walker = doc.createTreeWalker(root === doc ? doc.documentElement : root, NodeFilter.SHOW_COMMENT);
    const dead = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) dead.push(n);
    dead.forEach((n) => n.remove());
  }
  const SVG = 'http://www.w3.org/2000/svg';
  const files = {};
  const external = (ref) => {
    let u;
    try { u = new URL(ref.split('#')[0], base).href; } catch (_) { return null; }
    if (!(u in files)) {
      const text = sprites[u];
      const svg = text ? new DOMParser().parseFromString(text, 'image/svg+xml') : null;
      if (svg) svg.querySelectorAll('script,foreignObject').forEach((n) => n.remove());
      files[u] = svg && !svg.querySelector('parsererror') ? svg : null;
    }
    const el = files[u] && files[u].getElementById(ref.split('#')[1]);
    return el ? doc.importNode(el, true) : null;
  };
  for (const root of roots) {
    for (const u of Array.from(root.querySelectorAll('use'))) {
      const ref = u.getAttribute('href') || u.getAttribute('xlink:href') || '';
      const target = ref.startsWith('#') ? root.getElementById(ref.slice(1)) : ref.includes('#') ? external(ref) : null;
      if (!target || target.contains(u)) continue;
      const x = u.getAttribute('x') || '0', y = u.getAttribute('y') || '0';
      let out;
      if (target.localName === 'symbol') {
        out = doc.createElementNS(SVG, 'svg');
        for (const a of ['viewBox', 'preserveAspectRatio']) if (target.hasAttribute(a)) out.setAttribute(a, target.getAttribute(a));
        out.setAttribute('x', x);
        out.setAttribute('y', y);
        out.setAttribute('width', u.getAttribute('width') || '100%');
        out.setAttribute('height', u.getAttribute('height') || '100%');
        out.append(...Array.from(target.childNodes, (c) => c.cloneNode(true)));
      } else {
        out = doc.createElementNS(SVG, 'g');
        out.setAttribute('transform', `translate(${x} ${y})`);
        const copy = target.cloneNode(true);
        copy.removeAttribute('id');
        out.append(copy);
      }
      for (const a of Array.from(u.attributes)) {
        if (!['href', 'xlink:href', 'x', 'y', 'width', 'height'].includes(a.name) && !out.hasAttribute(a.name)) out.setAttribute(a.name, a.value);
      }
      u.replaceWith(out);
    }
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
    const clip = c.getAttribute('data-anysnap-video');
    c.removeAttribute('data-anysnap-video');
    if (!data && !clip) continue;
    const img = doc.createElement(clip ? 'video' : 'img');
    for (const a of Array.from(c.attributes)) if (!['width', 'height'].includes(a.name)) img.setAttribute(a.name, a.value);
    if (clip) {
      img.setAttribute('src', clip);
      if (data) img.setAttribute('poster', data);
      for (const a of ['autoplay', 'loop', 'muted', 'playsinline']) img.setAttribute(a, '');
    } else img.setAttribute('src', data);
    img.setAttribute(clip ? 'aria-label' : 'alt', c.getAttribute('aria-label') || '');
    img.setAttribute('style', `${c.getAttribute('style') || ''};width:${w}px;height:${h}px`.replace(/^;/, ''));
    c.replaceWith(img);
  }
  all('picture > source').forEach((n) => n.remove());
  for (const el of all('img')) {
    const chosen = el.getAttribute('data-anysnap-src');
    if (chosen) el.setAttribute('src', chosen);
    ['srcset', 'sizes', 'loading', 'data-anysnap-src'].forEach((a) => el.removeAttribute(a));
  }
  for (const n of all('[href],[src],[action],[poster],[xlink\\:href]')) {
    for (const attr of ['href', 'src', 'action', 'poster', 'xlink:href']) {
      const v = n.getAttribute(attr);
      if (v != null && !/^(data:|#|mailto:|tel:|blob:|about:)/i.test(v)) n.setAttribute(attr, abs(v));
    }
  }
  const styleEls = all('link[rel~=stylesheet][href], style');
  const attrEls = all('[style*="url("]');
  const media = [['img', 'src'], ['video', 'poster'], ['image', 'href'], ['image', 'xlink:href'], ['input[type=image]', 'src'], ['link[rel~=icon]', 'href']]
    .flatMap(([sel, attr]) => all(sel).filter((el) => el.getAttribute(attr)).map((el) => [el, attr]));
  window.__anysnapFreeze = { styleEls, attrEls, media };
  return {
    styles: styleEls.map((el) => Object.assign(el.tagName === 'LINK' ? { href: el.getAttribute('href') } : { text: el.textContent },
      { head: el.parentNode === doc.head, media: el.getAttribute('media') || '' })),
    attrs: attrEls.map((el) => el.getAttribute('style')),
    media: media.map(([el, attr]) => el.getAttribute(attr)),
    boxes: media.map(([el]) => Number(el.getAttribute('data-anysnap-box')) || 0),
  };
}

/**
 * Runs in the scriptless page: writes the inlined stylesheets, style attributes and media addresses that Node prepared, then serializes the HTML document with declarative shadow DOM. Each
 * `{i, href}` of `shared` replaces the stylesheet at index `i` with a `<link rel="stylesheet">` to `href`, keeping its media list.
 * @param {{styles: (string|null)[], attrs: string[], media: (string|null)[], shared?: {i: number, href: string}[]}} inlined null keeps the absolute URL
 * @returns {string}
 */
function inPageFinish({ styles, attrs, media, shared }) {
  const doc = window.__anysnapDoc;
  const { styleEls, attrEls, media: mediaEls } = window.__anysnapFreeze;
  const moved = new Set((shared || []).map((s) => s.i));
  for (const { i, href } of shared || []) {
    const link = doc.createElement('link');
    link.setAttribute('rel', 'stylesheet');
    link.setAttribute('href', href);
    if (styleEls[i].getAttribute('media')) link.setAttribute('media', styleEls[i].getAttribute('media'));
    styleEls[i].replaceWith(link);
  }
  styleEls.forEach((el, i) => {
    if (styles[i] == null || moved.has(i)) return;
    if (el.tagName !== 'LINK') { el.textContent = styles[i]; return; }
    const style = doc.createElement('style');
    if (el.getAttribute('media')) style.setAttribute('media', el.getAttribute('media'));
    style.textContent = styles[i];
    el.replaceWith(style);
  });
  attrEls.forEach((el, i) => el.setAttribute('style', attrs[i]));
  mediaEls.forEach(([el, attr], i) => { if (media[i]) el.setAttribute(attr, media[i]); });
  mediaEls.forEach(([el]) => el.removeAttribute('data-anysnap-box'));
  const roots = [doc];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  const meta = doc.createElement('meta');
  meta.setAttribute('charset', 'utf-8');
  (doc.head || doc.documentElement).prepend(meta);
  const html = doc.documentElement;
  const attrsOf = Array.from(html.attributes, (a) => ` ${a.name}="${a.value.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`).join('');
  return `<!doctype html>\n<html${attrsOf}>${html.getHTML({ serializableShadowRoots: true, shadowRoots: roots.slice(1) })}</html>\n`;
}

module.exports = { inPageMeasure, inPageScroll, inPageMark, inPageSettle, inPageTop, inPageKeepTop, inPageDialogs, inPagePin, inPageNest, inPageRestore, inPagePrepare, inPageSprites, inPageFreeze, inPageFinish };
