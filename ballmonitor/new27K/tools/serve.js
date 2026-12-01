// The 27K server: the static game files plus the multiplayer API.
//   node tools/serve.js [port=8027]
// Settings (environment variables):
//   PORT          port (default 8027)
//   HOST          address to listen on (default: every interface, so others
//                 on your network can join; use 127.0.0.1 behind a proxy)
//   MP_DATA_DIR   where multiplayer games are kept (default data/mp)
//   ADMIN_TOKEN   enables GET /api/mp/admin/games/<id>/pitches?token=…
//   TRUST_PROXY   set to 1 behind a reverse proxy (rate limits by X-Forwarded-For)
//   ALLOW_ORIGINS other sites whose copy of the game may use this server's
//                 multiplayer, comma-separated, e.g.
//                 https://ballmonitor.com,https://html-classic.itch.zone
//   SHIOH_API     where players' Shioh accounts live (default https://shioh.com)
//   SHIOH_GAME_URL the page "your turn" links open (default https://ballmonitor.com/27k/)
//   SHIOH_FILE    where connected players' Shioh tokens are kept (default data/shioh.json)
// See docs/hosting.md.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMpStore, MpError } from '../server/mp.js';
import { createShiohTurns } from '../server/shioh.js';
import { seatEvents } from '../server/shiohEvents.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = Number(process.argv[2] ?? process.env.PORT ?? 8027);
const host = process.env.HOST || undefined;
const types = {
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
// Players who connected 27K to Shioh (Shioh → Settings → Games) hear about their turns there.
const mpDir = process.env.MP_DATA_DIR || join(root, 'data', 'mp');
const shiohGameUrl = process.env.SHIOH_GAME_URL || 'https://ballmonitor.com/27k/';
const shioh = createShiohTurns({
    game: 'ballmonitor.com/27k',
    file: process.env.SHIOH_FILE || join(dirname(mpDir), 'shioh.json'),   // not in mpDir: every .json there is a game
    api: process.env.SHIOH_API || 'https://shioh.com',
});
const tellShioh = (rec, force = false, only = null) => {
    for (const { playerId, event } of seatEvents(rec, shiohGameUrl)) {
        if (!only || only === playerId) void shioh.send(playerId, event, { force });
    }
};
const mp = createMpStore({ dir: mpDir, onChange: (rec) => tellShioh(rec) });
// Month-old games are cleared at start-up and every hour after.
setInterval(() => mp.expire(), 3600 * 1000).unref();

// A simple per-address rate limit on the API: a bucket of 60 requests
// refilling at 20 a second.
const buckets = new Map();
function allowed(req) {
    const ip = (process.env.TRUST_PROXY && req.headers['x-forwarded-for']?.split(',')[0].trim()) || req.socket.remoteAddress;
    const t = Date.now();
    const b = buckets.get(ip) ?? { tokens: 60, at: t };
    b.tokens = Math.min(60, b.tokens + ((t - b.at) / 1000) * 20);
    b.at = t;
    buckets.set(ip, b);
    if (b.tokens < 1) return false;
    b.tokens -= 1;
    return true;
}
setInterval(() => { const cut = Date.now() - 60000; for (const [ip, b] of buckets) if (b.at < cut) buckets.delete(ip); }, 60000).unref();

function sendJSON(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    // every answer carries the server's time: turn deadlines are counted against it, not the browser's clock
    res.end(JSON.stringify(body && typeof body === 'object' && !Array.isArray(body) ? { ...body, now: Date.now() } : body));
}

async function readBody(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
        size += chunk.length;
        if (size > 4_000_000) throw new MpError(413, 'Too large.');
        chunks.push(chunk);
    }
    if (!chunks.length) return {};
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        throw new MpError(400, 'Bad JSON.');
    }
}

// A copy of the game on another site (ballmonitor.com, itch.io's game
// frame) may call the API only if its address is listed in ALLOW_ORIGINS.
// Browsers enforce this; the player id travels in a header, never a cookie.
const allowOrigins = new Set((process.env.ALLOW_ORIGINS ?? '').split(',').map((s) => s.trim().replace(/\/+$/, '')).filter(Boolean));
function cors(req, res) {
    const origin = req.headers.origin;
    res.setHeader('Vary', 'Origin');
    if (!origin || !allowOrigins.has(origin)) return;
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Player-Id');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '86400');
}

