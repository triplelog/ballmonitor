// How to play: the same three steps on the menu and in the game's Help window.

export const HOW_TO_STEPS = `
    <li><b>Pick a pitch.</b> The dashed line shows how it will break, and the ring shows how much it might miss by.</li>
    <li><b>Watch the zone.</b> When it’s your pitch, the strike zone jumps to a new spot and keeps moving, faster the longer you wait.</li>
    <li><b>Click to throw.</b> On a touchscreen, press and drag to aim, then lift your finger. The ball breaks from there, so aim for the edges and corners.</li>`;

export function helpHTML({ first = false } = {}) {
    return `<div class="overlay"><div class="panel help" role="dialog" aria-label="How to play">
        <h2>${first ? 'Welcome to 27K' : 'How to play'}</h2>
        <p class="muted">You’re on the mound. Record 27 outs and keep the other team from outscoring yours.</p>
        <ol class="help-steps">${HOW_TO_STEPS}</ol>
        <h3>Good to know</h3>
        <ul>
            <li><b>Beat the pitch clock</b> (20 seconds by default; it pops up for the final 10). Let it hit zero and it’s an automatic ball.</li>
            <li><b>Effort:</b> pushing harder adds speed or break, but he misses by more and tires faster.</li>
            <li><b>Need a plan?</b> Call a <b>catcher’s visit</b> (once per inning) to stop the clock while your catcher recommends what to throw.</li>
        </ul>
        <details class="more" ${first ? '' : 'open'}><summary>More tips${first ? '' : ' and shortcuts'}</summary>
            <div class="help-cols">
                <ul>
                    <li><b>Mix your pitches:</b> batters adjust when they see the same pitch repeatedly—changing speeds and locations keeps them off balance.</li>
                    <li><b>Know the batter:</b> the Batter tab shows his strengths, his hot (red) and cold (blue) spots, and how he’s fared against each pitch.</li>
                    <li><b>Watch your energy:</b> as your pitcher tires, he throws slower, misses by more, and the zone moves faster. Open the Bullpen tab to bring in a reliever.</li>
                    <li><b>Numbered dots</b> are this at-bat’s pitches. Solid dots were strikes; a white ring means the batter swung.</li>
                    <li><b>Settings:</b> show his heat map on the zone, let the catcher call your pitches, hide the break guide, change the pitch clock.</li>
                </ul>
                <table class="grid help-keys no-touch">
                    <tr><td><span class="kbd">Space</span></td><td>Skip ahead</td></tr>
                    <tr><td><span class="kbd">1</span>–<span class="kbd">9</span></td><td>Pick a pitch</td></tr>
                    <tr><td><span class="kbd">F</span> <span class="kbd">S</span> <span class="kbd">C</span> …</td><td>Pick it by its letter</td></tr>
                    <tr><td><span class="kbd">?</span></td><td>This window</td></tr>
                    <tr><td><span class="kbd">Esc</span></td><td>Close a window</td></tr>
                </table>
            </div>
        </details>
        <div class="row-actions">
            <button class="primary" data-act="help-close">${first ? 'Play ball' : 'Back to game'}</button>
        </div>
    </div></div>`;
}
