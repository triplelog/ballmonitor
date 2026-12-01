// Connecting 27K to Shioh (shioh.com): Shioh → Settings → Games opens 27K with
// #shioh-connect=<token>. This hands the token to the 27K server with this browser's player id;
// from then on the server tells Shioh when it's your turn in a multiplayer game, and posts results
// (server/shioh.js, server/shiohEvents.js). The token never stays in the address or the browser.

import { mpApi, mpIdentity } from './mpClient.js';

export function shiohHandOver(app) {
    const m = location.hash.match(/shioh-connect=([\w-]+)/);
    if (!m) return false;
    history.replaceState(null, '', location.pathname);
    app.go('menu');
    app.mpCheck.then(async (on) => {
        if (!on) return alert('This copy of 27K has no multiplayer server, so it can’t tell Shioh about turns.');
        mpIdentity(app);
        try {
            const handle = await mpApi.shiohLink(m[1]);
            app.prefs.shiohHandle = handle;
            app.savePrefs();
            alert(`Connected: 27K will tell Shioh (@${handle}) when it’s your turn in multiplayer, and send your results.`);
            app.go('multiplayer');
        } catch (e) {
            alert(`Couldn’t connect to Shioh: ${e.message}`);
        }
    });
    return true;
}

export async function shiohDisconnect(app) {
    try { await mpApi.shiohOff(); } catch { /* the server forgets it anyway when Shioh revokes the token */ }
    delete app.prefs.shiohHandle;
    app.savePrefs();
}
