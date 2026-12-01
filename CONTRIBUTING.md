# Contributing to AnySnap

Thanks for helping. AnySnap freezes any web screen into one self-contained HTML file, with fake
personal data.

## Ground rules

- **Nothing internal.** No real company, client, hostname, person, e-mail or document number in the
  repo or in an issue. Use `acme.test`, `example.com` and `localhost`, and numbers made up for tests.
- **English only**, in code, docs and commits.
- **No comments** in code other than a function's typed JSDoc. `npm run lint` checks it.
- **A test for every change**, written to fail first.

## Running the tests

Requires Node.js 22.13 or newer and Playwright (`npm i -g playwright && npx playwright install chromium`).

```bash
npm ci
npm run lint
npm test
```

Tests run against a local fixture site (`test/fixtures/site.js`). CI runs them on Linux, Windows and
macOS.

The safety-net test sets `ANYSNAP_TEST_FORCE_RESIDUAL=1` (library option `testForceResidual`), which
skips the replacement so the safety net must refuse to write. It exists only for tests.

## Layout

```
lib/snapshot.js     the library: snapshot(url, options)
lib/detect.js       personal-data patterns, check digits, name headers
lib/fakes.js        deterministic same-shape fakes
lib/scrub.js        collecting texts in the page, planning and applying replacements, the safety net
lib/freeze.js       in-page measure, serialize and freeze steps
lib/css.js          @import and url() inlining
lib/assets.js       the guarded asset fetcher
lib/runtime.js      loading Playwright
lib/errors.js       error codes and exit codes
bin/anysnap.js      the CLI
docs/skill/anysnap/SKILL.md   the agent-facing reference
docs/media/make/    the script that records the README GIF (npm run media)
```

## Help wanted

- More personal-data patterns for other countries (national IDs, postal codes, IBAN).
- External SVG sprites (`<use href="sprite.svg#id">`) inlined.
- Same-origin iframes frozen inline.

Open an issue to claim an item, so work is not duplicated.

## Pull requests

Small and focused, with tests. By contributing you agree to license your work under the PolyForm Shield License 1.0.0.
