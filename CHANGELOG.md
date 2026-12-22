# Changelog

## Unreleased

- **Faster `--batch`:** an image that several pages share is scaled down once for the whole batch instead of once per
  page. 16 pages of an app with shared photos went from 19.0 s to 10.7 s on Linux and from 17.8 s to 10.2 s on Windows
  (4-core CI machines, median of 5 runs); the frozen pages are the same, pixel by pixel. In the library, pass the same
  `images` Map to each `snapshot`. Up to six images are scaled down at once, one limit for the whole batch: 25 photos of
  1.5 MB went from 12.5 s to 5.4 s on Linux and from 16.2 s to 7.5 s on Windows, with four at once on 4 cores, into the same bytes.
- **The copy looks as the page does at its top:** a text faded by the scroll (a scroll timeline, or a script that reads the
  scroll position) was frozen at the end of the scroll, so it was invisible. Sections as tall as the window (`100vh`)
  no longer grow while the page is captured, and what appears or loads when it is scrolled into view is in the copy.
- **Late content is waited for:** past 5 s after the load, a page whose script, stylesheet or data is still on its way
  gets up to 20 s. A page that polls is not held. When the time is over, the report has the `still-loading` warning.
- **Videos and images above `--max-asset-kb` no longer hold the freeze:** a video that keeps downloading made every page
  wait the full 5 s, and an image over the limit was downloaded twice before it was left out. Videos are now asked for
  1 MB at a time, so six of them no longer take every connection to the server and leave its images waiting.
- **`--batch` prints each line as soon as it is ready**, still in the order of the jobs, instead of all at the end.
- **`--batch --as-ready`** prints each line when its page ends, whatever the order, with `index`, the position of the job in the
  list from 0, so a slow page does not hold the ones already done.
- **`--version`** prints the version number and nothing else.
- **A link inside a link stays inside:** the HTML parser splits links a script nested, so a card lost its layout when the
  frozen page was opened. The inner link is now wrapped in an `<applet style="display: contents">`, which the parser treats
  as a boundary and browsers give no behaviour; position, size, look and both addresses are kept.
- **A fake phone is never a valid card number:** with `--data pii`, about 1 in 10 fakes of a phone written with `+55` passed
  the card check and the page was refused with `residual_pii`.

## 1.9.1

- **Lighter browser:** the browser AnySnap starts runs its GPU work in the browser process (`--in-process-gpu`) and,
  on Linux, without zygote processes (`--no-zygote`). Each snapshot's browser takes about 100 MB less (730 MB to
  630 MB of summed RSS on a page with 3 MB of CSS); the frozen HTML is the same, WebGL included.

## 1.9.0

- **A local page finds its CSS at another local host:** when `--url` is local, a resource on `localhost`, `127.0.0.1`
  or `[::1]` at the same scheme and port is fetched from the host of `--url`. A page opened at `127.0.0.1:3000` whose
  `APP_URL` says `localhost:3000` no longer loses its CSS when Node resolves `localhost` to `::1`. A public `--url`
  still never reaches a private address.
- **Warnings in the JSON report:** `warnings: [{code, message}]`, also per `--batch` line. `origin-mismatch`: the page
  asked for resources at another local host on the port of `--url`. `no-hydration`: a request under `/_next/` failed
  or got a 4xx or 5xx, so the page froze without its JavaScript (on `next dev`, `allowedDevOrigins`).

## 1.8.0

- **No half-played animation:** before the capture every animation and transition is brought to its end state with
  `finish()`, and an endless one (a spinner) is paused at its start. The animated values are written on the element
  with `animation: none`, so the frozen page shows the end state at once and plays nothing.
- **Modal `<dialog>` keeps its backdrop:** a dialog opened with `showModal()` gets a real element behind it, marked
  `data-anysnap-backdrop`, with the background of its `::backdrop`, and stays where the live page showed it.
