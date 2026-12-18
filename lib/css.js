'use strict';

const IMPORT = /@import\s+(?:url\(\s*)?["']?([^"')\s;]+)["']?\s*\)?\s*([^;]*);/g;
const URL_FN = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"\s]+))\s*\)/g;

/**
 * Keeps only the woff2 entry of each @font-face src list that has one.
 * @param {string} css
 * @returns {string}
 */
function preferWoff2(css) {
  return css.replace(/@font-face\s*{[^}]*}/g, (face) => face.replace(/src\s*:([^;}]*)/g, (whole, list) => {
    const w2 = list.split(/,(?![^(]*\))/).find((p) => /format\(\s*["']?woff2/i.test(p));
    return w2 ? 'src:' + w2.trim() : whole;
  }));
}

/**
 * Inlines nested @import rules (kept inside @media when they had a media list) and every url() as what the fetcher's `keep` makes
 * of its data URI (the data URI itself when the fetcher has no `keep`); a url() that cannot be fetched becomes absolute.
 * @param {string} css
 * @param {string} base URL the stylesheet came from
 * @param {{text: (url: string) => Promise<string|null>, asset: (url: string) => Promise<string|null>, keep?: (uri: string) => string}} fetcher
 * @param {number} [depth]
 * @returns {Promise<string>}
 */
async function inlineCss(css, base, fetcher, depth = 0) {
  css = preferWoff2(css);
  for (const m of [...css.matchAll(IMPORT)]) {
    let href;
    try { href = new URL(m[1], base).href; } catch (_) { continue; }
    const text = depth < 5 ? await fetcher.text(href) : null;
    const media = m[2].trim();
    let inner = text == null ? `@import url("${href}")${media ? ' ' + media : ''};` : await inlineCss(text, href, fetcher, depth + 1);
    if (text != null && media && !/^(layer|supports)/.test(media)) inner = `@media ${media}{${inner}}`;
    css = css.split(m[0]).join(inner);
  }
  const found = [...new Set([...css.matchAll(URL_FN)].map((m) => m[0]))];
  const done = await Promise.all(found.map(async (whole) => {
    const raw = whole.replace(/^url\(\s*["']?|["']?\s*\)$/g, '');
    if (!raw || /^(data:|#|about:)/.test(raw)) return [whole, whole];
    let href;
    try { href = new URL(raw, base).href; } catch (_) { return [whole, whole]; }
    const data = await fetcher.asset(href);
    return [whole, `url("${data ? (fetcher.keep ? fetcher.keep(data) : data) : href}")`];
  }));
  for (const [whole, next] of done) css = css.split(whole).join(next);
  return css;
}

module.exports = { preferWoff2, inlineCss };
