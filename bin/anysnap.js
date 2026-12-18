#!/usr/bin/env node
'use strict';
const { parseArgs } = require('util');
const fs = require('fs');
const { snapshot, launch, close } = require('../lib/snapshot');
const { playwright } = require('../lib/runtime');
const { EXIT } = require('../lib/errors');

const HELP = `anysnap: freeze any web screen into one self-contained HTML file, with fake personal data.

Usage:
  anysnap <url> --out <file.html> [options]
  anysnap --batch <jobs.json> [--cdp <url>]
      jobs.json: [{"url", "out", "width", "data", "seed", "before", "state", "click", "clip", "clipSeconds", "wait",
      "scroll": {"selector", "to"}, "maxAssetKb", "cssDir", "assetDir"}, ...]; one browser freezes them all, four at a time, and one
      JSON line per job is printed in order

Options:
  --out <file>          HTML file to write (required)
  --width <px>          viewport width (default 1100)
  --data <mode>         pii (default): replace personal data | keep: replace nothing |
                        all: also replace numbers, dates, table cells and input values
  --seed <s>            same seed, same fakes across runs (default: random per run)
  --before <url>        visit first in the same session, e.g. a test-login route (repeatable)
  --state <file>        Playwright storageState to load, e.g. a saved session
  --click <text|css>    click by visible text or CSS selector before freezing (repeatable, in order)
  --clip <css>          record the animated canvases this selector matches as looping videos (repeatable)
  --clip-seconds <n>    length of each clip, 1 to 30 seconds (default 3)
  --wait <css>          wait for this selector
  --scroll <to>         before freezing, scroll to <to>: px from the top (digits only) or the CSS
                        selector of the element brought to the top of its scrolling container
  --scroll-in <css>     the container --scroll scrolls (default: the window for px, the nearest
                        scrolling ancestor of the element for a selector)
  --max-asset-kb <n>    assets above this size keep their URL (default 2048)
  --cdp <url>           freeze in a new tab of a running Chrome/Edge (started with
                        --remote-debugging-port), signed in wherever it is; default $ANYSNAP_CDP
  --css-dir <dir>       move each head stylesheet into its own <dir>/<hash>.css, linked from the
                        page in its place; screens that load the same stylesheet share one file
  --asset-dir <dir>     write the fonts and raster images (not SVG) the page loads as <dir>/<hash>.<ext>,
                        linked by relative path instead of data URIs; screens share them
  --json                print one JSON line; besides the file it reports "requests" (the URLs of the
                        page's origin it requested), "scrolled" and "popovers" (elements marked
                        data-anysnap-scroll and data-anysnap-popover in the HTML)
  -h, --help            show this help

Exit codes:
  0 written   1 error   2 bad usage   3 Playwright or Chromium missing
  4 page failed (navigation, --click, --wait)   5 personal data left, nothing written`;

/**
 * Parses the command line into the URL and the library options.
 * @param {string[]} argv
 * @returns {{url?: string, json: boolean, help: boolean, options: object}}
 */
function parse(argv) {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true, strict: true,
    options: {
      out: { type: 'string' }, width: { type: 'string' }, data: { type: 'string' }, seed: { type: 'string' },
      before: { type: 'string', multiple: true }, state: { type: 'string' }, click: { type: 'string', multiple: true }, clip: { type: 'string', multiple: true }, 'clip-seconds': { type: 'string' },
      wait: { type: 'string' }, scroll: { type: 'string' }, 'scroll-in': { type: 'string' }, 'max-asset-kb': { type: 'string' }, 'css-dir': { type: 'string' }, 'asset-dir': { type: 'string' }, cdp: { type: 'string' }, batch: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values['scroll-in'] != null && values.scroll == null) throw new Error('--scroll-in needs --scroll');
  return {
    url: positionals[0], json: Boolean(values.json), help: Boolean(values.help) || (!positionals.length && !values.batch), batch: values.batch,
    options: {
      out: values.out, width: values.width, data: values.data, seed: values.seed, before: values.before, state: values.state,
      click: values.click, clip: values.clip, clipSeconds: values['clip-seconds'], wait: values.wait,
      scroll: values.scroll == null ? undefined : { selector: values['scroll-in'], to: /^\d+$/.test(values.scroll) ? Number(values.scroll) : values.scroll }, maxAssetKb: values['max-asset-kb'], cssDir: values['css-dir'], assetDir: values['asset-dir'], cdp: values.cdp,
      testForceResidual: process.env.ANYSNAP_TEST_FORCE_RESIDUAL === '1',
    },
  };
}