- **Full-width fixed bars follow the width:** a fixed element that spans the whole window is pinned with
  `left: 0; right: 0` instead of a width in px, so a header follows the artboard when it is widened. Narrower fixed
  elements, like a floating button, keep their size and position.
- **Pinned elements keep their size with padding:** a pinned fixed element gets `box-sizing: border-box`, so the px
  size it receives is its border box, as measured.

## 1.7.0

- **`--fill <css>=<text>` and `--select <css>=<value or label>`:** two more steps in the same ordered list as `--click`
  and `--wait`. `--fill` types into the visible field and fires `input` and `change`; `--select` chooses the option of a
  `<select>` by value, then by label, and fires `input` and `change`, so a warning that depends on `change` shows. The
  selector ends at the first `=` outside brackets (`--fill "input[name=cpf]=123"`) and takes `>> nth=<n>`. `--batch` steps
  are `{"fill": {"selector", "value"}}` and `{"select": {"selector", "value"}}`. A step that finds nothing fails with exit
  code 4 and the usual `(N matched, M visible)`; a select with no such option fails with `select_failed`. A custom select
  (Select2 and the like) is still a `--click`.

## 1.6.0

- **Steps in order:** `--click` and `--wait` run in the order of the command line, and `--wait` repeats, so
  `--click A --wait B --click C --wait D` reaches a button that only exists after B shows. `--batch` jobs take
  `"steps": [{"click": "..."}, {"wait": "..."}]`; the older `click` list and `wait` still work and run after them.
- **A click waits for its target:** `--click` waits for a visible match like `--wait` does, which covers a first
  route compile of a dev server. `--timeout <ms>` (default 60000) limits the page load and each step.
- **`>> nth=<n>`** at the end of a `--click` or `--wait` picks the n-th visible match, from 0.
- **A failed step says what was missing:** its message names the step and the selector and says how many
  elements matched and how many were visible, e.g. `--wait ".modal": no visible element after 60000 ms
  (3 matched, 0 visible)`. A target found but not clickable fails with `click_failed`. Exit code 4, as before.

## 1.5.1

- **Fonts behind a TLS-inspecting antivirus or proxy:** the asset fetcher trusts the operating system's certificate
  authorities as well as Node's own, when Node can list them (`tls.getCACertificates`), so Google Fonts and other
  https assets the browser did not hand over are still inlined without `--use-system-ca` or `NODE_USE_SYSTEM_CA=1`.
  An older Node keeps its default authorities, as before.

## 1.5.0

- **One file per stylesheet:** with `--css-dir`, each stylesheet of the document head is written to its own
  `<hash>.css` and linked in its place, with its media list, instead of all of them joined in one file. Two
  screens that load the same stylesheet share its file, even when each also loads one of its own. The report
  gives the files as a list in `css`.
- **Fonts and images as files:** `--asset-dir <dir>` (`assetDir`, also per `--batch` job) writes each font and image
  the page loads by URL once, as `<dir>/<hash>.<ext>`, and the page and its stylesheets link it by a relative path
  instead of a data URI. Only raster images (png, jpeg, gif, webp, avif, ico) and fonts (woff2, woff, ttf, otf) become
  files: an SVG, which could run script where the folder is served, stays a data URI. Without the option the output is
  the same as before.
