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
  anysnap --batch <jobs.json> [--as-ready] [--cdp <url>]
      jobs.json: [{"url", "out", "width", "data", "seed", "before", "state", "steps": [{"click"}, {"wait"}, {"fill": {"selector", "value"}} or {"select": {...}}, ...], "timeout",
      "clip", "clipSeconds", "scroll": {"selector", "to"}, "maxAssetKb", "cssDir", "assetDir"}, ...]; one browser freezes them
      all, four at a time, and one JSON line per job is printed in order, as soon as it is ready. The older "click" (list) and "wait" still work and
      run after "steps", all clicks first. With --as-ready each line is printed when its page ends, in any order,
      and has "index", the position of the job in the list, from 0

Options:
  --out <file>          HTML file to write (required)
  --width <px>          viewport width (default 1100)
  --data <mode>         pii (default): replace personal data | keep: replace nothing |
                        all: also replace numbers, dates, table cells and input values
  --seed <s>            same seed, same fakes across runs (default: random per run)
  --before <url>        visit first in the same session, e.g. a test-login route (repeatable)
  --state <file>        Playwright storageState to load, e.g. a saved session
  --click <text|css>    click by visible text or CSS selector, waiting for it to show (repeatable)
  --wait <css>          wait for a visible element matching this selector (repeatable)
  --fill <css>=<text>   type <text> in the visible field the selector matches, firing input and change (repeatable)
  --select <css>=<opt>  choose the option of a <select> whose value, or else label, is <opt> (repeatable)
                        --click, --wait, --fill and --select run in the order given; end the selector with
                        ">> nth=<n>" to pick the n-th visible match, from 0. The selector ends at the first "="
                        outside [brackets], so --fill "input[name=cpf]=123" works
  --timeout <ms>        longest wait for the page to load and for each step (default 60000)
  --clip <css>          record the animated canvases this selector matches as looping videos (repeatable)
  --clip-seconds <n>    length of each clip, 1 to 30 seconds (default 3)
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
                        data-anysnap-scroll and data-anysnap-popover in the HTML) and "warnings", a
                        list of {code, message}: origin-mismatch (resources asked at another local host
                        on the same port, fetched from the --url host), no-hydration (a /_next/
                        request failed, so the page froze without its JavaScript) and still-loading
                        (content asked by the page had no full answer 20 s after the load)
  --version             print the version number of AnySnap and nothing else
  -h, --help            show this help

