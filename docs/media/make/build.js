'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, execFile } = require('child_process');
const { promisify } = require('util');
const { playwright } = require('../../../lib/runtime');
const { createApp } = require('./demo-app');

const MEDIA = path.join(__dirname, '..');
const CLI = path.join(__dirname, '../../../bin/anysnap.js');
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const PORT = 4180;
const W = 960, H = 470, LENGTH_MS = 12500;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'anysnap-media-'));
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The animated scene: the live app with its personal data, the anysnap run, then a wipe to the frozen file.
 * @param {string} before data URI of the live page
 * @param {string} after data URI of the frozen file
 * @param {string} cmd the command shown
 * @param {string} out what the command printed
 * @returns {string}
 */
function scene(before, after, cmd, out) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{box-sizing:border-box;margin:0;padding:0}
body{width:${W}px;height:${H}px;overflow:hidden;font-family:Inter,"Segoe UI",system-ui,sans-serif;background:radial-gradient(1100px 650px at 75% 10%,#1e2a4a 0%,#0b1020 65%)}
.win{position:absolute;left:30px;top:24px;width:900px;border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 24px 70px #000a}
.bar{height:38px;background:#e8eaef;display:flex;align-items:center;gap:8px;padding:0 14px}
.dot{width:11px;height:11px;border-radius:50%}
.addr{margin-left:12px;flex:1;height:24px;border-radius:6px;background:#fff;color:#475569;font-size:12.5px;display:flex;align-items:center;padding:0 10px;gap:6px}
.badge{font-size:12px;font-weight:600;padding:4px 10px;border-radius:999px;transition:all .4s}
.live{background:#fee2e2;color:#b91c1c}.frozen{background:#dcfce7;color:#15803d}
.view{position:relative;height:360px;overflow:hidden}
.view img{position:absolute;left:0;top:0;width:900px}
#after{clip-path:inset(0 100% 0 0)}
#after.on{clip-path:inset(0 0 0 0);transition:clip-path 1.8s cubic-bezier(.6,0,.3,1)}
.scan{position:absolute;top:0;bottom:0;width:3px;left:0;background:#22d3ee;box-shadow:0 0 18px #22d3ee;opacity:0}
.scan.on{left:900px;opacity:1;transition:left 1.8s cubic-bezier(.6,0,.3,1)}
.term{position:absolute;left:60px;top:250px;width:840px;border-radius:12px;background:#0d1117;border:1px solid #2b3440;box-shadow:0 20px 60px #000c;overflow:hidden;opacity:0;transform:translateY(40px);transition:opacity .45s,transform .45s}
.term.on{opacity:1;transform:none}
.term .tb{height:30px;background:#161b22;border-bottom:1px solid #2b3440;display:flex;align-items:center;gap:7px;padding:0 12px;color:#8b949e;font-size:12px}
.term pre{padding:14px 16px 16px;font:14px/1.6 "JetBrains Mono","DejaVu Sans Mono",Menlo,monospace;color:#c9d1d9;white-space:pre-wrap;min-height:120px}
.p{color:#7ee787}.ok{color:#56d364}.cur{display:inline-block;width:8px;height:16px;background:#c9d1d9;vertical-align:-3px}
.cap{position:absolute;left:30px;bottom:14px;right:30px;display:flex;justify-content:space-between;color:#94a3b8;font-size:13px}
.cap b{color:#e2e8f0}
</style></head><body>
<div class="win"><div class="bar"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span>
<div class="addr"><span id="url">http://127.0.0.1:${PORT}/customers</span></div><span class="badge live" id="badge">Live app · real data</span></div>
<div class="view"><img src="${before}" alt=""><img id="after" src="${after}" alt=""><div class="scan" id="scan"></div></div></div>
<div class="term" id="term"><div class="tb"><span class="dot" style="background:#ff5f57"></span><span class="dot" style="background:#febc2e"></span><span class="dot" style="background:#28c840"></span>&nbsp;terminal</div><pre id="t"></pre></div>
<div class="cap"><span><b>anysnap</b> · one self-contained HTML file, personal data replaced by valid fakes</span><span>demo app · fake data</span></div>
<script>
const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const cmd = ${JSON.stringify(esc(cmd))};
const out = ${JSON.stringify(esc(out))};
(async () => {
  await wait(2200);
  $('term').classList.add('on');
  await wait(400);
  let typed = '';
  for (const ch of cmd) { typed += ch; $('t').innerHTML = '<span class="p">$ </span>' + typed + '<span class="cur"></span>'; await wait(24); }
  await wait(500);
  $('t').innerHTML = '<span class="p">$ </span>' + cmd + '\\n<span class="ok">' + out + '</span>';
  await wait(2300);
  $('term').classList.remove('on');
  await wait(300);
  $('url').textContent = 'file:///home/you/customers.html';
  $('badge').className = 'badge frozen';
  $('badge').textContent = 'Frozen file · fake data';
  $('after').classList.add('on');
  $('scan').classList.add('on');
})();
</script></body></html>`;
}

/**
 * Converts a WebM recording to a looping GIF with a two-pass palette.
 * @param {string} webm
 * @param {string} gif
 * @param {number} skip seconds to drop at the start
 * @returns {void}
 */
function toGif(webm, gif, skip) {
  const pal = path.join(tmp, 'pal.png');
  const vf = `fps=12,scale=${W}:-1:flags=lanczos`;
  execFileSync(FFMPEG, ['-y', '-ss', String(skip), '-t', String(LENGTH_MS / 1000), '-i', webm, '-vf', `${vf},palettegen=max_colors=128:stats_mode=diff`, pal], { stdio: 'ignore' });
  execFileSync(FFMPEG, ['-y', '-ss', String(skip), '-t', String(LENGTH_MS / 1000), '-i', webm, '-i', pal, '-lavfi', `${vf}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`, '-loop', '0', gif], { stdio: 'ignore' });
  console.log(gif, (fs.statSync(gif).size / 1024).toFixed(0) + ' KB');
}

/**
 * Runs anysnap on the demo app for real, screenshots the live page and the frozen file, and records the scene as docs/media/anysnap.gif.
 * @returns {Promise<void>}
 */
async function main() {
  const server = createApp();
  await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
  const url = `http://127.0.0.1:${PORT}/customers`;
  const file = path.join(tmp, 'customers.html');
  const printed = (await promisify(execFile)(process.execPath, [CLI, url, '--out', file, '--seed', 'demo'])).stdout.trim();
  const out = printed.replace(file, 'customers.html');
  const { chromium } = playwright();
  const browser = await chromium.launch();
  const shot = async (target) => {
    const page = await browser.newPage({ viewport: { width: 1100, height: 440 } });
    await page.goto(target, { waitUntil: 'networkidle' });
    const png = await page.screenshot();
    await page.close();
    return 'data:image/png;base64,' + png.toString('base64');
  };
  const before = await shot(url);
  const after = await shot('file://' + file);
  server.close();
  const html = path.join(tmp, 'scene.html');
  fs.writeFileSync(html, scene(before, after, `anysnap ${url} --out customers.html`, out));
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, recordVideo: { dir: tmp, size: { width: W, height: H } } });
  const started = Date.now();
  const page = await ctx.newPage();
  await page.goto('file://' + html);
  const skip = (Date.now() - started) / 1000;
  await page.waitForTimeout(LENGTH_MS);
  const video = page.video();
  await ctx.close();
  await browser.close();
  toGif(await video.path(), path.join(MEDIA, 'anysnap.gif'), skip);
  fs.rmSync(tmp, { recursive: true, force: true });
}

main().catch((e) => { console.error(e); process.exit(1); });
