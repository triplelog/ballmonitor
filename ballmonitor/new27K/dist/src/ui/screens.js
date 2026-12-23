// Menu, quick-game setup and the lineup card.

import { Game } from '../engine/game.js';
import { PITCH_TYPES } from '../engine/data.js';
import { defaultLineup, playerName, teamName } from '../engine/league.js';
import { esc } from './storage.js';
import { bestWorst } from './scouting.js';
import { CHALLENGE_BY_ID, CHALLENGES } from '../engine/challenges.js';
import { HOW_TO_STEPS } from './help.js';
import { settingsHTML, applySetting } from './settings.js';
import { PlateView } from './plate.js';
import { frameStep, releasePoint } from './motion.js';
import { CONFIG } from '../config.js';

// Inside itch.io's game frame the player is already on the itch page: no "support" link
// there, and no link back to ballmonitor.com (the game's home on the site is /27k/).
const ON_ITCH = /(^|\.)itch\.zone$/.test(location.hostname);

export const rating = (v) => `<span class="rating ${v >= 65 ? 'hi' : v <= 40 ? 'lo' : ''}">${v}</span>`;

export const pitchChip = (type) => {
    const t = PITCH_TYPES[type];
    return `<span class="chip" style="background:${t.color}" title="${esc(type)}">${t.abbr}</span>`;
};

const DIFFICULTIES = ['Rookie', 'Pro', 'All-Star', 'MVP', 'Chaos'];
const INNINGS = [1, 3, 5, 7, 9];

export function renderMenu(app) {
    // One Continue button per mode with a game in progress.
    const saved = app.savedGames();
    const savedLabel = ({ kind, saved: sv }) => {
        // Career and season games use their own leagues, so name the kind of
        // game rather than looking up teams in the quick-game league.
        const st = sv.state;
        const where = `${st.half === 'top' ? 'top' : 'bottom'} ${st.inning}`;
        if (kind === 'career') return `Career start, ${where}`;
        if (kind === 'season') return `Season game, ${where}`;
        const a = app.league.teams[st.sides.away.teamId];
        const h = app.league.teams[st.sides.home.teamId];
        return `${st.challengeId ? `${CHALLENGE_BY_ID[st.challengeId]?.name}: ` : ''}${a?.abbr ?? 'Away'} ${st.score.away} – ${h?.abbr ?? 'Home'} ${st.score.home}, ${where}`;
    };
    const p = app.prefs;
    const you = app.league.teams[p.userTeamId];
    const opp = app.league.teams[p.oppTeamId];
    const next = `${you.city} vs ${opp.city} · ${p.innings} inning${p.innings === 1 ? '' : 's'} · ${DIFFICULTIES[p.difficulty - 1]}`;
    const mode = (go, icon, name, desc, attrs = `data-go="${go}"`) =>
        `<button class="mode" ${attrs}><span class="icon" aria-hidden="true">${icon}</span><span><b>${name}</b><small>${desc}</small></span></button>`;
    app.root.innerHTML = `
    <div class="menu">
        ${ON_ITCH ? '' : '<a class="back-site" href="../" title="Back to Ball Monitor">← Ball Monitor</a>'}
        <div class="hero">
            <canvas aria-hidden="true"></canvas>
            <h1 class="logo">27K</h1>
        </div>
        <p class="tag">Pick your pitches, track the moving strike zone, and paint the corners.</p>
        <div class="menu-buttons">
            ${saved.map((sv, i) => `<button class="${i ? '' : 'primary '}big" data-go="continue" data-kind="${sv.kind}">Continue<small>${esc(savedLabel(sv))}</small></button>`).join('')}
            <button class="${saved.length ? '' : 'primary '}big" data-act="play-now">${saved.length ? 'New quick game' : 'Play ball'}<small>${esc(next)}</small></button>
            <button class="link" data-go="quick">Change teams, innings and difficulty</button>
        </div>
        <div class="modes">
            ${mode('season', '🏆', 'Season', 'Run one team through a whole schedule and the playoffs, from youth ball to the pros.')}
            ${mode('careers', '⭐', 'Career', 'One pitcher, from 12 years old to retirement: his starts, his training, his contracts.')}
            ${mode('challenges', '🎯', 'Challenges & Achievements', `${CHALLENGES.length} jams to pitch your way out of, for up to three stars each.`)}
            ${mode('multiplayer', '👥', 'Multiplayer', app.mpOn ? MP_WORDS : 'Offline right now.', `id="menu-mp" ${app.mpOn ? 'data-go="multiplayer"' : 'disabled'}`)}
            ${mode('lab', '🧪', 'Formula Lab', 'Change the rules: every one of them is a formula you can edit.')}
        </div>
        <div class="panel howto">
            <h2>How to pitch</h2>
            <ol>${HOW_TO_STEPS}</ol>
        </div>
        <p class="credit">Every rule in the game runs on a live formula powered by <a href="https://mathzetta.com/" target="_blank" rel="noopener">MathZetta</a>—tweak them anytime in the Formula Lab.</p>
        ${CONFIG.supportPage && !ON_ITCH ? `<p class="credit support">27K is free to play. If you’re having fun, you can <a href="${esc(CONFIG.supportPage)}" target="_blank" rel="noopener">support it on itch.io</a> (pay what you want).</p>` : ''}
    </div>`;
    // Multiplayer opens once its server has answered.
    if (!app.mpOn) app.mpCheck?.then((on) => {
        const btn = document.getElementById('menu-mp');
        if (!on || !btn) return;
        btn.disabled = false;
        btn.dataset.go = 'multiplayer';
        btn.querySelector('small').textContent = MP_WORDS;
    });
    app.root.querySelector('.menu').addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        if (btn.dataset.go) app.go(btn.dataset.go, btn.dataset.kind ? { kind: btn.dataset.kind } : undefined);
        else if (btn.dataset.act === 'play-now') startQuickGame(app);
    });
    return ballparkPicture(app.root.querySelector('.hero canvas'), opp.color);
}
const MP_WORDS = 'Pitch against a friend, live or a half-inning at a time.';

