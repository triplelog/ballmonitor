// The maths behind the moving pictures (the pitcher's delivery, the ball on its way in, a batted
// ball on its way out) and a few colour helpers. No canvas here, so node can test it (test/motion.js);
// plate.js does the drawing. Everything is in the field view's inches, (0, 0) at the zone's home.

import { ZONE } from '../engine/data.js';

// The part of the world the canvas shows.
export const VIEW = { left: -30, right: 30, top: 29, bottom: -32 };
export const GROUND = -28;
// Where the pieces of the ballpark sit on the screen.
export const FIELD = { standsTop: 20.5, wallTop: 11.2, wallBottom: 8.4, mound: -6.2, dirtTop: GROUND + 7 };

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const smooth = (t) => t * t * (3 - 2 * t);

// ---------- the clock of an animation frame ----------
// Seconds since the last frame, never negative and never a big jump. A browser stamps a frame with the
// time it began, which can be a little before the moment a screen started its own clock: the first step
// was then negative, and the zone (whose turns go with its square root) ended up nowhere, not a number.
export function frameStep(now, last) {
    const dt = (now - last) / 1000;
    return dt > 0 ? Math.min(0.05, dt) : 0;
}

// ---------- the pitcher ----------
export const PITCHER_SIZE = 1.25;
// Key poses, in his own inches (up from the rubber); x is toward his throwing arm. at: 0 = set,
// 1 = the ball leaves his hand, after that the follow-through.
const DELIVERY = [
    { at: 0, footT: [0.45, 0.1], footG: [-0.45, 0.1], hip: [0, 2.3], chest: [0, 3.95], head: [0, 4.95], handT: [0.12, 3.1], handG: [-0.12, 3.1] },
    { at: 0.5, footT: [0.35, 0.1], footG: [-0.5, 1.7], hip: [0.12, 2.3], chest: [0.18, 3.95], head: [0.15, 4.95], handT: [0.15, 3.7], handG: [-0.05, 3.7] },
    { at: 0.8, footT: [0.6, 0.15], footG: [-0.75, 0.1], hip: [0.05, 2.1], chest: [0.1, 3.7], head: [0.02, 4.7], handT: [1.5, 3.5], handG: [-1.35, 3.7] },
    { at: 1, footT: [0.75, 0.3], footG: [-0.7, -0.5], hip: [-0.05, 1.95], chest: [-0.12, 3.5], head: [-0.2, 4.45], handT: [1.5, 5], handG: [-0.9, 2.9] },
    { at: 1.6, footT: [1.15, 0.9], footG: [-0.6, -0.5], hip: [-0.2, 1.9], chest: [-0.35, 3.2], head: [-0.5, 4.05], handT: [-0.85, 1.9], handG: [-0.95, 2.8] },
];
// throws: 'R' or 'L'. From behind the plate a right-hander's arm is on the left. t: as `at` above.
export function pitcherPose(throws, t) {
    const at = clamp(t, 0, DELIVERY.at(-1).at);
    let i = 0;
    while (i < DELIVERY.length - 2 && at > DELIVERY[i + 1].at) i++;
    const a = DELIVERY[i];
    const b = DELIVERY[i + 1];
    const u = smooth((at - a.at) / (b.at - a.at));
    const arm = throws === 'L' ? 1 : -1;
    const pose = {};
    for (const k of Object.keys(a)) {
        if (k !== 'at') pose[k] = [arm * lerp(a[k][0], b[k][0], u) * PITCHER_SIZE, FIELD.mound + lerp(a[k][1], b[k][1], u) * PITCHER_SIZE];
    }
    return { ...pose, arm };
}
// Where the ball leaves his hand.
export function releasePoint(throws) {
    const [x, y] = pitcherPose(throws, 1).handT;
    return { x, y };
}

// ---------- the pitch ----------
// Seen from behind the plate, a ball coming at a steady speed hardly seems to move at first and then is
// on you: how big (and how close to its line's end) it looks goes with 1 / distance. The camera sits
// CAMERA_FT behind the plate; closer would be truer to life, and too quick to follow.
const CAMERA_FT = 16;
const MOUND_FT = 55;
export const nearness = (p) => CAMERA_FT / (CAMERA_FT + MOUND_FT * (1 - p));
// f: { release, from (where it was aimed), to (where it ends up) }; p: 0 at the hand, 1 at the plate.
// It heads for the aim point; the break comes late.
export function pitchAt(f, p) {
    const k = nearness(p);
    const w = (k - nearness(0)) / (1 - nearness(0));
    const late = p * p * k;
    const from = f.release ?? f.from;
    return {
        x: lerp(from.x, f.from.x, w) + (f.to.x - f.from.x) * late,
        y: lerp(from.y, f.from.y, w) + (f.to.y - f.from.y) * late,
        r: ZONE.ballR * k,
    };
}