async function api(req, res, url) {
    const parts = url.pathname.split('/').filter(Boolean).slice(2);   // after /api/mp
    const method = req.method;
    cors(req, res);
    if (method === 'OPTIONS') { res.writeHead(204).end(); return; }   // the browser asking permission first
    try {
        if (!allowed(req)) throw new MpError(429, 'Too many requests; slow down.');
        if (parts[0] === 'ping') return sendJSON(res, 200, { ok: true });
        if (parts[0] === 'admin') {
            const token = process.env.ADMIN_TOKEN;
            if (!token || url.searchParams.get('token') !== token) throw new MpError(403, 'Forbidden.');
            if (parts[1] === 'games' && parts[3] === 'pitches') return sendJSON(res, 200, { pitches: mp.pitchLog(parts[2]) });
            throw new MpError(404, 'Not found.');
        }
        // The player id is a secret: sent in a header, never in a URL.
        const player = req.headers['x-player-id'] ?? '';
        // Shioh: GET who this player is connected as; POST { token } connects (the browser got the
        // token from Shioh in #shioh-connect=…); POST /off forgets it.
        if (parts[0] === 'shioh') {
            if (String(player).length < 8) throw new MpError(400, 'Missing player id.');
            if (method === 'GET') return sendJSON(res, 200, { handle: shioh.linked(player) });
            if (method === 'POST' && parts[1] === 'off') { shioh.unlink(player); return sendJSON(res, 200, { handle: null }); }
            if (method === 'POST') {
                const body = await readBody(req);
                let linked;
                try { linked = await shioh.link(player, body.token); } catch (e) { throw new MpError(400, e.message); }
                for (const rec of mp.gamesOf(player)) tellShioh(rec, true, player);   // the games already going
                return sendJSON(res, 200, linked);
            }
            throw new MpError(404, 'Not found.');
        }
        if (parts[0] !== 'games') throw new MpError(404, 'Not found.');
        const id = parts[1];
        const action = parts[2];
        if (!id && method === 'GET') return sendJSON(res, 200, { games: mp.list(player) });
        if (!id && method === 'POST') return sendJSON(res, 200, { game: mp.create({ ...(await readBody(req)), playerId: player }) });
        if (id && !action && method === 'GET') return sendJSON(res, 200, { game: mp.get(id, player, { league: url.searchParams.has('full') }) });
        if (action === 'join' && method === 'POST') return sendJSON(res, 200, { game: mp.join(id, { ...(await readBody(req)), playerId: player }) });
        if (action === 'pitch' && method === 'POST') return sendJSON(res, 200, mp.pitch(id, { ...(await readBody(req)), playerId: player }));
        if (action === 'action' && method === 'POST') return sendJSON(res, 200, { game: mp.action(id, { ...(await readBody(req)), playerId: player }) });
        if (action === 'resign' && method === 'POST') return sendJSON(res, 200, { game: mp.resign(id, { ...(await readBody(req)), playerId: player }) });
        throw new MpError(404, 'Not found.');
    } catch (e) {
        if (e instanceof MpError) return sendJSON(res, e.status, { error: e.message, ...e.extra });
        console.error(e);
        return sendJSON(res, 500, { error: 'Server error.' });
    }
}

// Only the game's own files are served: the page, its styles and sources,
// and the two libraries it loads. Everything else in the folder (saved
// multiplayer games in data/, the server's code, git history) is not.
// Names are matched exactly, so "/Data/…" on a case-blind disk gets nothing.
const PUBLIC = [/^\/index\.html$/, /^\/favicon\.svg$/, /^\/css\//, /^\/src\//, /^\/node_modules\/mathzetta\//, /^\/node_modules\/@mathzetta\/inlinemath\//];

createServer(async (req, res) => {
    let url;
    let path;
    try {
        url = new URL(req.url, 'http://x');
        path = decodeURIComponent(url.pathname);
    } catch {
        res.writeHead(400).end('Bad request');     // a malformed address
        return;
    }
    if (url.pathname.startsWith('/api/mp/')) return api(req, res, url);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(root, path));
    const rel = '/' + file.slice(root.length).replace(/^[\\/]+/, '').replaceAll('\\', '/');
    if (!file.startsWith(root) || path.includes('\0') || !PUBLIC.some((re) => re.test(rel))) {
        res.writeHead(404).end('Not found');
        return;
    }
    try {
        const body = await readFile(file);
        res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(body);
    } catch {
        res.writeHead(404).end('Not found');
    }
}).listen(port, host, () => {
    console.log(`27K at http://localhost:${port}/`);
    for (const list of Object.values(networkInterfaces())) {
        for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) console.log(`   on your network: http://${a.address}:${port}/`);
    }
});