- **Fonts the browser already received are kept:** the freeze reuses the body of each stylesheet, font and image the
  browser received while loading the page instead of asking the server again. A server that stalls the second request
  (seen with Python's http.server reached from Windows through the WSL relay) no longer leaves a large font as a remote URL.

## 1.4.0

- **The URLs a page requested:** the `--json` report and each `--batch` line list in `requests` the http(s) URLs of
  the page's origin that the page requested until the freeze, with their query, each once, in the order first
  requested; the `--before` pages are left out. A tool can tell which source files a screen loaded.
- **Scroll and popovers are kept as marks:** before the capture scrolls to the top and grows the viewport, every
  scrolled element gets `data-anysnap-scroll="<top>,<left>"` (the window's on `<html>`) and every open popover
  `data-anysnap-popover="open"`. The report counts them in `scrolled` and `popovers`.
- **Scroll before freezing:** `--scroll <to>` (px, or the CSS selector of the element brought to the top) with
  `--scroll-in <css>` (the container), or `"scroll": {"selector", "to"}` in a `--batch` job. A selector that matches
  nothing fails the page (exit 4, `scroll_not_found`).

## 1.3.2

- **Pages that keep fetching are frozen:** after the load event the network gets up to 5 s to go quiet (250 ms with no
  request in flight), then the page is frozen as it is. Before, a page that kept polling, or a dev server reloading
  modules in its frames, failed after the 60 s timeout.
- **Faster freezes:** the capture waits for the fonts and two painted frames instead of fixed pauses; 20 pages of one
  app take 7.6 s instead of 11 s, with the same output.
- **A screen title beside the avatar is not a person:** it is no longer replaced by a fake name.
- **A browser that does not close is killed:** the browser AnySnap started gets 10 s to close; then its process and
  child processes are killed and a line starting with `anysnap: ` on stderr says so. The snapshot result and the
  `--json` report carry the same notice as `warning`, and the file is still written. Before, Chrome could stay open
  after a `--clip` recording and keep the command from ending. `close(browser, ms)` does the same for a browser from
  `launch()`; a browser reached with `--cdp` is only disconnected, never killed.

## 1.3.1

- **Clip length:** `--clip-seconds <n>` (`clipSeconds`, 1 to 30, default 3) sets how long each `--clip` canvas is
  recorded, so an animation with a longer cycle loops whole.

## 1.3.0

- **Animated canvases as looping clips:** `--clip <css>` (`clip`, repeatable) records each canvas it matches, WebGL
  or 2D, for 3 s and keeps it in the frozen page as a looping muted video (WebM, transparency kept), with its picture
  as poster. A selector that matches no canvas fails the freeze. Canvases not named stay one picture.

## 1.2.0

- **WebGL canvases keep their transparency:** a WebGL canvas drawn over a page with a background on `html` or `body`
  is pictured without that background, so a translucent canvas shows what is behind it instead of white.
- **Card numbers are not read as Aadhaar:** the last three groups of a card written `0000 0000 0000 0000` are no longer
  taken for an Aadhaar number, so the card is replaced as a card.
- **License:** changed from PolyForm Shield 1.0.0 to AGPL-3.0, with a commercial license available.
- **`freeze(page)`:** freezes a page that is already open, such as a Playwright test's page with its session, open
  modal and typed data, with the same replacement as `snapshot`. The page gets back its viewport, scroll position and
  the styles of the pinned fixed elements, without AnySnap's marks, so the test goes on. Needs a page from `launch()` or
  `connect()`, not from a persistent context.
- **`--batch <jobs.json>`:** freezes a list of pages (`[{url, out, ...options}]`) in one browser, four at a time, with one
  JSON line per job in order; 4 small pages take 3.1 s instead of 9.5 s one by one. The library's `snapshot` takes a
  `browser` to work in.
- **Faster start:** a global Playwright is found in the usual npm folders before asking npm, which saves about 0.8 s on every snapshot.
- **`--cdp <url>` (or `ANYSNAP_CDP`):** freeze in a new tab of a Chrome or Edge that is already running, with its
  session, so a page someone signed in to by hand (SSO, two-factor) is captured without a storageState file. The tab
  closes and the browser stays open.
- **Chilean RUT, Argentine CUIT/CUIL, Colombian NIT, Indian Aadhaar, Mexican CURP and Italian codice fiscale:** found by their check character and replaced by a valid
  one of the same shape (`rut`, `cuit`, `nit`, `aadhaar`, `curp`, `cf` in the report; a CUIT keeps its type prefix and a NIT its first digit). A CURP keeps its sex, state and century mark; a codice
  fiscale keeps its sex and the letter of its birthplace.
- **Same-origin iframes:** each iframe of the same origin as the page is frozen like the page (scripts out, personal
  data replaced, styles and images inlined) and kept in its `srcdoc`, frames inside frames included, so it no longer loads the live page. Iframes of
  other origins are left as they are.
- **US SSN and Spanish DNI/NIE:** a dashed SSN of an issued shape and a DNI or NIE whose check letter matches are
  replaced by a valid one of the same shape; the report counts them as `ssn` and `dni`. UK National Insurance numbers
  are replaced too (`nino`), and so are CEPs written 00000-000 Canadian and UK postal codes (`postal`), which
  keep their region.
- **IBAN:** account numbers in IBAN format with valid check digits are found and replaced by a valid IBAN of the
  same country and spacing; the report counts them as `iban`.
- **External SVG sprites:** an icon taken from a sprite file (`<use href="icons.svg#star">`) is drawn in place, with
  the scripts of the file left out.
- **Thumbnails keep only what shows:** an image shown at up to 400 px keeps at most twice that size, and may be fetched
  up to 20 MiB to be shrunk, so a 32 px avatar no longer carries a 4 MB photo or a link to the original.
- **Huge images shrink:** an inlined image over ~300 KB is scaled to at most twice the capture width (1600 px at least)
  and re-encoded as WebP, kept only when smaller; pages open faster in any renderer.
- **SVG sprite icons drawn in place:** a `<use href="#icon">` becomes a copy of its symbol, so the icon shows in any
  renderer, not only in browsers that follow the reference.
- **No browser download needed:** without Playwright's Chromium it runs the Chrome installed on the machine, else Edge.
  Playwright's Chromium stays first when installed, because Chrome without a GPU may draw WebGL blank.
- **Placeholders stay:** the hint text of a field (`placeholder="you@company.com"`) is no longer taken for personal data.
- **Fixed elements stay in the first screen:** a fixed bar or button is pinned where it shows in the first viewport,
  instead of sliding to the bottom of the whole page.
- **WebGL canvases keep their picture:** a canvas drawn with WebGL is pictured as shown on screen; reading it back
  from script gave an empty image.

## 1.1.0

- **Shared CSS:** `--css-dir <dir>` (`cssDir`) writes the stylesheets of the document head to one file named by
  the hash of their content and links it from the page, so screens of one app share their CSS. The report
  gives the file as `css`; personal data is checked in the CSS too before anything is written.

## 1.0.0

AnySnap freezes any web screen into one self-contained HTML file, with fake personal data.

- **Library and CLI:** `require('anysnap').snapshot(url, options)` and `anysnap <url> --out <file>`,
  one JSON line with `--json`, exit codes per failure.
- **Rendering:** headless Chromium at a chosen width, after an optional storageState and `--before`
  visits in the same session; `--click` by visible text or CSS selector and `--wait` for a selector.
- **Full height:** the viewport grows until inner scroll areas (`h-screen` layouts) show all their
  content, up to 12000 px.
- **Personal data:** `pii` (default), `keep` and `all` modes. E-mail, CPF, CNPJ, phone, Luhn cards,
  names in name columns and the user area (user selectors, or the text beside a sign-out link or an
  avatar in a header or nav, with a short code under it), and avatar initials that follow the fake
  name. Fakes keep the format, CPF and CNPJ check digits and card
  Luhn; the same value gets the same fake, and `--seed` makes it repeatable across runs.
- **Safety net:** the final file is scanned again; if personal data is left nothing is written
  (exit 5). Reports carry counts only.
- **Freezing:** no scripts, `noscript`, preloads, `base`, comments or `on*` handlers; form state as
  attributes; stylesheets with nested `@import`, fonts (woff2 only when offered) and images as data
  URIs; the chosen `srcset` image; canvases as images; open shadow roots as declarative shadow DOM;
  CSSOM and adopted stylesheets kept; links made absolute.
- **Isolation:** replacement and freezing run on a copy of the page with JavaScript disabled; Node
  fetches only the assets the document references, pinned to the checked address, and refuses
  private, loopback and link-local addresses unless the target itself is local.
