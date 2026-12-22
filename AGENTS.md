# AnySnap for agents

`anysnap` freezes a web page into one self-contained HTML file, with personal data replaced by
fakes of the same shape. Use it when the user wants a copy of a screen to share, attach, review or
keep: a bug report, a design review, documentation, a prototype, a test fixture.

## Run

```bash
anysnap <url> --out <file.html> --json
```

Without a global install: `node bin/anysnap.js <url> --out <file.html> --json` from this repository.
Requires Node.js 22.13+ and Playwright (`npm i -g playwright`). It runs the installed Chrome or Edge;
with neither, `npx playwright install chromium`.

stdout carries exactly one JSON line:

```json
{"file":"/abs/page.html","url":"...","title":"...","width":1100,"height":1480,"bytes":412233,"replaced":{"email":3,"cpf":2,"cnpj":0,"phone":1,"card":0,"name":4,"data":0},"requests":["..."],"warnings":[],"scrolled":1,"popovers":0}
```

`requests` lists the http(s) URLs of the page's origin that the page requested between the navigation and
the freeze (the `--click`, `--wait` and late requests included, the `--before` pages left out), with their query, each
once, in the order first requested. `scrolled` counts the elements whose scroll the HTML keeps as
`data-anysnap-scroll="<top>,<left>"` (the window's on `<html>`), and `popovers` the open popovers (`:popover-open`)
marked `data-anysnap-popover="open"`; an open `<details>` keeps its `open` attribute. The freeze itself shows the
page from the top with inner areas expanded: a viewer that wants the scroll and popovers back applies these marks.

`warnings` is a list of `{"code","message"}`, empty when nothing looked wrong:

- `origin-mismatch`: the page was opened at a local address (say `127.0.0.1:3000`) and asked for resources at another
  local host on the same port (`localhost:3000`, usually from the app's `APP_URL`). AnySnap fetched them from the host
  of `--url`, so the CSS is in; fix the app URL so the live page matches.
- `no-hydration`: a request under `/_next/` failed or got a 4xx or 5xx, so the Next.js page was frozen without its
  JavaScript. On `next dev`, add the host to `allowedDevOrigins` in `next.config`.
- `still-loading`: a script, a stylesheet or data the page asked for had no full answer 20 s after the load, so part of
  the page may be frozen as "Loading…". The message names the first address; freeze again, or `--wait` for the content.

On failure: `{"error":"<code>","message":"..."}` and a non-zero exit code. A `warning` field means the
browser did not close in 10 s; it says whether AnySnap killed it. The file is written, and the same notice is on stderr.

## Options you will need

- `--data pii` (default) replaces personal data; `--data all` also replaces numbers, dates, table
  cells and input values; `--data keep` replaces nothing — use it only when the user says the data
  may be shared.
- `--state <storageState.json>` or `--before <test-login-url>` for signed-in pages.
- `--click "<visible text or css>"` to open a modal, tab or dropdown first, and `--wait <css>` to wait for
  content. Both repeat and run in the order given, so `--click A --wait B --click C` clicks C once B shows.
  Each waits up to `--timeout <ms>` (default 60000, also the page load limit) for a visible match; end it with
  `>> nth=<n>` to pick the n-th visible match, from 0. A step that fails names its selector and says how many
  elements matched and how many were visible. In `--batch`, `"steps": [{"click": "..."}, {"wait": "..."}]`.
- `--fill "<css>=<text>"` types in a field and `--select "<css>=<value or label>"` picks an option of a `<select>`
  (both fire `input` and `change`); they join the same ordered steps. The selector ends at the first `=` outside
  brackets, so `--fill "input[name=cpf]=123"` works. In `--batch`, `{"fill": {"selector", "value"}}` and
  `{"select": {"selector", "value"}}`. A custom select (Select2) is a `--click`.
- `--scroll <to>` (px, or the CSS of the element brought to the top) with `--scroll-in <css>` (the container) to
  freeze a scrolled screen; in `--batch`, `"scroll": {"selector", "to"}`.
- `--clip <css>` (repeatable) for a canvas that animates (WebGL or 2D): it is recorded and kept as a looping muted
  video in its place; any other canvas is frozen as one picture. `--clip-seconds <n>` (1 to 30, default 3)
  sets the length: choose one full cycle of the animation, or long enough that the jump back is not noticed.
  The freeze takes that much longer.
- `--css-dir <dir>` when you freeze several screens of one app: each head stylesheet goes to its own
  `<dir>/<hash>.css`, linked from each page in its place by a relative path, so screens that load the same
  stylesheet share one file and a CSS fix is made once. The report lists the files in `css`.
- `--asset-dir <dir>` with it: the fonts and raster images (not SVG) the page loads by URL go to `<dir>/<hash>.<ext>`, linked by
  a relative path instead of data URIs, so each is stored once for all screens. Keep the pages and the
  folders together.
- `--batch <jobs.json>` freezes a list of `{url, out, ...options}` in one browser, four at a time, and prints one JSON line per
  job, in order, as soon as each is ready; with `--as-ready`, in the order they end, each with `index`, the position of its job
  from 0, so a slow page does not hold the others. `--version` prints only the version number.
- `--seed <s>` for the same fakes across runs; `--width <px>` (default 1100).

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | written |
| 1 | unexpected error |
| 2 | bad usage |
| 3 | Playwright missing, or no Chrome, Edge or Chromium |
| 4 | page failed: navigation, a step (`--click`, `--wait`, `--fill`, `--select`) with no visible match in time, `--scroll` target not found |
| 5 | personal data left after replacement; nothing was written |

Never print or store real values you saw on the page; the JSON report only has counts. On exit 5,
tell the user; do not switch to `--data keep` on your own.

The full reference is [docs/skill/anysnap/SKILL.md](docs/skill/anysnap/SKILL.md).
