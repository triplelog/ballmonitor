// The pictures on the recruiting map cards (/ncaaf_recruiting/): one per map page in
// ballmonitor/web/static/recruiting-maps/, written to ballmonitor/web/static/map-previews/<map>.webp,
// and each map's link-preview picture, <map>-share.jpg (1200 x 630, for /ncaaf_recruiting/map/<slug>/).
// Each page is opened in headless Chrome (from the file, no server) and its own canvas, as first
// drawn, is saved at 640 px wide: so a picture is exactly what the map shows when it opens.
// The blog's embed build (~/Desktop/portfolio/marketing/bench/embeds/extract.py) runs this after writing the maps. Needs node 22+ and Google Chrome
// (CHROME overrides the path). No dependencies.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'ballmonitor', 'web', 'static');
const maps = path.join(root, 'recruiting-maps');
const out = path.join(root, 'map-previews');
const WIDTH = 640, HEIGHT = 390;   // the size written in the cards (web/site/ncaaf_recruiting/index.html)
const chromePath = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!fs.existsSync(chromePath)) { console.error(`no Chrome at ${chromePath} (set CHROME)`); process.exit(1); }

const pages = fs.readdirSync(maps, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'lib')
  .flatMap((d) => fs.readdirSync(path.join(maps, d.name)).filter((f) => f.endsWith('.html')).map((f) => path.join(maps, d.name, f)));

const port = 9300 + Math.floor(Math.random() * 600);
const profile = fs.mkdtempSync('/tmp/bm-map-previews-');
const proc = spawn(chromePath, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--allow-file-access-from-files', 'about:blank'], { stdio: 'ignore' });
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
  await send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 900, deviceScaleFactor: 1, mobile: false });
  fs.mkdirSync(out, { recursive: true });
  const made = new Set();
  for (const page of pages) {
    await send('Page.navigate', { url: pathToFileURL(page).href });
    await sleep(1500);
    // the map's canvas, fitted into a white WIDTH x HEIGHT picture (the maps come in two shapes)
    const r = await send('Runtime.evaluate', { returnByValue: true, expression: `(() => {
      const cv = document.querySelector('body > [data-embed] .cv-wrap canvas');
      if (!cv) return 'no canvas';
      const k0 = +cv.dataset.scale || 1, pw = Math.round(cv.width * k0), ph = Math.round(cv.height * k0);   // lib/hidpi.js draws it larger
      const px = cv.getContext('2d').getImageData(0, 0, pw, ph).data;
      let ink = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] && (px[i] < 240 || px[i + 1] < 240 || px[i + 2] < 240)) ink++;
      if (ink < pw * ph / 20) return 'canvas is blank';
      const c = document.createElement('canvas'); c.width = ${WIDTH}; c.height = ${HEIGHT};
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      const k = Math.min(c.width / cv.width, c.height / cv.height), w = cv.width * k, h = cv.height * k;
      g.imageSmoothingQuality = 'high'; g.drawImage(cv, (c.width - w) / 2, (c.height - h) / 2, w, h);
      // the link-preview picture (1200 x 630, like static/share.png): the map and the site's name
      const s = document.createElement('canvas'); s.width = 1200; s.height = 630;
      const q = s.getContext('2d'); q.fillStyle = '#fff'; q.fillRect(0, 0, s.width, s.height);
      const k2 = Math.min(1160 / cv.width, 570 / cv.height), w2 = cv.width * k2, h2 = cv.height * k2;
      q.imageSmoothingQuality = 'high'; q.drawImage(cv, (s.width - w2) / 2, 12, w2, h2);
      q.fillStyle = '#111'; q.font = '700 26px Helvetica, Arial, sans-serif'; q.textAlign = 'right'; q.textBaseline = 'alphabetic';
      q.fillText('ballmonitor.com', s.width - 28, s.height - 20);
      return [c.toDataURL('image/webp', 0.82), s.toDataURL('image/jpeg', 0.86)];
    })()` });
    const value = r.result && r.result.value;
    const stem = path.basename(page, '.html');
    if (!Array.isArray(value)) { console.error(`${stem}: ${value || JSON.stringify(r)}`); failed = true; continue; }
    for (const [name, url] of [[stem + '.webp', value[0]], [stem + '-share.jpg', value[1]]]) {
      fs.writeFileSync(path.join(out, name), Buffer.from(url.split(',')[1], 'base64'));
      made.add(name);
      console.log(`${name}  ${Math.round(fs.statSync(path.join(out, name)).size / 1024)} KB`);
    }
  }
  for (const f of fs.readdirSync(out)) if (/\.(webp|jpg)$/.test(f) && !made.has(f) && !failed) fs.unlinkSync(path.join(out, f));   // a map that is gone
  ws.close();
} catch (e) { console.error(e.message); failed = true; } finally {
  // Chrome goes on writing to its profile for a moment after it is told to stop
  await new Promise((r) => { proc.once('exit', r); proc.kill(); setTimeout(r, 3000); });
  try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left in /tmp */ }
}
process.exit(failed ? 1 : 0);