/**
 * Freezes every job of the JSON file `file` (a list of {url, out, ...snapshot options}) in one browser, four at a time, prints
 * one JSON line per job in the order of the file (the report, or {error, message}) and returns 0 when all succeeded, else the
 * exit code of the first failure; a file that cannot be read or is not a list returns the usage code.
 * @param {string} file path of the jobs file
 * @param {string} [cdp] DevTools endpoint of a running browser to use, as --cdp
 * @returns {Promise<number>}
 */
async function batch(file, cdp) {
  let jobs;
  try {
    jobs = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(jobs) || !jobs.every((j) => j && typeof j.url === 'string' && typeof j.out === 'string')) throw new Error('jobs must be a list of {url, out, ...}');
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: 'usage', message: e.message }) + '\n');
    return EXIT.USAGE;
  }
  let browser;
  try {
    browser = await launch(playwright().chromium, cdp || process.env.ANYSNAP_CDP || '');
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: e.code || 'error', message: e.message }) + '\n');
    return e.exit ?? EXIT.ERROR;
  }
  const lines = new Array(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      try {
        const r = await snapshot(jobs[i].url, { ...jobs[i], browser, cdp: '' });
        lines[i] = { report: { file: r.file, css: r.css, url: r.url, title: r.title, width: r.width, height: r.height, bytes: r.bytes, replaced: r.replaced, requests: r.requests, scrolled: r.scrolled, popovers: r.popovers } };
      } catch (e) {
        lines[i] = { exit: e.exit ?? EXIT.ERROR, report: { error: e.code || 'error', message: e.message, url: jobs[i].url } };
      }
    }
  };
  try {
    await Promise.all([0, 1, 2, 3].map(worker));
  } finally {
    await close(browser);
  }
  for (const l of lines) process.stdout.write(JSON.stringify(l.report) + '\n');
  return lines.find((l) => l.exit)?.exit ?? EXIT.OK;
}

/**
 * Runs the CLI and returns the exit code.
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
async function main(argv) {
  let args;
  try {
    args = parse(argv);
  } catch (e) {
    process.stderr.write(`${e.message}\n\n${HELP}\n`);
    return EXIT.USAGE;
  }
  if (args.help) { process.stdout.write(HELP + '\n'); return argv.includes('-h') || argv.includes('--help') ? EXIT.OK : EXIT.USAGE; }
  if (args.batch) return batch(args.batch, args.options.cdp);
  if (!args.options.out) {
    const msg = '--out is required';
    if (args.json) process.stdout.write(JSON.stringify({ error: 'usage', message: msg }) + '\n'); else process.stderr.write(msg + '\n');
    return EXIT.USAGE;
  }
  try {
    const r = await snapshot(args.url, args.options);
    const report = { file: r.file, css: r.css, url: r.url, title: r.title, width: r.width, height: r.height, bytes: r.bytes, replaced: r.replaced, requests: r.requests, scrolled: r.scrolled, popovers: r.popovers, warning: r.warning };
    if (args.json) process.stdout.write(JSON.stringify(report) + '\n');
    else {
      const n = Object.entries(r.replaced).filter(([, v]) => v).map(([k, v]) => `${v} ${k}`).join(', ');
      process.stdout.write(`${r.file} (${(r.bytes / 1024).toFixed(0)} KB, ${r.width}x${r.height}) ${n ? 'replaced: ' + n : 'nothing replaced'}\n`);
    }
    return EXIT.OK;
  } catch (e) {
    const exit = e.exit ?? EXIT.ERROR;
    if (args.json) process.stdout.write(JSON.stringify({ error: e.code || 'error', message: e.message, ...(e.residual ? { residual: e.residual } : {}) }) + '\n');
    else process.stderr.write(`anysnap: ${e.message}\n`);
    return exit;
  }
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
