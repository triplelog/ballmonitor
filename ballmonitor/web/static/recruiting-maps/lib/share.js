/* "Make an image of this map": a link under a recruiting map that opens it on Ball Monitor, as the
   reader has it (their choices, kept after "#" by state.js), with Ball Monitor's image editor open
   (/ncaaf_recruiting/map/<card>/?<choices>#image). Loads AFTER state.js. Ball Monitor's own full-page
   view hides it (its map-full.css): it has its own Save image button there. */
(function () {
  var embed = document.querySelector("body > [data-embed]");
  if (!embed) return;
  // this page's name -> its card on Ball Monitor's recruiting page (web/site/ncaaf_recruiting/index.html, id="map-<card>")
  var CARDS = { "home-bases": "home-bases", "single-school": "single-school", "head-to-head": "head-to-head", "conferences": "conferences",
    "talent-hotbeds": "talent-hotbeds", "monopoly-radius": "local-radius", "required-prestige": "expected-blue-chips", "nfl-draft-origins": "draft-picks" };
  var name = location.pathname.split("/").pop().replace(/\.html$/, "");
  var card = CARDS[name];
  if (!card) return;
  var site = /^https?:$/.test(location.protocol) ? location.origin : "https://ballmonitor.com";
  var a = document.createElement("a");
  a.className = "bm-image-link";
  a.target = "_blank";
  a.rel = "noopener";
  a.textContent = "Make an image of this map ↗";
  a.style.cssText = "display:inline-block;margin-top:.65rem;font-size:.85rem;font-weight:600;color:#0969da;text-decoration:none";
  function update() {
    var state = location.hash.length > 1 ? "?" + location.hash.slice(1) : "";
    a.href = site + "/ncaaf_recruiting/map/" + card + "/" + state + "#image";
  }
  update();
  // the choices change as the reader uses the map: the link follows just before it is used
  ["pointerdown", "focus", "mouseenter", "keydown"].forEach(function (ev) { a.addEventListener(ev, update); });
  var row = document.createElement("div");
  row.className = "bm-image-row";
  row.appendChild(a);
  embed.appendChild(row);
})();
