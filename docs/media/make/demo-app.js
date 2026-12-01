'use strict';
const http = require('http');

const PEOPLE = [
  ['Fernanda Lima', 'fernanda.lima@acme.test', '529.982.247-25', '(27) 99876-5432', 'R$ 12.480,00'],
  ['Ricardo Teixeira', 'ricardo.t@acme.test', '390.533.447-05', '(11) 98123-4471', 'R$ 3.215,90'],
  ['Juliana Albuquerque', 'ju.albuquerque@acme.test', '111.444.777-35', '(21) 99654-1180', 'R$ 41.002,15'],
  ['Marcos Vinícius Rocha', 'marcos.rocha@acme.test', '248.438.034-80', '(31) 98777-2093', 'R$ 780,40'],
  ['Patrícia Nogueira', 'patricia.n@acme.test', '070.680.938-68', '(41) 99102-3348', 'R$ 9.120,75'],
];

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Customers · Acme CRM</title><style>
*{box-sizing:border-box}body{margin:0;font:14px/1.45 Inter,"Segoe UI",system-ui,sans-serif;color:#0f172a;background:#f1f5f9}
.top{height:56px;background:#4f46e5;color:#fff;display:flex;align-items:center;justify-content:space-between;padding:0 24px}
.top b{font-size:17px}.me{display:flex;align-items:center;gap:10px}.av{width:30px;height:30px;border-radius:50%;background:#a5b4fc;color:#312e81;display:flex;align-items:center;justify-content:center;font-weight:700}
.wrap{padding:22px 24px;display:grid;grid-template-columns:1fr 280px;gap:18px}
.card{background:#fff;border-radius:12px;box-shadow:0 1px 3px #0f172a14;padding:16px 18px}
h1{font-size:20px;margin:0 0 12px}table{width:100%;border-collapse:collapse}th{text-align:left;font-size:12px;color:#64748b;font-weight:600;padding:8px 6px;border-bottom:1px solid #e2e8f0}
td{padding:10px 6px;border-bottom:1px solid #f1f5f9}td.n{font-weight:600}.pill{background:#dcfce7;color:#166534;border-radius:999px;padding:2px 8px;font-size:12px}
.out{color:#c7d2fe;font-size:12px;text-decoration:none;margin-left:6px}.k{color:#64748b;font-size:12px}.v{font-size:24px;font-weight:700;margin-bottom:10px}
</style></head><body>
<div class="top"><b>◆ Acme CRM</b><div class="me"><span>Fernanda Lima</span><span class="av">FL</span><a class="out" href="/logout">Sign out</a></div></div>
<div class="wrap"><div class="card"><h1>Customers</h1><table><thead><tr><th>Name</th><th>E-mail</th><th>CPF</th><th>Phone</th><th>Balance</th></tr></thead><tbody>
${PEOPLE.map((p) => `<tr><td class="n">${p[0]}</td><td>${p[1]}</td><td>${p[2]}</td><td>${p[3]}</td><td>${p[4]}</td></tr>`).join('')}
</tbody></table></div>
<div class="card"><div class="k">Active customers</div><div class="v">1,284</div><div class="k">Revenue by month</div><canvas id="c" width="244" height="120"></canvas></div></div>
<script>const g=document.getElementById('c').getContext('2d');[40,62,55,80,72,98].forEach((h,i)=>{g.fillStyle=i===5?'#4f46e5':'#a5b4fc';g.fillRect(8+i*39,120-h,28,h);});</script>
</body></html>`;

/**
 * Creates the demo customers app used for the README media.
 * @returns {http.Server}
 */
function createApp() {
  return http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(PAGE);
  });
}

module.exports = { createApp };
