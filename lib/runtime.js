'use strict';
const path = require('path');
const cp = require('child_process');
const { EXIT, fail } = require('./errors');

/**
 * Loads Playwright from the project, `ANYSNAP_PLAYWRIGHT_DIR` or the global npm folder.
 * @returns {typeof import('playwright')}
 */
function playwright() {
  const candidates = [() => 'playwright', () => process.env.ANYSNAP_PLAYWRIGHT_DIR, globalDir];
  for (const next of candidates) {
    const c = next();
    if (!c) continue;
    try { return require(c); } catch (_) { continue; }
  }
  throw fail('missing_dependency', 'Playwright not found. Install it: npm i -g playwright && npx playwright install chromium', EXIT.MISSING_BROWSER);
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
