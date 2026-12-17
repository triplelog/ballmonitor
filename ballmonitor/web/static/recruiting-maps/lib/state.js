/* What the reader chose on a map (the program, the pressed buttons, the sliders), kept in the page's
   address after "#" so a link to the map opens it the same way: head-to-head#sel-a=Texas&sel-b=Oklahoma.
   Loads AFTER the map code. Works from the controls alone, the same on every map:
     <select id>, <input type=range id>     their value          (set: value + a change / input event)
     button[aria-pressed] with one data-x   x = its value        (set: a click on that button)
   Only what differs from how the map opens is written. The page that frames the map is told too:
   { triplelogEmbedState: <path>, state: "sel-a=Texas&..." } (also sent when asked: triplelogEmbedHello). */
(function () {
  var embed = document.querySelector("body > [data-embed]");
  if (!embed) return;
  function shown(n) { return n.getClientRects().length > 0 || n.tagName === "SELECT"; }   // a select may sit behind its search box
  function chipKey(b) {
    var keys = [];
    for (var i = 0; i < b.attributes.length; i++) if (/^data-/.test(b.attributes[i].name) && b.attributes[i].value !== "") keys.push(b.attributes[i].name.slice(5));
    return keys.length === 1 ? keys[0] : null;
  }
  function read() {
    var out = {}, i, n;
    var fields = embed.querySelectorAll("select[id], input[type=range][id]");
    for (i = 0; i < fields.length; i++) { n = fields[i]; if (!n.closest(".cv-wrap")) out[n.id] = n.value; }
    var chips = embed.querySelectorAll("button[aria-pressed=true]");
    for (i = 0; i < chips.length; i++) { n = chips[i]; var k = chipKey(n); if (k && shown(n) && !n.closest(".cv-wrap")) out[k] = n.getAttribute("data-" + k); }
    return out;
  }
  function write(state) {
    var keys = Object.keys(state), i, n;
    for (i = 0; i < keys.length; i++) {                 // the pickers first: buttons may depend on them
      n = document.getElementById(keys[i]);
      if (!n || !embed.contains(n) || !/^(SELECT|INPUT)$/.test(n.tagName)) continue;
      if (n.tagName === "SELECT" && !Array.prototype.some.call(n.options, function (o) { return o.value === state[keys[i]]; })) continue;
      if (n.value === state[keys[i]]) continue;
      n.value = state[keys[i]];
      n.dispatchEvent(new Event(n.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
    }
    for (i = 0; i < keys.length; i++) {
      if (!/^[a-z][a-z0-9-]*$/.test(keys[i]) || document.getElementById(keys[i])) continue;
      var want = embed.querySelectorAll("button[aria-pressed][data-" + keys[i] + "]");
      for (var j = 0; j < want.length; j++) {
        if (want[j].getAttribute("data-" + keys[i]) === state[keys[i]] && want[j].getAttribute("aria-pressed") !== "true") want[j].click();
      }
    }
  }
  function encode(state) {
    return Object.keys(state).filter(function (k) { return state[k] !== start[k]; })
      .map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(state[k]); }).join("&");
  }
  function decode(text) {
    var out = {};
    text.replace(/^[#?]/, "").split("&").forEach(function (pair) {
      var i = pair.indexOf("=");
      if (i > 0) { try { out[decodeURIComponent(pair.slice(0, i))] = decodeURIComponent(pair.slice(i + 1).replace(/\+/g, " ")); } catch (e) { /* not ours */ } }
    });
    return out;
  }
  var start = read(), last = null;
  function tell(force) {
    var now = encode(read());
    if (now === last && !force) return;
    if (now !== last) { try { history.replaceState(null, "", location.pathname + location.search + (now ? "#" + now : "")); } catch (e) { /* a sandboxed frame */ } }
    last = now;
    if (window.parent !== window) window.parent.postMessage({ triplelogEmbedState: location.pathname, state: now }, "*");
  }
  if (location.hash.length > 1) write(decode(location.hash));
  tell(true);
  var soon = function () { setTimeout(tell, 0); };
  embed.addEventListener("click", soon);
  embed.addEventListener("change", soon);
  embed.addEventListener("input", soon);
  window.addEventListener("hashchange", function () { write(decode(location.hash)); tell(); });
  window.addEventListener("message", function (e) {
    if (e.source === window.parent && e.data && e.data.triplelogEmbedHello) tell(true);
  });
})();
