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
{"file":"/abs/page.html","url":"...","title":"...","width":1100,"height":1480,"bytes":412233,"replaced":{"email":3,"cpf":2,"cnpj":0,"phone":1,"card":0,"name":4,"data":0}}
```

On failure: `{"error":"<code>","message":"..."}` and a non-zero exit code. A `warning` field means the
browser did not close in 10 s; it says whether AnySnap killed it. The file is written, and the same notice is on stderr.

## Options you will need

- `--data pii` (default) replaces personal data; `--data all` also replaces numbers, dates, table
  cells and input values; `--data keep` replaces nothing — use it only when the user says the data
  may be shared.
- `--state <storageState.json>` or `--before <test-login-url>` for signed-in pages.
- `--click "<visible text or css>"` (repeatable) to open a modal, tab or dropdown first;
  `--wait <css>` to wait for content.
- `--clip <css>` (repeatable) for a canvas that animates (WebGL or 2D): it is recorded and kept as a looping muted
  video in its place; any other canvas is frozen as one picture. `--clip-seconds <n>` (1 to 30, default 3)
  sets the length: choose one full cycle of the animation, or long enough that the jump back is not noticed.
  The freeze takes that much longer.
- `--css-dir <dir>` when you freeze several screens of one app: the head CSS goes to `<dir>/<hash>.css`,
  linked from each page by a relative path, so screens with the same CSS share one file and a CSS fix
  is made once. Keep the pages and the folder together.
- `--seed <s>` for the same fakes across runs; `--width <px>` (default 1100).

## Exit codes

| Code | Meaning |
|------|---------|
| 0 | written |
| 1 | unexpected error |
| 2 | bad usage |
| 3 | Playwright missing, or no Chrome, Edge or Chromium |
| 4 | page failed: navigation, `--click` target not found, `--wait` timeout |
| 5 | personal data left after replacement; nothing was written |

Never print or store real values you saw on the page; the JSON report only has counts. On exit 5,
tell the user; do not switch to `--data keep` on your own.

The full reference is [docs/skill/anysnap/SKILL.md](docs/skill/anysnap/SKILL.md).