// The menu's picture: the ballpark, with the pitcher throwing now and then. Returns its cleanup.
function ballparkPicture(canvas, color) {
    // The picture fills its box: the middle of the park, from the lights down to the mound.
    const box = canvas.parentElement.getBoundingClientRect();
    const height = 36.5;
    const half = Math.max(12, height * box.width / box.height / 2);
    const plate = new PlateView(canvas, { left: -half, right: half, top: 28.5, bottom: 28.5 - height });
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const WIND = 0.5, FLY = 0.9, EVERY = 3.6;
    const release = releasePoint('R');
    let t = calm ? 0 : -1.2;       // seconds since he started his motion
    let to = { x: 5, y: 4 };
    let raf = 0;
    let last = performance.now();
    const paint = () => {
        const p = (t - WIND) / FLY;
        plate.drawScene({
            pitcher: { throws: 'R', color, t: t < 0 ? 0 : t < WIND ? t / WIND : 1 + (t - WIND) / 0.4 },
            flight: p > 0 && p < 1 ? { release, from: { x: to.x * 0.8, y: to.y + 6 }, to, p, color: '#e5484d' } : null,
        });
    };
    const frame = (now) => {
        raf = requestAnimationFrame(frame);
        t += frameStep(now, last);
        last = now;
        if (t > EVERY - 1.2) {
            t = -1.2;
            to = { x: (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 8), y: Math.random() * 12 - 4 };
        }
        paint();
    };
    paint();
    if (!calm) raf = requestAnimationFrame(frame);
    const onResize = () => { plate.view = { ...plate.view }; plate.resize(); paint(); };
    window.addEventListener('resize', onResize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); };
}

export function renderQuickSetup(app) {
    const p = app.prefs;
    const teamOptions = (sel) => app.league.teams
        .map((t) => `<option value="${t.id}" ${t.id === sel ? 'selected' : ''}>${esc(teamName(t))}</option>`).join('');
    // One choice out of a few, as a row of buttons.
    const choice = (name, options, value) => `<div class="choice" role="radiogroup" aria-label="${name}">${options.map(([v, label, note]) =>
        `<label><input type="radio" name="${name}" value="${v}" ${String(v) === String(value) ? 'checked' : ''}><span>${label}${note ? `<small>${note}</small>` : ''}</span></label>`).join('')}</div>`;
    app.root.innerHTML = `
    <div class="page setup">
        <div class="page-head"><button data-act="back">← Menu</button><h1>Quick Game</h1></div>
        <div class="panel">
            <div class="form-grid">
                <label for="q-team">Your team</label>
                <select id="q-team">${teamOptions(p.userTeamId)}</select>
                <label for="q-opp">Opponent</label>
                <select id="q-opp">${teamOptions(p.oppTeamId)}</select>
                <span class="label">You are</span>
                ${choice('home', [['1', 'Home', 'You pitch first'], ['0', 'Away', 'You bat first']], p.userHome ? '1' : '0')}
                <span class="label">Innings</span>
                ${choice('innings', INNINGS.map((n) => [n, n]), p.innings)}
                <span class="label">Difficulty</span>
                ${choice('difficulty', DIFFICULTIES.map((d, i) => [i + 1, d]), p.difficulty)}
                <div class="hint">On a higher difficulty the strike zone moves faster, turns more sharply and drifts farther.</div>
            </div>
            <details class="more"><summary>More options</summary>${settingsHTML(p)}<p class="muted small-note">You can change these during a game, too: ⚙ Settings.</p></details>
            <div class="row-actions"><button class="big" data-act="lineup">Set your lineup</button><button class="primary big" data-act="play">Play ball</button></div>
        </div>
    </div>`;
    const page = app.root.querySelector('.page');
    page.addEventListener('change', (e) => {
        const el = e.target;
        if (applySetting(app, el)) return;
        if (el.id === 'q-team' || el.id === 'q-opp') {
            const [mine, theirs] = el.id === 'q-team' ? ['userTeamId', 'oppTeamId'] : ['oppTeamId', 'userTeamId'];
            const was = p[mine];
            p[mine] = Number(el.value);
            // a team can't play itself: picking the other side's team swaps the two
            if (p[mine] === p[theirs]) p[theirs] = was;
            page.querySelector('#q-team').value = p.userTeamId;
            page.querySelector('#q-opp').value = p.oppTeamId;
        } else if (el.name === 'home') p.userHome = el.value === '1';
        else if (el.name === 'innings' || el.name === 'difficulty') p[el.name] = Number(el.value);
        else return;
        app.savePrefs();
    });
    page.addEventListener('click', (e) => {
        const act = e.target.closest('button')?.dataset.act;
        if (act === 'back') app.go('menu');
        if (act === 'lineup') app.go('lineup');
        if (act === 'play') startQuickGame(app);
    });
}

