// Telling Shioh about turns: every saved change gives each connected player one event (open while
// waiting for an opponent, your_turn / waiting while playing, finished with the result), and the
// helper posts only when a player's state or turn changes.
//   node test/shioh.js

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMpStore } from '../server/mp.js';
import { seatEvents } from '../server/shiohEvents.js';
import { createShiohTurns } from '../server/shioh.js';

let failures = 0;
const check = (name, cond, detail = '') => {
    if (cond) console.log(`ok   ${name}`);
    else { failures += 1; console.error(`FAIL ${name} ${detail}`); }
};

const URL_ = 'https://ballmonitor.com/27k/';
const TOKEN = 'shi_' + 'k'.repeat(32);
const posts = [];
const fakeFetch = async (url, init) => {
    const path = new URL(url).pathname;
    if (path === '/api/v1/me') return { status: 200, json: async () => ({ handle: 'rmw', game: 'ballmonitor.com/27k' }) };
    posts.push(JSON.parse(init.body));
    return { status: 200, json: async () => ({ status: 'created' }) };
};
const dir = mkdtempSync(join(tmpdir(), '27k-shioh-'));
const shioh = createShiohTurns({ game: 'ballmonitor.com/27k', file: join(dir, 'shioh.json'), api: 'https://shioh.test', fetch: fakeFetch, log: { warn() {} } });
const last = new Map();   // playerId -> last event
const store = createMpStore({
    dir: join(dir, 'mp'),
    onChange: (rec) => { for (const { playerId, event } of seatEvents(rec, URL_)) { last.set(playerId, event); void shioh.send(playerId, event); } },
});
const settle = () => new Promise((r) => setTimeout(r, 10));

const a = 'player-ann-00000001';
const b = 'player-ben-00000002';
await shioh.link(a, TOKEN);
check('a connected player is remembered', shioh.linked(a) === 'rmw');

let v = store.create({ playerId: a, name: 'Ann', level: 'hs', innings: 3, side: 'home', timeLimit: 600 });
await settle();
check('a new game is open for its host', last.get(a)?.state === 'open' && last.get(a).joinable === true);
check('the link opens the game', last.get(a)?.url === `${URL_}#join=${v.code}`);

v = store.join(v.code, { playerId: b, name: 'Ben' });
await settle();
check('once joined, the away side manages first: Ben’s turn', last.get(b)?.state === 'your_turn' && last.get(b).turn === '1top:manage');
check('… and Ann waits, against Ben', last.get(a)?.state === 'waiting' && last.get(a).opponents[0]?.name === 'Ben');
check('a turn with a time limit has a deadline', typeof last.get(b)?.deadline === 'number');

const before = posts.length;
store.get(v.id, a);   // reading a game saves nothing
await settle();
check('nothing is posted when nothing changed', posts.length === before);

v = store.resign(v.id, { playerId: b });
await settle();
check('a resignation finishes the game: Ann wins', last.get(a)?.state === 'finished' && last.get(a).result?.outcome === 'win');
check('… and Ben loses', last.get(b)?.state === 'finished' && last.get(b).result?.outcome === 'loss');

// Only Ann connected: Shioh hears about her side only, once per change of state.
check('only connected players are posted', posts.every((p) => p.game === 'ballmonitor.com/27k') && posts.map((p) => p.state).join(',') === 'open,waiting,finished', posts.map((p) => p.state).join(','));

const solo = store.create({ playerId: a, name: 'Ann', level: 'hs', innings: 3, side: 'home', both: true });
check('a game against yourself tells Shioh nothing', seatEvents({ ...solo, seats: { home: { playerId: a, name: 'Ann' }, away: { playerId: a, name: 'Ann' } }, league: null, state: solo.state }, URL_).length === 0);

if (failures) { console.error(`${failures} failed`); process.exit(1); }
console.log('shioh: all passed');
