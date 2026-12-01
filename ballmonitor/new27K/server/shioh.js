/*! shioh-turns.mjs v1 — tells Shioh about players' turn-based matches (TURN-EVENTS.md).
 *  Copy it into a game's server (Node 18+, no dependencies; TypeScript can import it as is).
 *
 *    import { createShiohTurns } from './shioh-turns.mjs';
 *    const shioh = createShiohTurns({ game: 'example.com/chess', file: 'data/shioh.json' });
 *
 *    // When a browser hands over the token from "#shioh-connect=…" (with its own player id):
 *    const { handle } = await shioh.link(playerId, token);      // checks it with Shioh first
 *
 *    // Whenever a match changes, for each player in it:
 *    shioh.send(playerId, { match: 'abc', state: 'your_turn', turn: '41', url, opponents, deadline });
 *
 *  Players who never connected cost nothing: send() returns at once. A player's events go out only
 *  when their state or turn changes (so a move by the other player doesn't post anything until
 *  it's their turn), finished/cancelled once. Failed sends wait and retry for a day; a token Shioh
 *  refuses (revoked) is forgotten.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const DAY = 24 * 60 * 60 * 1000;

export function createShiohTurns({ game, file, api = 'https://shioh.com', fetch: fetchFn = globalThis.fetch, now = () => Date.now(), log = console, retryMs = 60_000 }) {
	if (!/^[a-z0-9.-]+\.[a-z]{2,}(\/[a-z0-9._-]+)*$/.test(game)) throw new Error(`shioh-turns: game must look like "example.com/id" (got ${game})`);
	const base = api.replace(/\/+$/, '');
	/** { players: { [playerKey]: { token, handle, sent: { [match]: "state|turn" } } } } */
	let data = { players: {} };
	try {
		data = JSON.parse(readFileSync(file, 'utf8'));
		data.players ??= {};
	} catch {
		/* first run */
	}
	const save = () => {
		mkdirSync(dirname(file), { recursive: true });
		writeFileSync(file + '.tmp', JSON.stringify(data));
		renameSync(file + '.tmp', file);
	};
	const queue = []; // { key, body, until }
	let timer = null;

	async function call(method, path, token, body) {
		const res = await fetchFn(base + path, {
			method,
			headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
			body: body ? JSON.stringify(body) : undefined
		});
		let json = null;
		try {
			json = await res.json();
		} catch {
			/* not JSON */
		}
		return { status: res.status, json };
	}

	function schedule() {
		if (timer || !queue.length) return;
		timer = setTimeout(async () => {
			timer = null;
			await flush();
			schedule();
		}, retryMs);
		timer.unref?.();
	}

	async function post(key, body, requeue = true) {
		const p = data.players[key];
		if (!p) return { ok: false, status: 'off' };
		try {
			const r = await call('POST', '/api/v1/games/events', p.token, body);
			if (r.status === 401 || r.status === 403) {
				log.warn?.(`shioh-turns: Shioh refused ${key}'s token (${r.status}); forgetting it`);
				delete data.players[key];
				save();
				return { ok: false, status: 'revoked' };
			}
			if (r.status >= 500) throw new Error(`Shioh answered ${r.status}`);
			return { ok: r.status < 300, status: r.json?.status ?? String(r.status), detail: r.json };
		} catch (e) {
			if (requeue) {
				queue.push({ key, body, until: now() + DAY });
				schedule();
			}
			return { ok: false, status: 'queued', error: e.message };
		}
	}

	async function flush() {
		const items = queue.splice(0);
		for (const it of items) {
			if (it.until < now() || !data.players[it.key]) continue;
			const r = await post(it.key, it.body, false);
			if (r.status === 'queued') queue.push(it); // still unreachable: try again later, same deadline
		}
	}

	return {
		/** Checks the token with Shioh (GET /api/v1/me) and remembers it for this player. */
		async link(key, token) {
			key = String(key);
			if (!key || typeof token !== 'string' || !/^shi_[\w-]{20,}$/.test(token)) throw new Error('That is not a Shioh token.');
			const r = await call('GET', '/api/v1/me', token);
			if (r.status !== 200 || !r.json?.handle) throw new Error('Shioh did not accept that token.');
			if (r.json.game && r.json.game !== game) throw new Error(`That token is for ${r.json.game}, not ${game}.`);
			data.players[key] = { token, handle: r.json.handle, sent: data.players[key]?.sent ?? {} };
			save();
			return { handle: r.json.handle };
		},
		unlink(key) {
			if (data.players[String(key)]) {
				delete data.players[String(key)];
				save();
			}
		},
		/** The Shioh handle a player connected as, or null. */
		linked(key) {
			return data.players[String(key)]?.handle ?? null;
		},
		/**
		 * One match's state for one player. Posts only when the state or turn changed since the last
		 * post for that player and match (`force` posts anyway). Never throws.
		 */
		async send(key, ev, { force = false } = {}) {
			key = String(key);
			const p = data.players[key];
			if (!p || !ev?.match || !ev.state) return { ok: false, status: 'off' };
			const mark = `${ev.state}|${ev.turn ?? ''}`;
			if (!force && p.sent[ev.match] === mark) return { ok: true, status: 'unchanged' };
			p.sent[ev.match] = mark;
			if (ev.state === 'finished' || ev.state === 'cancelled') {
				// Keep the list small: a finished match never changes again.
				const keys = Object.keys(p.sent);
				if (keys.length > 500) for (const k of keys.slice(0, keys.length - 500)) delete p.sent[k];
			}
			save();
			const body = { id: `${ev.match}:${mark}`, ...ev, game };
			return post(key, body);
		},
		flush,
		/** For tests and shutdown. */
		pending: () => queue.length
	};
}