// The user's lineup card: batting order, bench swaps and the starter.
// ctx (optional, for seasons): { league, teamId, title, playLabel,
//   pitchers: [{ id, note, available }], starterId, onBack(), onPlay(lineup, starterId) }
// With no starter list (pitchers: null) only the lineup is edited.
export function renderLineup(app, ctx = null) {
    ctx = ctx ?? quickGameLineup(app);
    const { league } = ctx;
    const team = league.teams[ctx.teamId];
    let lineup = team.lineup.map((s) => ({ ...s }));
    let starterId = ctx.starterId;

    const draw = () => {
        const inLineup = new Set(lineup.map((s) => s.id));
        const bench = team.batters.filter((id) => !inLineup.has(id));
        const batterRow = (b, extra) => {
            const [best, worst] = bestWorst(league, b);
            return `
            <td class="pname">${esc(playerName(b))}<div class="muted" style="font-size:11px">${best ? `<span class="hot">${best}</span>` : ''}${worst ? ` · <span class="cold">${worst}</span>` : ''}</div></td><td>${b.bats}</td>
            <td class="r">${rating(b.contact)}</td><td class="r">${rating(b.power)}</td>
            <td class="r">${rating(b.eye)}</td><td class="r opt">${rating(b.speed)}</td>
            <td class="r opt">${rating(b.vsFast)}</td><td class="r opt">${rating(b.vsBreak)}</td><td class="r opt">${rating(b.vsOff)}</td>${extra}`;
        };
        const head = '<th>Name</th><th>B</th><th class="r">CON</th><th class="r">POW</th><th class="r">EYE</th><th class="r opt">SPD</th><th class="r opt" title="vs fastballs">vFB</th><th class="r opt" title="vs breaking balls">vBRK</th><th class="r opt" title="vs off-speed">vOFF</th>';
        const starters = ctx.pitchers ?? [];

        app.root.innerHTML = `
        <div class="page wide lineup-page">
            <div class="page-head"><button data-act="back">← Back</button><h1>${esc(ctx.title ?? `${teamName(team)}: lineup card`)}</h1></div>
            <div class="cols-2 lineup-cols">
                <div class="panel">
                    <h3>Batting order</h3>
                    <table class="grid">
                        <tr><th>#</th><th>Pos</th>${head}<th></th></tr>
                        ${lineup.map((s, i) => {
                            const b = league.players[s.id];
                            return `<tr><td>${i + 1}</td><td><span class="pos">${s.pos}</span></td>${batterRow(b, `
                                <td class="r order"><button class="small" data-up="${i}" ${i === 0 ? 'disabled' : ''}>▲</button>
                                <button class="small" data-down="${i}" ${i === 8 ? 'disabled' : ''}>▼</button></td>`)}</tr>`;
                        }).join('')}
                    </table>
                    <h3 style="margin-top:16px">Bench</h3>
                    <table class="grid">
                        <tr><th>Pos</th>${head}<th>Swap in for</th></tr>
                        ${bench.map((id) => {
                            const b = league.players[id];
                            return `<tr><td><span class="pos">${b.pos}</span></td>${batterRow(b, `
                                <td><select data-swap="${id}"><option value="">—</option>
                                ${lineup.map((s, i) => `<option value="${i}">${s.pos} ${esc(league.players[s.id].last)}</option>`).join('')}
                                </select></td>`)}</tr>`;
                        }).join('')}
                    </table>
                    <div class="row-actions" style="justify-content:flex-start">
                        <button data-act="auto">Automatic lineup</button>
                    </div>
                </div>
                <div class="panel">
                    ${ctx.pitchers ? `<h3>Starting pitcher</h3>
                    <div class="pitcher-pick">
                        ${starters.map(({ id, note, available }) => {
                            const sp = league.players[id];
                            return `<label style="${available ? '' : 'opacity:0.45'}"><input type="radio" name="sp" value="${sp.id}" ${sp.id === starterId ? 'checked' : ''} ${available ? '' : 'disabled'}>
                            <div style="flex:1">
                                <div><b>${esc(playerName(sp))}</b> <span class="muted">${sp.throws}HP · ${sp.role}</span>${note ? ` <span class="muted" style="float:right;font-size:12px">${esc(note)}</span>` : ''}</div>
                                <div class="muted" style="font-size:12px">VEL ${rating(sp.velo)} · MOV ${rating(sp.move)} · CTL ${rating(sp.control)} · STA ${sp.stamina}</div>
                                <div style="margin-top:3px">${sp.pitches.map((x) => pitchChip(x.type)).join('')}</div>
                            </div>
                        </label>`;
                        }).join('')}
                    </div>` : ''}
                    <div class="row-actions"><button class="primary big" data-act="play">${esc(ctx.playLabel ?? 'Play ball!')}</button></div>
                </div>
            </div>
        </div>`;
    };

    const onClick = (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;
        if (btn.dataset.up !== undefined) {
            const i = Number(btn.dataset.up);
            [lineup[i - 1], lineup[i]] = [lineup[i], lineup[i - 1]];
            draw();
        } else if (btn.dataset.down !== undefined) {
            const i = Number(btn.dataset.down);
            [lineup[i + 1], lineup[i]] = [lineup[i], lineup[i + 1]];
            draw();
        } else if (btn.dataset.act === 'back') {
            ctx.onBack();
        } else if (btn.dataset.act === 'auto') {
            lineup = defaultLineup(league, team);
            draw();
        } else if (btn.dataset.act === 'play') {
            team.lineup = lineup.map((s) => ({ ...s }));
            ctx.onPlay(lineup, starterId);
        }
    };
    const onChange = (e) => {
        if (e.target.name === 'sp') starterId = Number(e.target.value);
        if (e.target.dataset.swap && e.target.value !== '') {
            const slot = Number(e.target.value);
            lineup[slot] = { id: Number(e.target.dataset.swap), pos: lineup[slot].pos };
            draw();
        }
    };

    app.root.addEventListener('click', onClick);
    app.root.addEventListener('change', onChange);
    draw();
    return () => {
        app.root.removeEventListener('click', onClick);
        app.root.removeEventListener('change', onChange);
    };
}

