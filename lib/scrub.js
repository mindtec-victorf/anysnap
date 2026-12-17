'use strict';
const { findPii, PII_TYPES, NAME_HEADER, USER_SELECTORS } = require('./detect');
const { fake } = require('./fakes');

const LABELS = 'h1,h2,h3,h4,h5,h6,label,button,nav,th,thead,legend,summary,[role=button],title,option';
const SKIP_ATTRS = ['style', 'class', 'id', 'placeholder', 'd', 'points', 'viewBox', 'transform', 'xmlns', 'xmlns:xlink', 'shadowrootmode', 'data-anysnap-canvas', 'data-anysnap-video', 'data-anysnap-size', 'data-anysnap-src', 'data-anysnap-box', 'data-anysnap-frame', 'data-anysnap-scroll', 'data-anysnap-popover'];

/**
 * Runs in the page on `window.__anysnapDoc`: lists every text node (open shadow roots included) and attribute value with its context, and keeps them for `inPageApply`.
 * Text beside a logout link or avatar counts as the signed-in user, except a screen title: an h1, h2 or `role=heading`, the page title, or the label of the current menu item (`aria-current`).
 * @param {{nameHeader: string, users: string[], labels: string, skip: string[]}} arg
 * @returns {{text: string, ctx: 'name'|'user'|'label'|'input'|'cell'|'free'|'attr'}[]}
 */
