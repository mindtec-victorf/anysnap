'use strict';
const path = require('path');
const cp = require('child_process');
const { EXIT, fail } = require('./errors');

/**
 * Loads Playwright from the project, `ANYSNAP_PLAYWRIGHT_DIR`, next to AnySnap's own global install, the usual global npm
 * folders, or else the folder `npm root -g` names (the slow way: it starts npm).
 * @returns {typeof import('playwright')}
 */
function playwright() {
  const candidates = [() => 'playwright', () => process.env.ANYSNAP_PLAYWRIGHT_DIR, ...usualDirs().map((d) => () => d), globalDir];
  for (const next of candidates) {
    const c = next();
    if (!c) continue;
    try { return require(c); } catch (_) { continue; }
  }
  throw fail('missing_dependency', 'Playwright not found. Install it: npm i -g playwright && npx playwright install chromium', EXIT.MISSING_BROWSER);
}

/**
 * Where a global `playwright` usually is, without asking npm: beside this package in the global folder, under
 * `npm_config_prefix`, and the default global folder of this platform (%APPDATA%\npm on Windows, <node prefix>/lib on others).
 * @returns {string[]}
 */
function usualDirs() {
  const win = process.platform === 'win32';
  const under = (prefix) => (win ? path.join(prefix, 'node_modules', 'playwright') : path.join(prefix, 'lib', 'node_modules', 'playwright'));
  const prefixes = [process.env.npm_config_prefix, win ? process.env.APPDATA && path.join(process.env.APPDATA, 'npm') : path.dirname(path.dirname(process.execPath))];
  return [path.resolve(__dirname, '..', '..', 'playwright'), ...prefixes.filter(Boolean).map(under)];
}

/**
 * The global `node_modules/playwright` folder, or null.
 * @returns {string|null}
 */
function globalDir() {
  try {
    const o = { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] };
    const root = (process.platform === 'win32' ? cp.execSync('npm root -g', o) : cp.execFileSync('npm', ['root', '-g'], o)).trim();
    return root ? path.join(root, 'playwright') : null;
  } catch (_) {
    return null;
  }
}

module.exports = { playwright };
