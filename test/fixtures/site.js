'use strict';
const http = require('http');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><circle cx="12" cy="12" r="10" fill="#4f46e5"/></svg>';

const PII = {
  email: 'maria.souza@acme.test',
  cpf: '529.982.247-25',
  cpfBare: '52998224725',
  cnpj: '11.222.333/0001-81',
  phone: '(27) 99876-5432',
  card: '4111 1111 1111 1111',
  user: 'Maria Souza',
  names: ['Carlos Pereira', 'Juliana Albuquerque'],
  inputName: 'Roberto Nogueira',
  inputCpf: '390.533.447-05',
};

const BIG_FONT = Buffer.alloc(600 * 1024, 7);

const BASE_CSS = `@font-face{font-family:Demo;src:url(/fonts/demo.woff2) format("woff2"),url(/fonts/demo.ttf) format("truetype")}
html{background:#fff}body{font-family:Demo,sans-serif;margin:0;background:#fff}`;
const MAIN_CSS = `@import url("/css/base.css");
.hero{background:url(/img/bg.png) repeat;height:40px}
.shell{display:flex;height:100vh}.side{width:200px}.content{flex:1;overflow-y:auto}
.row{height:40px;border-bottom:1px solid #ddd}
.modal{display:none}.modal.open{display:block}`;

const APP = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Customers of ${PII.user}</title>
<link rel="stylesheet" href="/css/main.css"><link rel="preload" href="/x.js" as="script"><base href="/">
</head><body>
<div class="shell">
  <aside class="side"><nav id="menu"></nav><header><span class="user-name">${PII.user}</span></header></aside>
  <main class="content" id="content">
    <div class="hero"></div>
    <img id="logo" src="/img/logo.svg" alt="logo" onclick="alert(1)">
    <p id="contact">Contact ${PII.email} or ${PII.phone}. CPF ${PII.cpf}, CNPJ ${PII.cnpj}, card ${PII.card}.</p>
    <p id="bare">Document ${PII.cpfBare}</p>
    <!-- internal note for ${PII.email} -->
    <table id="people"><thead><tr><th>Name</th><th>City</th></tr></thead>
      <tbody><tr><td>${PII.names[0]}</td><td>Vitoria</td></tr><tr><td>${PII.names[1]}</td><td>Serra</td></tr></tbody></table>
    <p id="mention">Last edited by ${PII.names[0]}.</p>
    <form><input id="fname"><input id="fcpf"><input id="hint" type="email" placeholder="voce@empresa.com"><input id="pass" type="password"><textarea id="notes"></textarea>
      <select id="sel"><option>One</option><option>Two</option></select><input id="agree" type="checkbox"></form>
    <canvas id="chart" width="200" height="100"></canvas><canvas id="gl" width="40" height="30"></canvas><canvas id="anim" class="spin" width="32" height="32" style="border:0"></canvas>
    <x-card id="card"></x-card>
    <button id="open">Open details</button>
    <div class="modal" id="modal"><h2>Details panel</h2><p>Owner phone ${PII.phone}</p></div>
    ${Array.from({ length: 60 }, (_, i) => `<div class="row">Row ${i + 1}</div>`).join('')}
    <div id="last">End of list</div>
    <div id="chat" style="position:fixed;bottom:16px;right:16px;width:50px;height:20px">Chat</div>
  </main>
