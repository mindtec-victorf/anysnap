<p align="center">
  <img src="docs/media/logo.svg" width="112" alt="AnySnap logo">
</p>

<h1 align="center">AnySnap</h1>

<p align="center"><b>Freeze any web screen into one HTML file you can share — with every customer's data replaced by realistic fakes.</b></p>

<p align="center">
  <a href="https://github.com/mindtec-victorf/anysnap/actions/workflows/ci.yml"><img src="https://github.com/mindtec-victorf/anysnap/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg" alt="License: AGPL-3.0"></a>
  <br>
  <img src="https://img.shields.io/badge/Windows-supported-0078D6?logo=windows&logoColor=white" alt="Windows">
  <img src="https://img.shields.io/badge/WSL-supported-4E9A06?logo=linux&logoColor=white" alt="WSL">
  <img src="https://img.shields.io/badge/macOS-supported-000000?logo=apple&logoColor=white" alt="macOS">
  <img src="https://img.shields.io/badge/Linux-supported-FCC624?logo=linux&logoColor=black" alt="Linux">
  <br>
  <img src="https://img.shields.io/badge/Claude_Code-CLI-D97757?logo=anthropic&logoColor=white" alt="Claude Code">
  <img src="https://img.shields.io/badge/Codex-CLI-412991?logo=openai&logoColor=white" alt="Codex">
  <img src="https://img.shields.io/badge/Cursor-CLI-000000?logo=cursor&logoColor=white" alt="Cursor">
  <img src="https://img.shields.io/badge/Gemini_CLI-CLI-8E75B2?logo=googlegemini&logoColor=white" alt="Gemini CLI">
  <img src="https://img.shields.io/badge/any_agent-JSON_CLI-555555" alt="Any agent">
</p>

![A customers screen with names, e-mails, CPFs and phones; anysnap runs; the frozen file shows the same screen with every personal value replaced](docs/media/anysnap.gif)

Point AnySnap at a page — local, staging or behind a sign-in. It lets the page render, opens the
modal you asked for, replaces personal data with fakes of the same shape and writes one HTML file
with no scripts. Attach it to a bug report, a design review or a test, open it offline, years later.

- **One file.** Stylesheets, fonts, images, canvas charts and web components are inlined. No
  scripts, no requests, no broken layout.
- **Fake data, real look.** Valid CPF and CNPJ in the same mask, Luhn-valid cards, IBANs, US SSNs, Spanish DNI/NIE, UK NI numbers, Chilean RUTs, Argentine CUITs, Colombian NITs, Indian Aadhaar numbers, Mexican CURPs and Italian codici fiscali that stay valid, the same phone
  pattern, names of similar length. The layout does not shift.
- **Safe by default.** The same value gets the same fake everywhere; the real one is never written,
  logged or reported. If anything personal is left, nothing is written.
- **The whole screen.** Inner scroll areas are expanded, modals and dropdowns opened with `--click`,
  signed-in pages reached with a saved session or a test-login route. An animated canvas named with `--clip`
  is kept as a looping video.
- **Any agent.** A command that answers in one JSON line, and a library for your own scripts.

## Install

The CLI:

```bash
npm i -g playwright && npx playwright install chromium
npm i -g github:mindtec-victorf/anysnap
```

The library, in a project:

```bash
npm i github:mindtec-victorf/anysnap
```

## Use

```bash
anysnap https://app.acme.com/customers --out customers.html
```

Open a modal first, from a signed-in session:

```bash
anysnap https://app.acme.com/customers --state state.json --click "New customer" --out new-customer.html
```

Many screens in one run, one browser, four at a time (one JSON line per job, in order, as soon as each is ready):

```bash
anysnap --batch jobs.json   # [{"url": "https://app.acme.com/a", "out": "a.html"}, ...]
anysnap --batch jobs.json --as-ready   # each report as its page ends, with the index of its job
```

A screen scrolled inside a panel (the scroll and open popovers are kept as `data-anysnap-scroll` and
`data-anysnap-popover` marks; `--json` also lists the URLs the page requested):

```bash
anysnap https://app.acme.com/settings --scroll "[data-snap-anchor]" --scroll-in ".panel" --out settings.html --json
```

From a Chrome that is already signed in (started with `--remote-debugging-port=9222`), in a new tab of its session:

```bash
anysnap https://app.acme.com/customers --cdp http://127.0.0.1:9222 --out customers.html
```

Several screens of one app, sharing their stylesheets, fonts and images (fix the CSS once, every screen follows):

```bash
anysnap https://app.acme.com/customers --out flow/screens/customers.html --css-dir flow/shared --asset-dir flow/shared/assets
anysnap https://app.acme.com/orders --out flow/screens/orders.html --css-dir flow/shared --asset-dir flow/shared/assets
```

**From any agent:** tell it to run `anysnap <url> --out <file.html> --json` and read
[AGENTS.md](AGENTS.md).

**From a script:**

```js
const { snapshot } = require('anysnap');

snapshot('http://localhost:3000/orders', { out: 'orders.html', data: 'all', seed: 'docs' })
  .then((r) => console.log(r.file, r.bytes, r.replaced));
```

**From a Playwright test:** `freeze(page)` freezes the page the test has open, with its session, open modal and typed
data, and gives it back as it was (viewport, scroll, styles), so the test goes on.

```js
const { freeze } = require('anysnap');

await page.getByRole('button', { name: 'Open details' }).click();
await freeze(page, { out: 'details.html', seed: 'docs' });
```

## What gets replaced

| `--data` | Replaced | Use it for |
|----------|----------|------------|
| `pii` (default) | e-mails, CPF, CNPJ, phones, card numbers, IBANs, US SSNs, Spanish DNI/NIE, UK NI numbers, Chilean RUTs, Argentine CUITs, Colombian NITs, Indian Aadhaar numbers, Mexican CURPs, Italian codici fiscali, CEPs, Canadian and UK postal codes, person names in name columns and the signed-in user's area, with their avatar initials | sharing a real screen |
| `all` | all of `pii`, plus table cells, input values, and numbers, money and dates in text (headings, labels, buttons and menus stay) | screens whose figures are sensitive too |
| `keep` | nothing | data you are allowed to share |

Pass `--seed <s>` to get the same fakes on every run.

## Works on

Windows, WSL, macOS and Linux. Requires Node.js 22.13 or newer and Playwright. It uses Playwright's Chromium when installed, else the Chrome or Edge installed on the machine.

## Learn more

- [AGENTS.md](AGENTS.md): how an agent calls it — result, options, exit codes.
- [docs/skill/anysnap/SKILL.md](docs/skill/anysnap/SKILL.md): the full reference, detection and limits.
- [CHANGELOG.md](CHANGELOG.md): what is in each release.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to help.

## License

The code is licensed under the [AGPL-3.0](LICENSE): anyone may use, study, change and redistribute it.

Anyone who offers the software as a network service, changed or not, must publish the source code of their changes under the AGPL.

A commercial license is available for companies that cannot use the AGPL or want other terms. To ask for one, open an issue in this repository titled "Commercial license".