function quickGameLineup(app) {
    const { league } = app;
    const p = app.prefs;
    const team = league.teams[p.userTeamId];
    return {
        league,
        teamId: team.id,
        pitchers: team.pitchers.filter((id) => league.players[id].role === 'SP').map((id) => ({ id, available: true })),
        starterId: team.rotation[team.nextStarter % team.rotation.length],
        onBack: () => app.go('quick'),
        onPlay: (lineup, starterId) => startQuickGame(app, { lineup, starterId }),
    };
}

// A new quick game with the teams and settings last chosen. By default: the team's lineup card as
// it was left, and the next starter in the rotation.
export function startQuickGame(app, { lineup, starterId } = {}) {
    if (app.savedGame('quick') && !confirm('You have a Quick Game or challenge in progress. Starting a new one replaces it. Go ahead?')) return;
    const { league } = app;
    const p = app.prefs;
    const team = league.teams[p.userTeamId];
    const opp = league.teams[p.oppTeamId];
    lineup ??= team.lineup.map((s) => ({ ...s }));
    starterId ??= team.rotation[team.nextStarter % team.rotation.length];
    const game = Game.create(league, app.F, {
        homeId: p.userHome ? team.id : opp.id,
        awayId: p.userHome ? opp.id : team.id,
        userTeamId: team.id,
        innings: p.innings,
        difficulty: p.difficulty,
        seed: Date.now() >>> 0,
        [p.userHome ? 'home' : 'away']: { lineup, starterId },
    });
    // Rotate both teams' starters.
    const idx = team.rotation.indexOf(starterId);
    team.nextStarter = (idx + 1) % team.rotation.length;
    opp.nextStarter = (opp.nextStarter + 1) % opp.rotation.length;
    app.saveLeague();
    app.saveGame(game);
    app.go('game', { game });
}