// ---------- the ball off the bat ----------
// Where each kind of play ends on the screen, how high it goes on the way, and how long it takes.
const HITS = {
    GO: { y: [-4.2, -2.8], x: [3, 17], up: 0, time: 0.75, hops: 3 },
    DP: { y: [-4.2, -2.8], x: [3, 15], up: 0, time: 0.7, hops: 3 },
    E: { y: [-4.2, -2.8], x: [5, 17], up: 0, time: 0.75, hops: 3 },
    PO: { y: [-3.5, -1], x: [2, 14], up: 27, time: 1.3 },
    FO: { y: [4.5, 7], x: [4, 18], up: 19, time: 1.25 },
    SF: { y: [6.5, 7.8], x: [4, 18], up: 20, time: 1.25 },
    '1B': { y: [1.5, 4.5], x: [6, 17], up: 5, time: 0.85 },
    '2B': { y: [6.5, 8], x: [13, 24], up: 10, time: 1.1 },
    '3B': { y: [7.5, 8.2], x: [17, 25], up: 11, time: 1.2 },
    HR: { y: [14, 18.5], x: [3, 20], up: 13, time: 1.35 },
};
// The result's own words say left, center or right where the game knows; otherwise `rnd` decides.
export function battedBall(result, from, rnd = Math.random) {
    const pick = ([a, b]) => a + (b - a) * rnd();
    if (result.call === 'foul') {
        const s = rnd() < 0.5 ? -1 : 1;
        return { from, to: { x: s * pick([34, 40]), y: pick([6, 24]) }, up: pick([2, 9]), time: 0.5, end: 0.45 };
    }
    const h = HITS[result.play] ?? HITS.FO;    // 'caught' (strikeouts-only rules) is a fly
    const side = /to left/.test(result.text) ? -1 : /to right/.test(result.text) ? 1 : /to center/.test(result.text) ? 0 : rnd() < 0.5 ? -1 : 1;
    const x = side === 0 ? (rnd() - 0.5) * 7 : side * pick(h.x);
    return { from, to: { x, y: pick(h.y) }, up: h.up, time: h.time, hops: h.hops ?? 0, end: result.play === 'HR' ? 0.2 : 0.25 };
}
// q: 0 at the bat, 1 when it comes down. Fast off the bat, then small and slow.
export function battedAt(b, q) {
    const t = clamp(q);
    const w = 1 - (1 - t) ** 2;
    const x = lerp(b.from.x, b.to.x, w);
    let y = lerp(b.from.y, b.to.y, w) + b.up * 4 * t * (1 - t);
    if (b.hops) {
        // down to the grass at once, then along it in shrinking hops
        const down = Math.min(1, t / 0.22);
        const grass = lerp(GROUND + 8, b.to.y, w);
        y = lerp(b.from.y, grass, down) + (down === 1 ? Math.abs(Math.sin(Math.PI * b.hops * (t - 0.22) / 0.78)) * 2.2 * (1 - t) : 0);
    }
    return { x, y, r: ZONE.ballR * lerp(1, b.end, w) };
}

// ---------- colours ----------
const channels = (hex) => { const n = parseInt(hex.slice(1), 16); return [n >> 16, (n >> 8) & 255, n & 255]; };
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0')).join('');
// Lighten (amount > 0, toward white) or darken a #rrggbb colour.
export const shade = (hex, amount) => toHex(channels(hex).map((v) => (amount < 0 ? v * (1 + amount) : v + (255 - v) * amount)));
export const mix = (a, b, t) => { const y = channels(b); return toHex(channels(a).map((v, i) => lerp(v, y[i], t))); };
export function luminance(hex) {
    const [r, g, b] = channels(hex).map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// A team's colour as text on the game's dark panels: lightened until it can be read.
export function inkOn(hex, background = '#1a2b23', least = 4.5) {
    let ink = hex;
    for (let k = 0.05; k < 1 && contrast(ink, background) < least; k += 0.05) ink = shade(hex, k);
    return ink;
}
