// The game's settings: one list, shown in the game's Settings window and under "More options" in
// Quick Game. Each control writes the player's preferences (app.prefs) as soon as it changes.

// Pitch clock lengths you can pick (seconds), and the default.
export const CLOCK_SECONDS = [5, 10, 15, 20, 25, 30, 45, 60];
export const clockSecondsOf = (prefs) => prefs.clockSeconds ?? 20;
export const clockOn = (prefs) => prefs.clockMode !== 'off';
// The break guide: 'show' or 'hidden'. (Older saves had showGuide.)
export const guideModeOf = (prefs) => prefs.guideMode ?? (prefs.showGuide === false ? 'hidden' : 'show');

const SETTINGS = [
    { key: 'guide', label: 'Break guide', hint: 'The dashed line to where your pitch will end up. Turn it off for a challenge: know your break.',
        get: (p) => guideModeOf(p) === 'show', set: (p, v) => { p.guideMode = v ? 'show' : 'hidden'; } },
    { key: 'heat', label: 'Heat map on the zone', hint: 'Red is where the batter hits it well, blue is where he struggles.',
        get: (p) => !!p.showHeat, set: (p, v) => { p.showHeat = v; } },
    { key: 'calls', label: 'Catcher calls pitches', hint: 'He picks the pitch and the spot. Shake him off anytime.',
        get: (p) => !!p.catcherCalls, set: (p, v) => { p.catcherCalls = v; } },
    { key: 'odds', label: 'Show the odds', hint: 'After each pitch: how likely a swing, a miss or a hit was.',
        get: (p) => !!p.showOdds, set: (p, v) => { p.showOdds = v; } },
    { key: 'autobat', label: 'Sim my team’s at-bats', hint: 'Turn it off to manage your hitters: pinch-hit, or sim one batter at a time.',
        get: (p) => p.autoBat ?? true, set: (p, v) => { p.autoBat = v; } },
    { key: 'sound', label: 'Sound',
        get: (p) => p.sound ?? true, set: (p, v) => { p.sound = v; } },
    { key: 'clock', label: 'Pitch clock', hint: 'Run out of time and it’s a ball. It shows up for the last 10 seconds.',
        options: () => [['off', 'Off'], ...CLOCK_SECONDS.map((n) => [String(n), `${n} seconds`])],
        get: (p) => (clockOn(p) ? String(clockSecondsOf(p)) : 'off'),
        set: (p, v) => { p.clockMode = v === 'off' ? 'off' : 'press'; if (v !== 'off') p.clockSeconds = Number(v); } },
];

// skip: settings that do nothing in this game. fixed: { key: why it can't be changed here }.
export function settingsHTML(prefs, { skip = [], fixed = {} } = {}) {
    return `<div class="settings">${SETTINGS.filter((s) => !skip.includes(s.key)).map((s) => {
        const id = `set-${s.key}`;
        const off = fixed[s.key] ? 'disabled' : '';
        const value = s.get(prefs);
        const control = s.options
            ? `<select id="${id}" data-setting="${s.key}" ${off}>${s.options().map(([v, label]) => `<option value="${v}" ${v === value ? 'selected' : ''}>${label}</option>`).join('')}</select>`
            : `<input type="checkbox" role="switch" class="switch" id="${id}" data-setting="${s.key}" ${value ? 'checked' : ''} ${off}>`;
        const hint = fixed[s.key] ?? s.hint;
        return `<label class="setting" for="${id}"><span><b>${s.label}</b>${hint ? `<small>${hint}</small>` : ''}</span>${control}</label>`;
    }).join('')}</div>`;
}

// A control of settingsHTML changed: save it. Returns its key, or null if the event was something else's.
export function applySetting(app, el) {
    const s = SETTINGS.find((x) => x.key === el.dataset?.setting);
    if (!s) return null;
    s.set(app.prefs, el.type === 'checkbox' ? el.checked : el.value);
    app.savePrefs();
    return s.key;
}
