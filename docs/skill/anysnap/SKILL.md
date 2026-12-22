---
name: anysnap
description: >
  Use when a task needs a faithful, offline copy of a web screen: freeze a page (any stack, local,
  staging or behind a sign-in) into ONE self-contained HTML file, with personal data replaced by
  realistic fakes. Good for bug reports, design reviews, documentation, prototypes, test fixtures and
  sharing a screen without leaking customer data. Triggers: "snapshot this page", "freeze this
  screen", "save the page as HTML", "send this screen without the real data", "anonymize the page",
  "make an offline copy", "capture the modal", "HTML of the logged page".
---

# AnySnap — freeze any web screen into one HTML file, with fake personal data

`anysnap` opens a URL in headless Chromium, lets its scripts render, replaces personal data with
fakes of the same shape and writes one HTML file with no scripts and every stylesheet, font and
image inlined. The file opens anywhere, offline, and looks like the screen.

## Freeze a page

```bash
anysnap https://app.acme.com/customers --out customers.html --json
```

```json
{"file":"/abs/customers.html","url":"https://app.acme.com/customers","title":"Customers","width":1100,"height":1480,"bytes":412233,"replaced":{"email":12,"cpf":12,"cnpj":0,"phone":12,"card":0,"iban":0,"ssn":0,"dni":0,"nino":0,"rut":0,"curp":0,"cf":0,"cuit":0,"nit":0,"aadhaar":0,"postal":0,"name":13,"data":0},"requests":["https://app.acme.com/customers","https://app.acme.com/app.css"],"scrolled":1,"popovers":0}
```

`requests` lists the http(s) URLs of the page's origin that the page requested between the navigation and
the freeze (the `--click`, `--wait` and late requests included, the `--before` pages left out), with their query, each
once, in the order first requested. `scrolled` counts the elements whose scroll the HTML keeps as
`data-anysnap-scroll="<top>,<left>"` (the window's on `<html>`), and `popovers` the open popovers (`:popover-open`)
marked `data-anysnap-popover="open"`; an open `<details>` keeps its `open` attribute. The freeze itself shows the
page from the top with inner areas expanded: a viewer that wants the scroll and popovers back applies these marks.

`replaced` counts what was replaced, by type. Real values never appear in the output, the report or
the logs. When the browser did not close within 10 s, AnySnap kills the one it started (never a `--cdp`
browser): the report then has a `warning` that says whether it was killed (with `--batch`, only stderr has it), the same line goes
to stderr, and the file is written.

## Options

| Option | Meaning |
|--------|---------|
| `--out <file>` | the HTML file to write (required) |
| `--width <px>` | viewport width, default 1100; the height grows to show inner scroll areas, up to 12000 px |
| `--data pii` | default: replace e-mails, CPF, CNPJ, phones, cards, IBANs, US SSNs, Spanish DNI/NIE, UK NI numbers, Chilean RUTs, Argentine CUITs, Colombian NITs, Indian Aadhaar numbers, Mexican CURPs, Italian codici fiscali, postal codes and person names; keep everything else |
| `--data keep` | replace nothing (only for data you may share) |
| `--data all` | also replace numbers, money, dates, table cells and input values, keeping their shape |
| `--seed <s>` | same seed, same fakes across runs; random per run when omitted |
| `--before <url>` | visit first, in the same session, e.g. a test-login route; repeatable |
| `--state <file>` | Playwright storageState to load, e.g. the session file AnySSO returns |
| `--cdp <url>` | freeze in a new tab of a running Chrome or Edge (started with `--remote-debugging-port`), signed in wherever it is; default `$ANYSNAP_CDP` |
| `--click <text or css>` | click before freezing, to open a modal, a tab or a dropdown; repeatable, in order |
| `--wait <css>` | wait for this selector before freezing |
| `--scroll <to>` | scroll before freezing: `<to>` is px from the top (digits only) or the CSS selector of the element brought to the top of its scrolling container |
| `--scroll-in <css>` | the container `--scroll` scrolls; default the window for px, the nearest scrolling ancestor of the element for a selector |
| `--max-asset-kb <n>` | assets above this size keep their URL instead of being inlined, default 2048 |
| `--json` | one JSON line on stdout, success or failure; `warnings` lists what may be wrong in the copy, as `still-loading`: content the page asked for had no full answer 20 s after the load |
| `--batch <jobs.json>` | instead of a URL: a list of `{url, out, ...options}` frozen in one browser, four at a time, one JSON line per job, in order, as soon as each is ready |
| `--as-ready` | with `--batch`: print each line when its page ends, in any order, with `index`, the position of the job in the list from 0 |
| `--version` | print only the version number |

## Signed-in pages

Pass a session: `--state` with a Playwright storageState file, `--before` with a URL that signs
in a test user, or `--cdp` with the DevTools address of a Chrome where someone already signed in. With AnySSO:

```bash
STATE=$(anysso login https://app.acme.com/dashboard --json | jq -r .files.state)
anysnap https://app.acme.com/customers --state "$STATE" --out customers.html --json
```

## Exit codes

| Code | Meaning | What to do |
|------|---------|------------|
| 0 | written | use `file` |
| 1 | unexpected error | read `message` |
| 2 | bad usage | fix the arguments |
| 3 | Playwright missing, or no Chrome, Edge or Chromium | `npm i -g playwright && npx playwright install chromium` |
| 4 | the page failed: navigation, `--click` target not found, `--wait` timeout, `--scroll` target not found | check the URL, session or selector |
| 5 | personal data was still found after replacement; **nothing was written** | report it; do not retry with `--data keep` unless the user says the data may be shared |

On failure with `--json`: `{"error":"<code>","message":"..."}`, plus `"residual":{"<type>":<count>}`
for exit 5.

## How personal data is found and replaced

- **Patterns** in every text, attribute, input value and option, open shadow roots included:
  e-mail, CPF and CNPJ (masked, or bare with valid check digits), phones, card numbers that
  pass Luhn, IBANs whose check digits match, US SSNs
  written with dashes, and Spanish DNI/NIE whose check letter matches,
  UK National Insurance numbers, Chilean RUT, Argentine CUIT/CUIL, Colombian NIT, Indian Aadhaar, Mexican CURP and
  Italian codice fiscale whose check character matches, and postal codes
  (Brazilian CEP written 00000-000, Canadian A1A 1A1, UK SW1A 1AA).
- **Names** in table columns whose header is a name (`Name`, `Customer`, `User`, `Contact`, `Nome`,
  `Cliente`…) and in the signed-in user's area: `[data-user]`, `.user-name`, `header [class*=user]`…,
  and the short text beside a sign-out link or button (`logout`, `sign out`, `sair`) or an avatar in a
  `header`, `nav` or `[role=banner]`. A short code under the user's name (an employee number) gets a
  number of the same format. The same name is then replaced everywhere else on the page, and its
  initials (avatars, badges, `title`, `aria-label`) become the fake name's initials.
- **Fakes keep the format:** valid CPF and CNPJ in the same mask, the same phone pattern, Luhn-valid
  cards with the same grouping, IBANs of the same country and spacing,
  SSNs and DNI/NIE of the same shape, `name.surname@example.com`, Brazilian names of similar length.
  The same real value always gets the same fake on the page.
- **Safety net:** after replacing, the final file is scanned again; if anything personal is left,
  nothing is written and the exit code is 5.

## Limits

Text drawn inside a `<canvas>` or an image cannot be replaced. Closed shadow roots, cross-origin
iframes, WebGL canvases and `<video>` streams are not captured. Names outside name columns and the
user area are only replaced when the same name appears in one of them.