function inPageCollect({ nameHeader, users, labels, skip }) {
  const doc = window.__anysnapDoc;
  const roots = [doc];
  for (let i = 0; i < roots.length; i++) roots[i].querySelectorAll('*').forEach((x) => { if (x.shadowRoot) roots.push(x.shadowRoot); });
  const all = (sel) => roots.flatMap((r) => Array.from(r.querySelectorAll(sel)));
  const nameCells = new Set();
  const re = new RegExp(nameHeader, 'i');
  for (const table of all('table')) {
    const heads = Array.from(table.querySelectorAll('thead th, tr:first-child th'));
    heads.forEach((th, col) => {
      if (!re.test(th.textContent.trim())) return;
      for (const row of table.querySelectorAll('tbody tr')) if (row.children[col]) nameCells.add(row.children[col]);
    });
  }
  const userEls = new Set();
  for (const sel of users) { try { all(sel).forEach((e) => userEls.add(e)); } catch (_) { continue; } }
  const exits = /log-?out|sign-?out|logoff|sair|exit/i;
  const exitText = /^(sair|logout|log out|sign out|signout|log off|exit)$/i;
  const titles = new Set([doc.title, ...all('[aria-current]:not([aria-current=false])').map((e) => e.textContent)].map((t) => t.trim()).filter(Boolean));
  const isTitle = (e) => !!e.closest('h1,h2,[role=heading]') || titles.has(e.textContent.trim());
  const anchors = [];
  for (const bar of all('header, nav, [role=banner]')) {
    for (const el of bar.querySelectorAll('a, button, form, [class*=avatar i], img[alt*=avatar i]')) {
      const isExit = (el.tagName === 'A' && exits.test(el.getAttribute('href') || '')) || (el.tagName === 'FORM' && exits.test(el.getAttribute('action') || ''))
        || (/^(A|BUTTON)$/.test(el.tagName) && exitText.test(el.textContent.trim()));
      const isAvatar = /avatar/i.test(el.getAttribute('class') || '') || /avatar/i.test(el.getAttribute('alt') || '');
      if (isAvatar) userEls.add(el);
      if (isExit || isAvatar) anchors.push([bar, el]);
    }
  }
  const linkOut = (e, stop) => { for (let x = e; x && x !== stop; x = x.parentElement) if (x.tagName === 'A' && !/^(#|javascript:|$)/i.test(x.getAttribute('href') || '')) return true; return false; };
  for (const [bar, anchor] of anchors) {
    for (let up = anchor.parentElement, level = 0; up && level < 4; up = up.parentElement, level++) {
      const walker = doc.createTreeWalker(up, NodeFilter.SHOW_TEXT);
      const found = [];
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.data.trim() || anchor.contains(n) || linkOut(n.parentElement, up) || isTitle(n.parentElement)) continue;
        found.push(n.parentElement);
      }
      if (found.length) {
        if (found.length <= 4 && found.reduce((k, e) => k + e.textContent.trim().length, 0) <= 80) found.forEach((e) => userEls.add(e));
        break;
      }
      if (up === bar) break;
    }
  }
  const inUser = (e) => { for (let x = e; x; x = x.parentElement) if (userEls.has(x)) return true; return false; };
  const context = (e) => {
    const cell = e.closest('td,th');
    if (cell && nameCells.has(cell)) return 'name';
    if (inUser(e)) return 'user';
    if (e.closest(labels)) return 'label';
    if (e.closest('textarea')) return 'input';
    if (e.closest('td')) return 'cell';
    return 'free';
  };
  const keep = [];
  const out = [];
  for (const root of roots) {
    const walker = doc.createTreeWalker(root === doc ? doc.documentElement : root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (!p || ['SCRIPT', 'STYLE'].includes(p.tagName) || !n.data.trim()) continue;
      keep.push({ node: n });
      out.push({ text: n.data, ctx: context(p) });
    }
  }
  const textual = /^(text|email|tel|number|search|url|date|datetime-local|month|week|time|hidden|)$/;
  for (const el of all('*')) {
    for (const a of Array.from(el.attributes)) {
      const v = a.value;
      if (skip.includes(a.name) || !v.trim() || v.startsWith('data:') || v.length > 4000) continue;
      const input = el.tagName === 'INPUT' && a.name === 'value' && textual.test((el.getAttribute('type') || '').toLowerCase());
      keep.push({ el, name: a.name });
      out.push({ text: v, ctx: input ? 'input' : 'attr' });
    }
  }
  window.__anysnapTargets = keep;
  return out;
}

/**
 * Runs in the page: writes the new texts into the targets `inPageCollect` kept.
 * @param {[number, string][]} edits
 * @returns {number}
 */
function inPageApply(edits) {
  const t = window.__anysnapTargets;
  for (const [i, text] of edits) {
    if (t[i].node) t[i].node.data = text;
    else t[i].el.setAttribute(t[i].name, text);
  }
  return edits.length;
}

/** Arguments `inPageCollect` needs. */
const collectArgs = () => ({ nameHeader: NAME_HEADER, users: USER_SELECTORS, labels: LABELS, skip: SKIP_ATTRS });

/** Counter object with every report type at zero. */
const zero = () => Object.fromEntries([...PII_TYPES, 'data'].map((k) => [k, 0]));

const INITIALS = /^\p{Lu}{1,3}$/u;
const CONNECTORS = /^(da|de|do|das|dos|e|del|van|von)$/i;

/** True when `s` reads like a person's name shown for the signed-in user. */
const looksLikeName = (s) => /^\p{L}[\p{L} .'-]{1,58}$/u.test(s) && !INITIALS.test(s) && !findPii(s).length;

/**
 * The initials an avatar shows for a name: first and last word, and first, second and last when there are three or more.
 * @param {string} name
 * @returns {string[]}
 */
function initialsOf(name) {
  const w = name.split(/\s+/).filter((x) => x && !CONNECTORS.test(x)).map((x) => x[0].toUpperCase());
  if (w.length < 2) return [];
  return w.length > 2 ? [w[0] + w[w.length - 1], w[0] + w[1] + w[w.length - 1]] : [w[0] + w[1]];
}

/** Finds whole-word occurrences of known real names in `text`, longest first, without overlapping `taken`. */
function nameSpans(text, names, taken) {
  const spans = [];
  const free = (s, e) => [...taken, ...spans].every((h) => e <= h.start || s >= h.end);
  for (const name of [...names.keys()].sort((a, b) => b.length - a.length)) {
    for (let at = text.indexOf(name); at !== -1; at = text.indexOf(name, at + name.length)) {
      const end = at + name.length;
      const edge = (c) => !c || !/[\p{L}\p{N}]/u.test(c);
      if (edge(text[at - 1]) && edge(text[end]) && free(at, end)) spans.push({ type: 'name', start: at, end, value: name });
    }
  }
  return spans;
}

/**
 * Decides every replacement for the collected targets. Pure: the same targets, mode and seed give the same edits.
 * @param {{text: string, ctx: string}[]} targets
 * @param {{mode: 'pii'|'all', seed: string}} opts
 * @returns {{edits: [number, string][], counts: Record<string, number>, originals: Map<string, string>, fakes: Set<string>}}
 */
function plan(targets, { mode, seed }) {
  const counts = zero();
  const originals = new Map();
  const fakes = new Set();
  const names = new Map();
  for (const { text, ctx } of targets) {
    const s = text.trim();
    if ((ctx === 'name' && /\p{L}/u.test(s) && !INITIALS.test(s) && !findPii(s).length) || (ctx === 'user' && looksLikeName(s))) {
      if (!names.has(s)) names.set(s, fake('name', s, seed));
    }
  }
  const initials = new Map();
  for (const [real, fk] of names) {
    const ri = initialsOf(real), fi = initialsOf(fk);
    ri.forEach((r, k) => { if (!initials.has(r) && fi[k]) initials.set(r, fi[k]); });
  }
  const codes = new Map();
  for (const { text, ctx } of targets) {
    const s = text.trim();
    if (ctx === 'user' && /^[\p{L}\p{N}.\/-]{1,16}$/u.test(s) && /\d/.test(s) && !codes.has(s)) codes.set(s, fake('number', s, seed));
  }
  const edits = [];
  targets.forEach(({ text, ctx }, i) => {
    const s = text.trim();
    if (codes.has(s)) {
      const f = codes.get(s);
      if (f !== s) { edits.push([i, text.replace(s, f)]); counts.data++; fakes.add(f); }
      return;
    }
    if (INITIALS.test(s) && (initials.has(s) || ctx === 'user' || ctx === 'name')) {
      const f = initials.get(s) || fake('name', s, seed);
      if (f !== s) { edits.push([i, text.replace(s, f)]); counts.name++; fakes.add(f); }
      return;
    }
    const pii = findPii(text);
    const spans = [...pii, ...nameSpans(text, new Map([...names].filter(([n]) => n.length >= 3 || n === s)), pii)].sort((a, b) => a.start - b.start);
    const whole = mode === 'all' && (ctx === 'cell' || ctx === 'input');
    const numbers = (mode === 'all' && ctx === 'free') || ctx === 'user';
    let out = '', last = 0;
    const gap = (g) => {
      if (!(whole || numbers) || !/[\p{L}\p{N}]/u.test(g)) return g;
      if (numbers && !/\d/.test(g)) return g;
      const f = fake(whole ? 'data' : 'number', g, seed);
      if (f !== g) { counts.data++; fakes.add(f); }
      return f;
    };
    for (const h of spans) {
      const f = h.type === 'name' ? names.get(h.value) : fake(h.type, h.value, seed);
      out += gap(text.slice(last, h.start)) + f;
      last = h.end;
      counts[h.type]++;
      originals.set(h.value, h.type);
      fakes.add(f);
    }
    out += gap(text.slice(last));
    if (out !== text) edits.push([i, out]);
  });
  return { edits, counts, originals, fakes };
}

/**
 * Safety net: counts personal data left in the final page, by type, never by value.
 * @param {{text: string}[]} targets texts and attributes of the final page
 * @param {string} html the final page
 * @param {{originals: Map<string, string>, fakes: Set<string>}} planned
 * @returns {Record<string, number>} empty when nothing is left
 */
function residual(targets, html, { originals, fakes }) {
  const found = {};
  const add = (type) => { found[type] = (found[type] || 0) + 1; };
  for (const { text } of targets) for (const h of findPii(text)) if (!fakes.has(h.value)) add(h.type);
  for (const [value, type] of originals) if (value.length >= 6 && !fakes.has(value) && html.includes(value)) add(type);
  return found;
}

module.exports = { inPageCollect, inPageApply, collectArgs, plan, residual, zero };
