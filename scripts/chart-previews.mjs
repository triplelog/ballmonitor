// The baseball charts' ready-made pictures: ballmonitor/web/static/chart-previews/<id>.webp (960 x 720, on
// the chart's page until Python has drawn the real one) and <id>-share.jpg (1200 x 630, its link preview).
// Each chart of web/charts.toml is drawn exactly as a visitor's browser draws it (pyslots' form, Pyodide
// from jsDelivr) in headless Chrome. index.json records what each picture was drawn from: a chart whose
// template, data or formulas change loses its picture until this is run again (web/charts.py `pictures`,
// tests/test_chart_pages.py).
//   node scripts/chart-previews.mjs            the ones that are missing or out of date
//   node scripts/chart-previews.mjs --all      every one
// Needs node 22+, Google Chrome (CHROME overrides the path) and the project's Python (.venv, or PYTHON).
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chartsDir = path.join(root, 'ballmonitor', 'charts');
const out = path.join(root, 'ballmonitor', 'web', 'static', 'chart-previews');
const indexFile = path.join(out, 'index.json');
const chromePath = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!fs.existsSync(chromePath)) { console.error(`no Chrome at ${chromePath} (set CHROME)`); process.exit(1); }
const venv = path.join(root, '.venv', 'bin', 'python');
const python = process.env.PYTHON || (fs.existsSync(venv) ? venv : 'python3');
const charts = JSON.parse(execFileSync(python, ['-m', 'ballmonitor.web.charts'], { cwd: root, encoding: 'utf8' }));
fs.mkdirSync(out, { recursive: true });
const index = fs.existsSync(indexFile) ? JSON.parse(fs.readFileSync(indexFile, 'utf8')) : {};
const files = (id) => [`${id}.webp`, `${id}-share.jpg`].map((f) => path.join(out, f));
const todo = charts.filter((c) => process.argv.includes('--all') || index[c.id] !== c.key || !files(c.id).every((f) => fs.existsSync(f)));

// the charts' own files at /charts/, and a page with the form's script on it
const types = { '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv', '.py': 'text/plain', '.woff2': 'font/woff2' };
const server = http.createServer((q, r) => {
  const url = decodeURIComponent(q.url.split('?')[0]);
  if (url === '/') { r.writeHead(200, { 'content-type': 'text/html' }); return r.end('<!doctype html><meta charset="utf-8"><body><script src="/charts/embed/pyslots-embed.js"></script>'); }
  const f = path.join(chartsDir, path.normalize(url.replace(/^\/charts\//, '/')));
  if (!f.startsWith(chartsDir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(r);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const site = `http://127.0.0.1:${server.address().port}/`;

const port = 9300 + Math.floor(Math.random() * 600);
const profile = fs.mkdtempSync('/tmp/bm-chart-previews-');
const proc = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = false;
try {
  let list;
  for (let i = 0; i < 100 && !list; i++) { try { list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json(); } catch { await sleep(100); } }
  if (!list) throw new Error('Chrome did not start');
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const waiting = {};
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && waiting[m.id]) { waiting[m.id](m.result ?? m.error); delete waiting[m.id]; } };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; waiting[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Page.enable'); await send('Runtime.enable');
  await send('Page.navigate', { url: site });
  for (let i = 0; i < 100; i++) {
    const r = await send('Runtime.evaluate', { returnByValue: true, expression: '!!window.Pyslots' });
    if (r.result?.value) break;
    await sleep(100);
  }
  for (const c of todo) {   // one after another: Python is loaded once and stays
    const r = await send('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `(async () => {
      const c = ${JSON.stringify(c)}, host = document.createElement('div');
      document.body.replaceChildren(host);
      await Pyslots.mount(host, { site: new URL('/charts/', location.href).href, template: c.template, title: c.title, formulas: c.formulas });
      let img;
      for (let i = 0; i < 600 && !(img = host.querySelector('.pse-out:not(.stale) img'))?.naturalWidth; i++) await new Promise((r) => setTimeout(r, 100));
      if (!img?.naturalWidth) return 'no chart: ' + (host.querySelector('.pse-out')?.textContent || 'nothing drawn').slice(0, 300);
      const draw = (w, h, k, x, y, mark) => {
        const cv = Object.assign(document.createElement('canvas'), { width: w, height: h }), g = cv.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
        g.imageSmoothingQuality = 'high'; g.drawImage(img, x, y, img.naturalWidth * k, img.naturalHeight * k);
        if (mark) { g.fillStyle = '#111'; g.font = '700 22px Helvetica, Arial, sans-serif'; g.textAlign = 'right'; g.fillText('ballmonitor.com', w - 20, h - 18); }
        return cv;
      };
      const fit = Math.min(960 / img.naturalWidth, 720 / img.naturalHeight), k = 614 / img.naturalHeight;
      return [draw(960, 720, fit, (960 - img.naturalWidth * fit) / 2, 0).toDataURL('image/webp', 0.82),
        draw(1200, 630, k, (1200 - img.naturalWidth * k) / 2 - 60, 8, true).toDataURL('image/jpeg', 0.86)];
    })()` });
    const value = r.result?.value;
    if (!Array.isArray(value)) { console.error(`${c.id}: ${value || JSON.stringify(r).slice(0, 300)}`); failed = true; continue; }
    files(c.id).forEach((f, i) => fs.writeFileSync(f, Buffer.from(value[i].split(',')[1], 'base64')));
    index[c.id] = c.key;
    console.log(`${c.id}  ${files(c.id).map((f) => Math.round(fs.statSync(f).size / 1024) + ' KB').join(', ')}`);
  }
  // charts that are gone
  const ids = new Set(charts.map((c) => c.id));
  for (const f of fs.readdirSync(out)) if (/\.(webp|jpg)$/.test(f) && !ids.has(f.replace(/(-share\.jpg|\.webp)$/, ''))) fs.unlinkSync(path.join(out, f));
  fs.writeFileSync(indexFile, JSON.stringify(Object.fromEntries(Object.entries(index).filter(([k]) => ids.has(k)).sort()), null, 1) + '\n');
  ws.close();
} catch (e) { console.error(e.message); failed = true; } finally {
  server.close();
  await new Promise((r) => { proc.once('exit', r); proc.kill(); setTimeout(r, 3000); });
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left in /tmp */ }
}
console.log(`${todo.length} drawn, ${charts.length} charts`);
process.exit(failed ? 1 : 0);
