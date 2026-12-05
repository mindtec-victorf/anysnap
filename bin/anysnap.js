#!/usr/bin/env node
'use strict';
const { parseArgs } = require('util');
const { snapshot } = require('../lib/snapshot');
const { EXIT } = require('../lib/errors');

const HELP = `anysnap: freeze any web screen into one self-contained HTML file, with fake personal data.

Usage:
  anysnap <url> --out <file.html> [options]

Options:
  --out <file>          HTML file to write (required)
  --width <px>          viewport width (default 1100)
  --data <mode>         pii (default): replace personal data | keep: replace nothing |
                        all: also replace numbers, dates, table cells and input values
  --seed <s>            same seed, same fakes across runs (default: random per run)
  --before <url>        visit first in the same session, e.g. a test-login route (repeatable)
  --state <file>        Playwright storageState to load, e.g. a saved session
  --click <text|css>    click by visible text or CSS selector before freezing (repeatable, in order)
  --wait <css>          wait for this selector
  --max-asset-kb <n>    assets above this size keep their URL (default 2048)
  --cdp <url>           freeze in a new tab of a running Chrome/Edge (started with
                        --remote-debugging-port), signed in wherever it is; default $ANYSNAP_CDP
  --css-dir <dir>       move the head CSS into <dir>/<hash>.css, linked from the page;
                        screens with the same CSS share one file
  --json                print one JSON line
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
      before: { type: 'string', multiple: true }, state: { type: 'string' }, click: { type: 'string', multiple: true },
      wait: { type: 'string' }, 'max-asset-kb': { type: 'string' }, 'css-dir': { type: 'string' }, cdp: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    },
  });
  return {
    url: positionals[0], json: Boolean(values.json), help: Boolean(values.help) || !positionals.length,
    options: {
      out: values.out, width: values.width, data: values.data, seed: values.seed, before: values.before, state: values.state,
      click: values.click, wait: values.wait, maxAssetKb: values['max-asset-kb'], cssDir: values['css-dir'], cdp: values.cdp,
      testForceResidual: process.env.ANYSNAP_TEST_FORCE_RESIDUAL === '1',
    },
  };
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
  if (!args.options.out) {
    const msg = '--out is required';
    if (args.json) process.stdout.write(JSON.stringify({ error: 'usage', message: msg }) + '\n'); else process.stderr.write(msg + '\n');
    return EXIT.USAGE;
  }
  try {
    const r = await snapshot(args.url, args.options);
    const report = { file: r.file, css: r.css, url: r.url, title: r.title, width: r.width, height: r.height, bytes: r.bytes, replaced: r.replaced };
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