Exit codes:
  0 written   1 error   2 bad usage   3 Playwright or Chromium missing
  4 page failed (navigation, a step with no visible match in time, --scroll)   5 personal data left, nothing written`;

/**
 * Splits the value of `--fill` or `--select` into `{selector, value}` at the first "=" outside square brackets and outside
 * a trailing ">> nth=<n>", so `input[name=cpf]=123` is the selector `input[name=cpf]` and the value `123`.
 * @param {string} flag `fill` or `select`, for the error message
 * @param {string} text
 * @returns {{selector: string, value: string}}
 */
function splitAssignment(flag, text) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '[') depth++;
    else if (c === ']') depth = Math.max(0, depth - 1);
    else if (c === '=' && !depth && !/>>\s*nth$/.test(text.slice(0, i))) {
      if (i) return { selector: text.slice(0, i), value: text.slice(i + 1) };
      break;
    }
  }
  throw new Error(`--${flag} needs <selector>=<value>`);
}

/**
 * Parses the command line into the URL and the library options.
 * @param {string[]} argv
 * @returns {{url?: string, asReady: boolean, json: boolean, version: boolean, help: boolean, options: object}}
 */
function parse(argv) {
  const { values, positionals, tokens } = parseArgs({
    args: argv, allowPositionals: true, strict: true, tokens: true,
    options: {
      out: { type: 'string' }, width: { type: 'string' }, data: { type: 'string' }, seed: { type: 'string' },
      before: { type: 'string', multiple: true }, state: { type: 'string' }, click: { type: 'string', multiple: true }, clip: { type: 'string', multiple: true }, 'clip-seconds': { type: 'string' },
      wait: { type: 'string', multiple: true }, fill: { type: 'string', multiple: true }, select: { type: 'string', multiple: true }, timeout: { type: 'string' }, scroll: { type: 'string' }, 'scroll-in': { type: 'string' }, 'max-asset-kb': { type: 'string' }, 'css-dir': { type: 'string' }, 'asset-dir': { type: 'string' }, cdp: { type: 'string' }, batch: { type: 'string' }, 'as-ready': { type: 'boolean' }, json: { type: 'boolean' }, version: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  if (values['scroll-in'] != null && values.scroll == null) throw new Error('--scroll-in needs --scroll');
  if (values['as-ready'] && !values.batch) throw new Error('--as-ready needs --batch');
  return {
    url: positionals[0], asReady: Boolean(values['as-ready']), json: Boolean(values.json), version: Boolean(values.version), help: Boolean(values.help) || (!positionals.length && !values.batch), batch: values.batch,
    options: {
      out: values.out, width: values.width, data: values.data, seed: values.seed, before: values.before, state: values.state,
      steps: tokens.filter((t) => t.kind === 'option' && ['click', 'wait', 'fill', 'select'].includes(t.name)).map((t) => (t.name === 'fill' || t.name === 'select' ? { [t.name]: splitAssignment(t.name, t.value) } : { [t.name]: t.value })),
      timeout: values.timeout, clip: values.clip, clipSeconds: values['clip-seconds'],
      scroll: values.scroll == null ? undefined : { selector: values['scroll-in'], to: /^\d+$/.test(values.scroll) ? Number(values.scroll) : values.scroll }, maxAssetKb: values['max-asset-kb'], cssDir: values['css-dir'], assetDir: values['asset-dir'], cdp: values.cdp,
      testForceResidual: process.env.ANYSNAP_TEST_FORCE_RESIDUAL === '1',
    },
  };
}

/**
 * Freezes every job of the JSON file `file` (a list of {url, out, ...snapshot options}) in one browser, four at a time, scaling down once each image the pages share, prints
 * one JSON line per job in the order of the file (the report, or {error, message}), each as soon as it and the ones before it are done, or, with `asReady`,
 * each as soon as it is done, with `index`, its position in the file from 0; and returns 0 when all succeeded, else the
 * exit code of the first failure in the order of the file; a file that cannot be read or is not a list returns the usage code.
 * @param {string} file path of the jobs file
 * @param {string} [cdp] DevTools endpoint of a running browser to use, as --cdp
 * @param {boolean} [asReady]
 * @returns {Promise<number>}
 */
async function batch(file, cdp, asReady = false) {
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
  const images = new Map();
  let next = 0, printed = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      try {
        const r = await snapshot(jobs[i].url, { ...jobs[i], browser, images, cdp: '' });
        lines[i] = { report: { file: r.file, css: r.css, url: r.url, title: r.title, width: r.width, height: r.height, bytes: r.bytes, replaced: r.replaced, requests: r.requests, warnings: r.warnings, scrolled: r.scrolled, popovers: r.popovers } };
      } catch (e) {
        lines[i] = { exit: e.exit ?? EXIT.ERROR, report: { error: e.code || 'error', message: e.message, url: jobs[i].url } };
      }
      if (asReady) process.stdout.write(JSON.stringify({ index: i, ...lines[i].report }) + '\n');
      else while (lines[printed]) process.stdout.write(JSON.stringify(lines[printed++].report) + '\n');
    }
  };
  try {
    await Promise.all([0, 1, 2, 3].map(worker));
  } finally {
    await close(browser);
  }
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
  if (args.version) { process.stdout.write(`${require('../package.json').version}\n`); return EXIT.OK; }
  if (args.help) { process.stdout.write(HELP + '\n'); return argv.includes('-h') || argv.includes('--help') ? EXIT.OK : EXIT.USAGE; }
  if (args.batch) return batch(args.batch, args.options.cdp, args.asReady);
  if (!args.options.out) {
    const msg = '--out is required';
    if (args.json) process.stdout.write(JSON.stringify({ error: 'usage', message: msg }) + '\n'); else process.stderr.write(msg + '\n');
    return EXIT.USAGE;
  }
  try {
    const r = await snapshot(args.url, args.options);
    const report = { file: r.file, css: r.css, url: r.url, title: r.title, width: r.width, height: r.height, bytes: r.bytes, replaced: r.replaced, requests: r.requests, warnings: r.warnings, scrolled: r.scrolled, popovers: r.popovers, warning: r.warning };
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
