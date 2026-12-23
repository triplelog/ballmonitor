// The zone's movement and the maths of the moving pictures (src/ui/motion.js), without a browser.
//   node test/motion.js

import assert from 'node:assert/strict';
import { createFormulas } from '../src/engine/formulas.js';
import { createRng } from '../src/engine/rng.js';
import { NEUTRAL_SCOPE } from '../src/engine/formulas.js';
import { ZoneMover } from '../src/engine/zone.js';
import { TEAMS, ZONE } from '../src/engine/data.js';
import { frameStep, pitcherPose, releasePoint, pitchAt, battedBall, battedAt, VIEW, FIELD, inkOn, contrast, shade } from '../src/ui/motion.js';

const finite = (o) => Object.values(o).flat().every((v) => typeof v !== 'number' || Number.isFinite(v));
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
let n = 0;
const test = (name, fn) => { fn(); n += 1; console.log(`ok   ${name}`); };

test('a frame stamped before the screen started moves nothing (it lost the zone, and froze the game)', () => {
    assert.equal(frameStep(100, 108.4), 0);
    assert.ok(near(frameStep(116.7, 100), 0.0167));
    assert.equal(frameStep(9000, 100), 0.05);
    assert.equal(frameStep(NaN, 100), 0);
    const F = createFormulas({});
    for (let seed = 0; seed < 50; seed++) {
        const z = new ZoneMover(F, createRng(seed));
        z.start({ ...NEUTRAL_SCOPE, difficulty: 5 });
        const at = { x: z.x, y: z.y };
        for (const dt of [-0.0084, 0, NaN]) z.update(dt);
        assert.deepEqual({ x: z.x, y: z.y }, at);
        for (let i = 0; i < 600; i++) z.update(1 / 60);
        assert.ok(Number.isFinite(z.x) && Number.isFinite(z.y) && Number.isFinite(z.heading));
        assert.ok(Math.abs(z.x) <= z.range && Math.abs(z.y) <= z.range);
        assert.ok(z.x !== at.x);
    }
});

test('formulas that give no number leave the zone on the field', () => {
    for (const bad of [NaN, Infinity, -Infinity]) {
        const F = { eval: () => bad };
        const z = new ZoneMover(F, createRng(1));
        z.start({});
        for (let i = 0; i < 30; i++) z.update(1 / 60);
        assert.ok(Number.isFinite(z.x) && Number.isFinite(z.y) && Math.abs(z.x) <= 10 && Math.abs(z.y) <= 10);
    }
});

test('the pitch leaves his hand small and ends where the engine says, full size', () => {
    for (const throws of ['R', 'L']) {
        const release = releasePoint(throws);
        assert.equal(Math.sign(release.x), throws === 'R' ? -1 : 1);   // a right-hander's arm is on the left from behind the plate
        const f = { release, from: { x: 3, y: 9 }, to: { x: -4, y: -5 } };
        const a = pitchAt(f, 0), b = pitchAt(f, 1);
        assert.ok(near(a.x, release.x) && near(a.y, release.y) && a.r < ZONE.ballR * 0.3);
        assert.ok(near(b.x, -4) && near(b.y, -5) && near(b.r, ZONE.ballR));
        let last = 0;
        for (let p = 0; p <= 1; p += 0.05) { const s = pitchAt(f, p); assert.ok(finite(s) && s.r >= last); last = s.r; }
        // late: at half way it has done little of its break
        const straight = pitchAt({ ...f, to: f.from }, 0.5), half = pitchAt(f, 0.5);
        assert.ok(Math.hypot(half.x - straight.x, half.y - straight.y) < 0.12 * Math.hypot(7, 14));
    }
});

test('the pitcher: every pose is on the mound, and the hand is where the ball starts', () => {
    for (const throws of ['R', 'L']) for (let t = -0.5; t < 3; t += 0.05) {
        const pose = pitcherPose(throws, t);
        assert.ok(finite(pose));
        assert.ok(pose.head[1] > pose.chest[1] && pose.chest[1] > pose.hip[1] && pose.hip[1] > FIELD.mound);
        assert.ok(Math.abs(pose.handT[0]) < 3);
    }
});

test('a batted ball goes where the play says', () => {
    const rnd = (() => { const r = createRng(5); return () => r.range(0, 1); })();
    const from = { x: 2, y: -3 };
    for (const play of ['GO', 'DP', 'E', 'PO', 'FO', 'SF', '1B', '2B', '3B', 'HR', undefined]) for (let i = 0; i < 40; i++) {
        const b = battedBall({ call: 'inplay', play, text: '' }, from, rnd);
        assert.deepEqual([battedAt(b, 0).x, battedAt(b, 0).y].map((v) => +v.toFixed(6)), [2, -3]);
        for (let q = 0; q <= 1.2; q += 0.1) assert.ok(finite(battedAt(b, q)));
        const end = battedAt(b, 1);
        assert.ok(end.x > VIEW.left && end.x < VIEW.right && end.r < 0.5);
        if (play === 'HR') assert.ok(end.y > FIELD.wallTop && end.y < FIELD.standsTop, 'a home run lands in the seats');
        else assert.ok(end.y < FIELD.wallBottom + 0.01, `${play} stays in the park`);
    }
    for (const [word, side] of [['left', -1], ['right', 1]]) for (let i = 0; i < 20; i++) {
        assert.equal(Math.sign(battedBall({ call: 'inplay', play: '2B', text: `N. Webb doubled to ${word}.` }, from, rnd).to.x), side);
    }
    assert.ok(Math.abs(battedBall({ call: 'inplay', play: 'HR', text: 'N. Webb homered to center!' }, from, rnd).to.x) < 4);
    for (let i = 0; i < 20; i++) assert.ok(Math.abs(battedBall({ call: 'foul', text: '' }, from, rnd).to.x) > VIEW.right, 'a foul leaves the picture');
});

test('every team’s colour can be read on the panels', () => {
    for (const t of TEAMS) assert.ok(contrast(inkOn(t.color), '#1a2b23') >= 4.5, t.abbr);
    assert.equal(inkOn('#ffd166'), '#ffd166');
    assert.equal(shade('#000000', 1), '#ffffff');
});

console.log(`${n} passed`);