</div>
<noscript>Enable JS</noscript>
<script>
document.getElementById('menu').innerHTML = ['Home','Reports','Settings'].map((t) => '<a href="/' + t.toLowerCase() + '"><svg class="icon" width="16" height="16"><rect width="16" height="16" fill="#0a0"/></svg>' + t + '</a>').join(' ');
document.getElementById('fname').value = '${PII.inputName}';
document.getElementById('fcpf').value = '${PII.inputCpf}';
document.getElementById('pass').value = 'hunter2';
document.getElementById('notes').value = 'Call ${PII.email}';
document.getElementById('sel').value = 'Two';
document.getElementById('agree').checked = true;
const g = document.getElementById('gl').getContext('webgl'); if (g) { g.clearColor(0, 0.3, 0.1, 0.5); g.clear(g.COLOR_BUFFER_BIT); } else { document.body.insertAdjacentHTML('beforeend', '<p id="nogl">no webgl</p>'); }
const ag = document.getElementById('anim').getContext('2d'); (function tick(t) { ag.fillStyle = 'hsl(' + Math.floor(t / 4) % 360 + ',80%,50%)'; ag.fillRect(0, 0, 32, 32); requestAnimationFrame(tick); })(0);
const c = document.getElementById('chart').getContext('2d'); c.fillStyle = '#e11d48'; c.fillRect(10, 10, 50, 80); c.fillRect(80, 40, 50, 50);
customElements.define('x-card', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'open' }).innerHTML = '<style>p{color:rgb(1, 2, 3)}</style><p class="inner">Shadow hello ${PII.email}</p>'; } });
document.getElementById('open').addEventListener('click', () => document.getElementById('modal').classList.add('open'));
</script></body></html>`;

/**
 * A page of a two-page flow: the common stylesheet main.css, then its own stylesheet (one.css for screen only, or two.css and
 * a head <style>) and the logo image.
 * @param {'one'|'two'} n
 * @returns {string}
 */
const FLOW = (n) => `<!doctype html><html><head><meta charset="utf-8"><title>Flow ${n}</title>
<link rel="stylesheet" href="/css/main.css">${n === 'one' ? '<link rel="stylesheet" href="/css/one.css" media="screen">' : '<link rel="stylesheet" href="/css/two.css"><style>.two{margin:0}</style>'}
</head><body><div class="hero"></div><p class="${n}">Screen ${n}</p><img id="logo" src="/img/logo.svg" alt="logo"></body></html>`;

const DATA = `<!doctype html><html><head><meta charset="utf-8"><title>Orders</title></head><body>
<h1>Orders 2024</h1><label>Total 2024</label>
<table id="orders"><thead><tr><th>Order</th><th>Date</th><th>Amount</th><th>Status</th></tr></thead>
<tbody><tr><td>10234</td><td>03/11/2024</td><td>R$ 1.234,56</td><td>Shipped</td></tr>
<tr><td>10235</td><td>2024-02-29</td><td>R$ 87,10</td><td>Pending</td></tr></tbody></table>
<p id="free">Paid 4321 on 15/08/2023 at 14:35, contact ${PII.email}.</p>
<input id="qty" value="12345">
<button>Pay 99</button></body></html>`;

const EVIL = `<!doctype html><html><head><meta charset="utf-8"><title>Evil</title></head><body><p id="out">idle</p>
<script>setInterval(async () => {
  for (const k of Object.keys(window)) {
    if (!/anysnap/i.test(k) || typeof window[k] !== 'function') continue;
    try { document.getElementById('out').textContent = String(await window[k]('x', location.origin + '/secret')); } catch (e) {}
  }
}, 5);</script></body></html>`;

const NAVBAR = `<!doctype html><html><head><meta charset="utf-8"><title>Portal</title></head><body>
<nav id="navbar" class="navbar"><a class="brand" href="/">Portal</a><ul><li><a href="/reports">Reports</a></li></ul>
<div class="right"><span class="avatar" id="av" aria-label="AM">AM</span><div class="who"><span id="uname">Ana Beatriz Moreira</span><br><small id="umat">0001</small></div>
<a href="/logout" id="exit">Sair</a></div></nav>
<main><h1>Welcome</h1><p>Plain text MA stays.</p></main></body></html>`;

const NAVBAR_SPLIT = `<!doctype html><html><head><meta charset="utf-8"><title>Portal</title></head><body>
<nav id="navbar" class="navbar"><div class="navbar-menu"><div class="holder"><span class="badge">DEV</span></div>
<div class="navbar-user"><div class="item"><div><span id="uname" class="inst-name" title="Ana Beatriz Moreira">Ana Beatriz Moreira</span><h6 id="umat" class="inst-number" title="0001">0001</h6></div></div></div>
<div class="navbar-tools"><div class="holder"><a href="/logout" title="Sair" aria-label="Sair"><i class="icon-exit"></i></a></div><div class="holder"><span id="tag">#Interno#</span></div></div></div></nav>
<main><h1>Welcome</h1></main></body></html>`;

const PHONEBAR = `<!doctype html><html><head><meta charset="utf-8"><title>Lumen</title></head><body>
<header class="bar"><button aria-label="Menu">=</button><span id="title" class="bar-title">Deals</span><button class="avatar" id="av">AM</button></header>
<nav><a href="/deals" aria-current="page">Deals</a><a href="/clients">Clients</a></nav>
<header class="bar"><h2 id="sub">Pipeline</h2><button class="avatar">AM</button></header>
<main><p>Open deals</p></main></body></html>`;

const SECURE = `<!doctype html><html><head><meta charset="utf-8"><title>Secure</title></head><body><h1 id="ok">Signed-in area</h1></body></html>`;

/**
 * A page with a scrolled inner area, a tall body, an open popover, a closed one, an open details and requests: two
 * of the same image, one with a query, one to another origin (`localhost` on the same port).
 * @param {number} port the port of the fixture site
 * @returns {string}
 */
const SCROLL = (port) => `<!doctype html><html><head><meta charset="utf-8"><title>Scroll</title><link rel="stylesheet" href="/css/base.css">
<style>.box{position:relative;overflow-y:auto}.box div{height:20px}#panel{height:200px;scroll-behavior:smooth}html{scroll-behavior:smooth}#side{height:100px}#tall{height:2000px}</style></head><body>
<img id="logo" src="/img/logo.svg?v=1" alt=""><img src="/img/logo.svg?v=1" alt=""><img src="http://localhost:${port}/img/bg.png" alt="">
<div class="box" id="panel">${Array.from({ length: 50 }, (_, i) => `<div${i === 30 ? ' data-snap-anchor' : ''}>Row ${i}</div>`).join('')}</div>
<div class="box" id="side">${Array.from({ length: 20 }, (_, i) => `<div>Item ${i}</div>`).join('')}</div>
<div popover id="pop">Menu</div><div popover id="shut">Closed</div>
<details id="more" open><summary>More</summary>Hidden text</details>
<div id="tall"></div>
<script>document.getElementById('pop').showPopover(); document.getElementById('side').scrollTop = 50; fetch('/poll?late=1');</script>
</body></html>`;

/** @type {string} */
const STEPS = `<!doctype html><html><head><meta charset="utf-8"><title>Steps</title></head><body>
<button id="a">Start</button>
<div class="ghost" hidden>g</div><div class="ghost" hidden>g</div><div class="ghost" hidden>g</div>
<button class="btn-editar" data-i="0">Edit</button><button class="btn-editar" data-i="1">Edit</button><button class="btn-editar" data-i="2">Edit</button>
<p id="out">none</p>
<script>
const later = (ms, html) => setTimeout(() => document.body.insertAdjacentHTML('beforeend', html), ms);
document.getElementById('a').onclick = () => later(300, '<div id="b"><button id="c">Go on</button></div>');
document.addEventListener('click', (e) => {
  if (e.target.id === 'c') later(300, '<p id="d">Done</p>');
  if (e.target.matches('.btn-editar')) document.getElementById('out').textContent = 'edited ' + e.target.dataset.i;
  if (e.target.id === 'late') document.getElementById('out').textContent = 'late clicked';
});
const late = Number(new URLSearchParams(location.search).get('late') || 0);
if (late) later(late, '<button id="late">Late</button>');
</script></body></html>`;

/** @type {string} */
const FORM = `<!doctype html><html><head><meta charset="utf-8"><title>Form</title></head><body>
<form onsubmit="return false">
<input id="cpf2" name="cpf2"><input id="cpf" name="cpf">
<select id="portabilidade"><option value="">Choose</option><option value="S">Sim</option><option value="N">Nao</option></select>
<button id="save">Salvar</button></form>
<p id="aviso"></p><p id="msg"></p><p id="ev"></p>
<script>
const $ = (i) => document.getElementById(i);
$('portabilidade').addEventListener('change', (e) => { $('aviso').textContent = e.target.selectedOptions[0].text === 'Sim' ? 'Portability warning' : ''; });
$('cpf').addEventListener('input', () => { $('ev').textContent += 'input;'; });
$('cpf').addEventListener('change', () => { $('ev').textContent += 'change;'; });
$('save').onclick = () => { $('msg').textContent = $('cpf').value.length >= 11 ? 'ok' : 'CPF invalid'; };
</script></body></html>`;

/** @type {string} */
const FIDELITY = `<!doctype html><html><head><meta charset="utf-8"><title>Fidelity</title><style>
body{margin:0;font:14px sans-serif}main{padding:60px 16px 0}
@keyframes fade{from{opacity:0}to{opacity:1}}@keyframes spin{to{transform:rotate(360deg)}}
.row{animation:fade 1s both}.spinner{width:20px;height:20px;border:2px solid #333;animation:spin 1s linear infinite}
#bar{position:fixed;top:0;left:0;right:0;height:40px;background:#123}
#fab{position:fixed;right:16px;bottom:16px;width:48px;height:48px}
dialog{width:240px;height:120px}dialog::backdrop{background-color:rgba(0, 0, 0, 0.5)}
</style></head><body>
<header id="bar">Header</header>
<main><div class="row" id="r1">Row one</div><div class="row" id="r2">Row two</div><div id="js" style="opacity:0">JS row</div><div class="spinner" id="spin"></div></main>
<button id="fab">+</button>
<dialog id="dlg"><p>Confirm?</p></dialog>
<script>
const js = document.getElementById('js');
js.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1000 }).onfinish = () => { js.style.opacity = '1'; };
document.getElementById('dlg').showModal();
</script></body></html>`;

/**
 * A page whose script puts links inside links, which the HTML parser never does: a card with a photo and an inner button
 * styled by child, position and sibling selectors, a link two levels deep, and one in a table cell, which the parser keeps.
 * @type {string}
 */
const NESTED = `<!doctype html><html><head><meta charset="utf-8"><title>Nested</title><style>
body{margin:0;font:16px/20px sans-serif}a{color:#123;text-decoration:none}
.card{display:flex;gap:10px;width:600px;padding:12px;margin:10px;background:#eee}.card > *{flex:0 0 auto}
.card > .go{width:120px;padding:8px;background:#0a0;transition:padding 1s}.card > .go + .foot{margin-left:30px}.card > :nth-child(1){width:90px;height:60px;background:#c00}
.stack{display:block;width:300px;padding:4px;background:#ddf}.stack p{margin:0 0 8px}.stack .deep{display:block;height:24px;background:#fc0}
</style></head><body><div id="root"></div><p id="after">After</p>
<script>
const el = (tag, attrs, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };
document.getElementById('root').append(
  el('a', { href: '/card', class: 'card', id: 'outer' }, el('span', { id: 'photo' }), el('a', { href: '/buy', class: 'go', id: 'inner' }, 'Buy ', el('b', { id: 'bold' }, 'now')), el('span', { class: 'foot', id: 'foot' }, 'Foot')),
  el('a', { href: '/stack', class: 'stack', id: 'stack' }, el('p', { id: 'p1' }, 'Text'), el('div', { id: 'box' }, el('a', { href: '/deep', class: 'deep', id: 'deep' }, 'Deep')), el('p', { id: 'p2' }, 'Tail')),
  el('a', { href: '/cell', id: 'celled' }, el('table', {}, el('tbody', {}, el('tr', {}, el('td', { id: 'td' }, el('a', { href: '/in-cell', id: 'incell' }, 'Cell')))))));
</script></body></html>`;

/**
 * A page as tall as several windows whose looks follow the scroll: a hero of 100vh with one text faded by a scroll timeline and
 * one faded by a script, both visible at the top and gone at the end of the scroll (a script that finds nothing to scroll takes it as
 * the end), an overlay the scroll shows, cards revealed when seen and a list requested when seen, answered after 700 ms.
 * @type {string}
 */
const SCROLLY = `<!doctype html><html><head><meta charset="utf-8"><title>Scrolly</title><style>
html{scroll-behavior:smooth}body{margin:0;font:16px/20px sans-serif}.hero{position:relative;height:100vh;background:#246;color:#fff}.hero > *{position:absolute;left:40px;margin:0}
#native{top:100px}#js{top:200px}#veil{inset:0;background:#c00;opacity:0}.card{height:300px;margin:40px;background:#ddd;opacity:0}#half{height:50vh;background:#cfc}
</style></head><body>
<section class="hero" id="hero"><p id="native">Native text</p><p id="js" style="opacity: 1">Script text</p><div id="veil" style="opacity: 0"></div></section>
${Array.from({ length: 5 }, (_, i) => `<div class="card" id="card${i}">Card ${i}</div>`).join('')}
<div id="half">Half</div><p id="low" style="opacity: 1">Low text</p><div id="list">Loading list</div>
<script>
const $ = (i) => document.getElementById(i);
$('native').animate({ opacity: [1, 1, 0], offset: [0, 0.7, 1] }, { fill: 'both', timeline: new ScrollTimeline({ source: document.documentElement }) });
const follow = () => {
  const room = document.documentElement.scrollHeight - innerHeight;
  const p = room > 0 ? scrollY / room : 1;
  for (const i of ['js', 'low']) $(i).style.opacity = String(p < 0.7 ? 1 : 1 - (p - 0.7) / 0.3);
  $('js').style.transform = 'translateY(' + -80 * p + 'px)';
  $('veil').style.opacity = String(p);
};
addEventListener('scroll', follow); addEventListener('resize', follow); follow();
const seen = new IntersectionObserver((list) => list.forEach((e) => {
  if (!e.isIntersecting) return;
  seen.unobserve(e.target);
  if (e.target.id === 'list') fetch('/slow?ms=700').then((r) => r.text()).then((t) => { $('list').textContent = t; });
  else e.target.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 600, delay: 200, fill: 'both' }).onfinish = () => { e.target.style.opacity = '1'; };
}));
document.querySelectorAll('.card, #list').forEach((e) => seen.observe(e));
</script></body></html>`;

/**
 * A page that shows a skeleton until its data arrives, requested 400 ms after the load.
 * @param {string} data address of the data
 * @returns {string}
 */
const LATE = (data) => `<!doctype html><html><head><meta charset="utf-8"><title>Late</title></head><body><p id="out">Skeleton</p>
<script>onload = () => { const end = Date.now() + 400; while (Date.now() < end); fetch('${data}').then((r) => r.text()).then((t) => { document.getElementById('out').textContent = t; }); };</script></body></html>`;

/** A page with a video whose answer never ends and an image of 5 MB sent slowly, both added after the load. */
const HEAVY = `<!doctype html><html><head><meta charset="utf-8"><title>Heavy</title></head><body><p>Heavy</p>
<script>onload = () => document.body.insertAdjacentHTML('beforeend', '<video src="/stream.mp4" autoplay muted></video><img id="huge" src="/img/huge.png" width="800" height="400">');</script></body></html>`;

/** A page whose eight videos ask the server for more connections than a browser opens, with an image after them, all added after the load. */
const THEATER = `<!doctype html><html><head><meta charset="utf-8"><title>Theater</title></head><body><p>Theater</p>
<script>onload = () => {
  document.body.insertAdjacentHTML('beforeend', Array.from({ length: 8 }, (_, i) => '<video src="/stream.mp4?' + i + '" autoplay muted></video>').join(''));
  setTimeout(() => document.body.insertAdjacentHTML('beforeend', '<img id="last" src="/img/after.svg" alt="">'), 100);
};</script></body></html>`;

/**
 * Starts the fixture site on a random local port. `close` stops it and ends every open connection, idle or busy.
 * @returns {Promise<{url: string, close: () => Promise<void>, server: http.Server}>}
 */
function start() {
  const routes = {
    '/app': ['text/html', APP], '/data': ['text/html', DATA], '/one': ['text/html', FLOW('one')], '/two': ['text/html', FLOW('two')], '/steps': ['text/html', STEPS], '/form': ['text/html', FORM], '/fidelity': ['text/html', FIDELITY], '/nested': ['text/html', NESTED], '/scrolly': ['text/html', SCROLLY], '/heavy': ['text/html', HEAVY], '/theater': ['text/html', THEATER], '/img/after.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"/>'], '/late': ['text/html', LATE('/slow?ms=7000')], '/stuck': ['text/html', LATE('/slow?ms=600000')],
    '/css/one.css': ['text/css', '.one{color:#111;background:url(/img/bg.png)}'], '/css/two.css': ['text/css', '.two{color:#222}'],
    '/css/main.css': ['text/css', MAIN_CSS], '/css/base.css': ['text/css', BASE_CSS],
    '/img/bg.png': ['image/png', PNG], '/img/logo.svg': ['image/svg+xml', SVG],
    '/fonts/demo.woff2': ['font/woff2', Buffer.from('wOF2-demo-font')], '/fonts/demo.ttf': ['font/ttf', Buffer.from('ttf-demo-font')],
  };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/test-login') {
      res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=ok; Path=/' });
      return res.end('<p>signed in</p>');
    }
    if (u.pathname === '/secret') {
      server.secretHits = (server.secretHits || 0) + 1;
      res.writeHead(200, { 'content-type': 'text/plain' });
      return res.end('TOPSECRET');
    }
    if (u.pathname === '/busy') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><title>Busy</title><h1 id="busy">Skeleton</h1><script>setInterval(() => fetch("/poll?" + Date.now()), 300)</script>');
    }
    if (u.pathname === '/slowfont') {
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end('<!doctype html><style>@font-face{font-family:Big;src:url(/fonts/big.woff2) format("woff2")}body{font-family:Big}</style><p>Big font</p>');
    }
    if (u.pathname === '/fonts/big.woff2') {
      if (!req.headers['sec-fetch-dest']) return null;
      res.writeHead(200, { 'content-type': 'font/woff2' });
      return res.end(BIG_FONT);
    }
    if (u.pathname === '/slow') {
      const wait = setTimeout(() => { res.writeHead(200, { 'content-type': 'text/plain' }); res.end('Loaded'); }, Number(u.searchParams.get('ms')));
      return res.on('close', () => clearTimeout(wait));
    }
    if (u.pathname === '/stream.mp4' || u.pathname === '/img/huge.png') {
      const size = 5 * 1024 * 1024;
      const part = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
      if (part) {
        res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': `bytes ${part[1]}-${part[2]}/${size}`, 'content-length': part[2] - part[1] + 1 });
        return res.end(Buffer.alloc(part[2] - part[1] + 1));
      }
      res.writeHead(200, { 'content-type': u.pathname === '/stream.mp4' ? 'video/mp4' : 'image/png', 'content-length': size });
      server.sent = server.sent || {};
      const step = setInterval(() => { server.sent[u.pathname] = (server.sent[u.pathname] || 0) + 16384; res.write(Buffer.alloc(16384)); }, 100);
      return res.on('close', () => clearInterval(step));
    }
    if (u.pathname === '/poll') { res.writeHead(200, { 'content-type': 'text/plain' }); return setTimeout(() => res.end('ok'), 250); }
    if (u.pathname === '/navbar') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(NAVBAR); }
    if (u.pathname === '/phonebar') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(PHONEBAR); }
    if (u.pathname === '/navbar-split') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(NAVBAR_SPLIT); }
    if (u.pathname === '/scroll') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(SCROLL(server.address().port)); }
    if (u.pathname === '/twin') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(`<!doctype html><title>Twin</title><link rel="stylesheet" href="http://localhost:${server.address().port}/css/two.css"><p class="two">Twin</p>`); }
    if (u.pathname === '/nextjs') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<!doctype html><title>Next</title><p>Next</p><script src="/_next/static/chunks/main.js"></script>'); }
    if (u.pathname === '/evil') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(EVIL); }
    if (u.pathname === '/secure') {
      if (!/(^|;\s*)sid=ok/.test(req.headers.cookie || '')) { res.writeHead(401, { 'content-type': 'text/html' }); return res.end('<h1 id="denied">Unauthorized</h1>'); }
      res.writeHead(200, { 'content-type': 'text/html' });
      return res.end(SECURE);
    }
    const r = routes[u.pathname];
    if (!r) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': r[0] });
    res.end(r[1]);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${server.address().port}`;
    resolve({ url, server, close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }) });
  }));
}

module.exports = { start, PII };
