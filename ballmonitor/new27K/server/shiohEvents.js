// What to tell Shioh about a multiplayer game (shioh.com, integrations/turns/TURN-EVENTS.md):
// one event per player in it, for players who connected 27K to Shioh (server/shioh.js keeps them
// and posts only when a player's state or turn changes). A player on both sides of their own game
// is left out: there is nobody to wait for.

import { ordinal } from '../src/engine/game.js';

export function seatEvents(rec, gameUrl) {
    const out = [];
    const team = (k) => rec.league?.teams?.[rec.state?.sides?.[k]?.teamId];
    const abbr = (k) => team(k)?.abbr ?? k;
    const players = new Map();
    for (const k of ['home', 'away']) {
        const id = rec.seats[k]?.playerId;
        if (!id) continue;
        players.set(id, [...(players.get(id) ?? []), k]);
    }
    for (const [playerId, mine] of players) {
        if (mine.length === 2) continue;
        const key = mine[0];
        const other = key === 'home' ? 'away' : 'home';
        const s = rec.state;
        const score = `${s.score?.[key] ?? 0}–${s.score?.[other] ?? 0}`;
        let ev;
        if (rec.status === 'waiting') {
            ev = { state: 'open', joinable: true, summary: 'Waiting for an opponent' };
        } else if (rec.status === 'active') {
            const mineNow = rec.turn?.key === key;
            const what = !mineNow ? '' : rec.turn.phase === 'manage' ? ' · set your lineup' : ' · you pitch';
            ev = {
                state: mineNow ? 'your_turn' : 'waiting',
                turn: rec.turn ? `${rec.turn.half}:${rec.turn.phase}` : undefined,
                deadline: rec.turn?.deadline ?? undefined,
                summary: `${s.half === 'top' ? 'Top' : 'Bottom'} ${ordinal(s.inning)}, ${score}${what}`,
            };
        } else if (rec.cancelled) {
            ev = { state: 'cancelled', summary: 'Cancelled before anyone joined' };
        } else {
            const w = rec.result?.winner;
            ev = {
                state: 'finished',
                summary: rec.resigned ? `${rec.seats[rec.resigned]?.name ?? 'A player'} resigned · ${score}` : `Final, ${score}`,
                result: { outcome: w ? (w === key ? 'win' : 'loss') : null, score },
            };
        }
        out.push({
            playerId,
            event: {
                match: rec.id,
                url: `${gameUrl}#join=${rec.code}`,
                title: `${abbr('away')} @ ${abbr('home')} · ${rec.settings.innings} inn`,
                opponents: rec.seats[other] ? [{ name: rec.seats[other].name }] : [],
                ...ev,
            },
        });
    }
    return out;
}
