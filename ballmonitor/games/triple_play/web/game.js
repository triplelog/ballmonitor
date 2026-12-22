// Triple Play: fill the spots in a three-circle Venn diagram. One check, one point per card.
// Baseball days: 11 spots (14 on Sunday), one card per spot. Monday (from 2026-11-30): three
// players are the circles and the cards are teams, positions and stats, one per part (8 spots).
// Cities & states (Mondays before that): 17 spots and a spare card for each part (25 cards).
// The board's shape comes from each puzzle (`need`).
// Puzzles come from puzzles/<pack>/index.json + one file per month (built by
// `python -m ballmonitor.games.triple_play.build`). Progress is kept in localStorage.
(function () {
  "use strict";

  const PACKS = { baseball: "⚾ Baseball", players: "🧢 Three Players", places: "🏙️ Cities & States" };
  const NEED_17 = { ABC: 1, AB: 2, AC: 2, BC: 2, A: 3, B: 3, C: 3, "": 1 };
  let NEED = NEED_17;                // set per puzzle (Sunday's big puzzle has 25 cards)
  const REGIONS = ["ABC", "AB", "AC", "BC", "A", "B", "C", ""];
  // geometry (svg viewBox 0 0 720 690)
  const R = 215;
  const CIRCLES = { A: [255, 250], B: [465, 250], C: [360, 430] };
  const COLORS = { A: "var(--a)", B: "var(--b)", C: "var(--c)" };
  let CHIP_W = 124, CHIP_H = 28;     // 108 x 24 on the 25-card board
  const OUTSIDE_SLOT = [86, 652];
  const total = () => Object.values(NEED).reduce((a, b) => a + b, 0);          // spots on the board
  const spareCount = () => state.puzzle.cards.length - total();                  // cards left over
  const SVGNS = "http://www.w3.org/2000/svg";

  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") n.className = v;
      else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) n.append(k.nodeType ? k : document.createTextNode(k));
    return n;
  };
  const sv = (tag, attrs = {}) => {
    const n = document.createElementNS(SVGNS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };

  const state = { index: null, puzzle: null, place: {}, sel: null, checked: false, showAnswers: false };

  // ── geometry ─────────────────────────────────────────────────────────────
  function regionAt(x, y) {
    let code = "";
    for (const k of ["A", "B", "C"]) {
      const [cx, cy] = CIRCLES[k];
      if ((x - cx) ** 2 + (y - cy) ** 2 <= R * R) code += k;
    }
    return code;
  }

  // chip slots: grid points whose whole chip rectangle lies in the region, picked greedily
  // nearest the region's middle without overlapping (cached per board size)
  const slotCache = {};
  function computeSlots() {
    const keyS = JSON.stringify(NEED) + CHIP_W;
    if (slotCache[keyS]) return slotCache[keyS];
    const outside = Array.from({ length: NEED[""] }, (_, i) => [OUTSIDE_SLOT[0], OUTSIDE_SLOT[1] - (NEED[""] - 1 - i) * (CHIP_H + 4)]);
    const out = { "": outside };
    const pts = {};
    for (let y = 20; y < 670; y += 3) {
      for (let x = 20; x < 700; x += 3) {
        const hw = CHIP_W / 2, hh = CHIP_H / 2;
        const code = regionAt(x, y);
        if (!code) continue;
        const probes = [[-hw, -hh], [hw, -hh], [-hw, hh], [hw, hh], [0, -hh], [0, hh], [-hw, 0], [hw, 0]];
        if (probes.every(([dx, dy]) => regionAt(x + dx, y + dy) === code)) (pts[code] = pts[code] || []).push([x, y]);
      }
    }
    for (const code of REGIONS.filter(Boolean)) {
      const p = pts[code] || [];
      const mx = p.reduce((s, q) => s + q[0], 0) / p.length, my = p.reduce((s, q) => s + q[1], 0) / p.length;
      const chosen = [];
      const sorted = [...p].sort((a, b) => Math.hypot(a[0] - mx, a[1] - my) - Math.hypot(b[0] - mx, b[1] - my));
      for (const q of sorted) {
        if (chosen.length >= NEED[code]) break;
        if (chosen.every((c) => Math.abs(c[0] - q[0]) > CHIP_W + 3 || Math.abs(c[1] - q[1]) > CHIP_H + 3)) chosen.push(q);
      }
      out[code] = chosen;
    }
    return (slotCache[keyS] = out);
  }
  let SLOTS = computeSlots();

  // ── storage ──────────────────────────────────────────────────────────────
  // v2 since 2026-11-23, when the archive restarted at #1 with new puzzles (a save from the
  // earlier puzzle of the same date would point at the wrong cards)
  const key = (date) => `triple-play:v2:${date}`;
  // Storage can be blocked (Safari private mode, strict settings): then even reading
  // `localStorage` throws, and the puzzle still works, just without saving.
  const store = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not saved */ } },
  };
  const save = () => store.set(key(state.puzzle.date), JSON.stringify({ place: state.place, checked: state.checked }));
  const loadSaved = (date) => { try { return JSON.parse(store.get(key(date)) || "null"); } catch { return null; } };

  // ── data ─────────────────────────────────────────────────────────────────
  const todayISO = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const available = () => state.index.puzzles.filter((p) => p.date <= todayISO());
  const months = {};
  async function loadPuzzle(date) {
    const m = date.slice(0, 7);
    if (!months[m]) months[m] = await (await fetch(`puzzles/daily/${m}.json`)).json();
    const p = months[m].find((q) => q.date === date);
    if (!p) throw new Error(`no puzzle for ${date}`);
    state.puzzle = p;
    NEED = p.need || NEED_17;
    [CHIP_W, CHIP_H] = total() > 17 ? [108, 24] : [124, 28];
    SLOTS = computeSlots();
    const saved = loadSaved(date);
    state.place = saved?.place || {};
    state.checked = !!saved?.checked;
    state.sel = null;
    state.showAnswers = false;
    render();
  }

  // ── render ───────────────────────────────────────────────────────────────
  function render() {
    const p = state.puzzle;
    const d = new Date(p.date + "T12:00:00");
    $("#meta").replaceChildren(...[
      el("strong", {}, `#${p.number}`),
      el("span", {}, d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })),
      el("span", { class: `level pack-${p.pack}` }, PACKS[p.pack] || p.pack),
      p.pack !== "baseball" ? null : el("span", { class: "level" }, p.level === "big" ? `Big Sunday · ${total()} spots` : p.level[0].toUpperCase() + p.level.slice(1)),
      p.date !== available().at(-1)?.date ? el("span", {}, "· from the archive") : null,
    ].filter(Boolean));
    drawBoard();
    drawTray();
    drawResult();
  }

  function drawBoard() {
    const svg = $("#venn");
    svg.replaceChildren();
    const p = state.puzzle;
    const cats = { A: p.categories[0], B: p.categories[1], C: p.categories[2] };
    for (const k of ["A", "B", "C"]) {
      const [cx, cy] = CIRCLES[k];
      svg.append(sv("circle", { cx, cy, r: R, class: "circle", fill: COLORS[k], "fill-opacity": 0.09, stroke: COLORS[k] }));
    }
    // labels: A top-left, B top-right, C bottom
    const small = svg.getBoundingClientRect().width < 560;
    const labelPos = { A: [16, 30, "start", 340], B: [704, 30, "end", 340], C: [360, 672, "middle", 560] };
    for (const k of ["A", "B", "C"]) {
      const [x, y, anchor, maxW] = labelPos[k];
      const t = sv("text", { x, y, "text-anchor": anchor, class: "circle-label" });
      t.textContent = cats[k].label;
      if (small) t.style.fontSize = "25px";
      requestAnimationFrame(() => {
        if (t.getComputedTextLength() > maxW) { t.setAttribute("textLength", maxW); t.setAttribute("lengthAdjust", "spacingAndGlyphs"); }
      });
      t.style.fill = COLORS[k];
      const rule = sv("title");
      rule.textContent = cats[k].rule;
      t.append(rule);
      t.style.cursor = "help";
      t.addEventListener("click", () => showRules());
      svg.append(t);
    }
    const ol = sv("text", { x: OUTSIDE_SLOT[0], y: SLOTS[""][0][1] - CHIP_H / 2 - 8, "text-anchor": "middle", class: "outside-label" });
    ol.textContent = "None of the three";
    if (small) ol.style.fontSize = "19px";
    svg.append(ol);
    // click targets per region: a transparent full-board rect resolves the region from the point
    const hit = sv("rect", { x: 0, y: 0, width: 720, height: 690, class: "region-hit" });
    hit.addEventListener("click", (e) => { if (state.sel != null) placeAt(svgPoint(e), state.sel); });
    svg.append(hit);
    // empty slots + counts
    const byRegion = groupPlaced();
    for (const code of REGIONS) {
      SLOTS[code].forEach(([x, y], i) => {
        if (!byRegion[code][i]) svg.append(sv("rect", { x: x - CHIP_W / 2, y: y - CHIP_H / 2, width: CHIP_W, height: CHIP_H, rx: CHIP_H / 2, class: "slot", "pointer-events": "none" }));
      });
    }
    // placed chips
    for (const code of REGIONS) {
      byRegion[code].forEach((idx, i) => {
        const [x, y] = SLOTS[code][i];
        svg.append(placedChip(idx, x, y));
      });
    }
  }

  function groupPlaced() {
    const by = Object.fromEntries(REGIONS.map((r) => [r, []]));
    const cards = state.puzzle.cards;
    if (state.checked && state.showAnswers) {
      const right = (i) => (state.place[i] === cards[i].region ? 0 : 1);
      cards.map((c, i) => i).sort((a, b) => right(a) - right(b)).forEach((i) => {
        if (by[cards[i].region].length < NEED[cards[i].region]) by[cards[i].region].push(i);
      });
    } else {
      for (const [idx, code] of Object.entries(state.place)) by[code].push(Number(idx));
    }
    return by;
  }

  function placedChip(idx, x, y) {
    const c = state.puzzle.cards[idx];
    const g = sv("g", { class: "pchip", transform: `translate(${x - CHIP_W / 2},${y - CHIP_H / 2})` });
    if (state.sel === idx) g.classList.add("sel");
    if (state.checked) g.classList.add(state.place[idx] === c.region ? "ok" : state.place[idx] === undefined ? "spare" : "bad");
    g.append(sv("rect", { width: CHIP_W, height: CHIP_H, rx: CHIP_H / 2 }));
    const small = $("#venn").getBoundingClientRect().width < 560;   // phone: last names, bigger text
    const t = sv("text", { x: CHIP_W / 2, y: CHIP_H / 2 + (small ? 6 : 4), "text-anchor": "middle" });
    t.textContent = small && state.puzzle.pack === "baseball" ? shortName(idx) : c.name;
    if (small) t.style.fontSize = total() > 17 ? "17px" : "20px";
    else if (total() > 17) t.style.fontSize = "11.5px";
    g.append(t);
    const tip = sv("title");
    tip.textContent = c.rule ? `${c.name}: ${c.rule}` : `${c.name} (${c.sub})`;
    g.append(tip);
    requestAnimationFrame(() => {
      if (t.getComputedTextLength && t.getComputedTextLength() > CHIP_W - 10) {
        t.setAttribute("textLength", CHIP_W - 10);
        t.setAttribute("lengthAdjust", "spacingAndGlyphs");
      }
    });
    if (!state.checked) {
      g.addEventListener("pointerdown", (e) => startDrag(e, idx));
    }
    return g;
  }

  // "deGrom"; "M. Ramirez" when two players in the puzzle share a last name
  function shortName(idx) {
    const cards = state.puzzle.cards;
    const last = (n) => n.split(" ").slice(1).join(" ") || n;
    const l = last(cards[idx].name);
    const dup = cards.filter((c) => last(c.name) === l).length > 1;
    return dup ? `${cards[idx].name[0]}. ${l}` : l;
  }

  function drawTray() {
    const tray = $("#tray");
    tray.replaceChildren();
    const cards = state.puzzle.cards;
    const unplaced = cards.map((c, i) => i).filter((i) => state.place[i] === undefined);
    for (const i of unplaced) {
      const c = cards[i];
      const chip = el("div", { class: "chip" + (state.sel === i ? " sel" : ""), title: c.rule ? `${c.name}: ${c.rule}` : `${c.name} (${c.sub})` },
        c.name, el("small", {}, c.sub));
      if (!state.checked) chip.addEventListener("pointerdown", (e) => startDrag(e, i));
      tray.append(chip);
    }
    const n = Object.keys(state.place).length;
    if (!state.checked && n === total()) tray.prepend(el("div", { class: "hint full" }, spareCount()
      ? `Board full! Check your answers whenever you're ready. The ${spareCount()} leftover cards don't count.`
      : `All ${total()} spots filled! Check your answers whenever you're ready.`));
    $("#placed-count").textContent = `${n} / ${total()} spots filled`;
    $("#btn-check").disabled = state.checked || n !== total();
    $("#btn-check").textContent = state.checked ? "Checked" : "Check answers (one try)";
    $("#btn-clear").disabled = state.checked;
    $("#tray-hint").classList.toggle("hidden", state.checked);
  }

  function drawResult() {
    const box = $("#result");
    $(".tray-wrap").classList.toggle("hidden", state.checked);
    if (!state.checked) { box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    const p = state.puzzle;
    const score = p.cards.filter((c, i) => state.place[i] === c.region).length;
    const name = (code) => code === "" ? "None of the three" :
      code.split("").map((k) => p.categories["ABC".indexOf(k)].label).join(" + ") + (code.length === 1 ? " only" : "");
    // misses first, then right answers, then the spare cards that weren't used
    const order = (c, i) => (state.place[i] === undefined ? 200 : state.place[i] === c.region ? 100 : 0) + REGIONS.indexOf(c.region);
    const toggle = el("button", { class: "ghost", onclick: () => { state.showAnswers = !state.showAnswers; drawBoard(); toggle.textContent = state.showAnswers ? "Show my board" : "Show correct spots"; } },
      state.showAnswers ? "Show my board" : "Show correct spots");
    box.replaceChildren(
      el("div", { class: "score" },
        el("span", { class: "big" }, String(score)), el("span", { class: "of" }, `/ ${total()}`),
        el("span", {}, verdict(score / total())),
        el("div", { class: "result-actions" }, toggle, el("button", { class: "primary", onclick: share }, "Share"))),
      el("div", { class: "answers" }, ...p.cards.map((c, i) => [c, i]).sort((a, b) => order(a[0], a[1]) - order(b[0], b[1])).map(([c, i]) => {
        const ok = state.place[i] === c.region, unused = state.place[i] === undefined;
        return el("div", { class: `ans ${ok ? "ok" : unused ? "spare" : "bad"}` },
          el("div", { class: "who" }, `${ok ? "✓" : unused ? "–" : "✗"} ${c.name} `, el("span", { class: "hint" }, c.sub)),
          el("div", { class: "where" }, ok ? name(c.region) : unused ? `${name(c.region)} (not used)` : `${name(c.region)} — you had: ${name(state.place[i])}`),
          el("ul", {}, ...c.facts.map((f, k) => el("li", {}, `${p.pack === "players" ? p.categories[k].label : "ABC"[k]}: ${f}`))));
      })));
  }

  const verdict = (f) => f === 1 ? "Perfect! 🏆" : f >= 0.88 ? "Excellent" : f >= 0.7 ? "Solid" : f >= 0.47 ? "Not bad" : "Tough one";

  // ── interaction ──────────────────────────────────────────────────────────
  function svgPoint(e) {
    const svg = $("#venn");
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    return [p.x, p.y];
  }

  function placeAt([x, y], idx) {
    if (x < 0 || y < 0 || x > 720 || y > 690) return false;
    const code = regionAt(x, y);
    const inRegion = Object.entries(state.place).filter(([i, c]) => c === code && Number(i) !== idx).length;
    if (inRegion >= NEED[code]) {
      toast(code === "" ? "Only one card goes outside all three circles." : `That section only holds ${NEED[code]}.`);
      return false;
    }
    state.place[idx] = code;
    state.sel = null;
    save();
    drawBoard(); drawTray();
    return true;
  }

  function unplace(idx) {
    delete state.place[idx];
    state.sel = null;
    save();
    drawBoard(); drawTray();
  }

  let drag = null;
  function startDrag(e, idx) {
    if (state.checked) return;
    e.preventDefault();
    const c = state.puzzle.cards[idx];
    drag = { idx, x0: e.clientX, y0: e.clientY, moved: false, ghost: null, fromBoard: state.place[idx] !== undefined };
    const move = (ev) => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(ev.clientX - drag.x0, ev.clientY - drag.y0) < 6) return;
      if (!drag.moved) {
        drag.moved = true;
        drag.ghost = el("div", { class: "chip ghost-drag" }, c.name);
        document.body.append(drag.ghost);
      }
      drag.ghost.style.left = `${ev.clientX - 50}px`;
      drag.ghost.style.top = `${ev.clientY - 18}px`;
    };
    const up = (ev) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      const d = drag;
      drag = null;
      if (d.ghost) d.ghost.remove();
      if (!d.moved) {          // a tap: select / deselect, or send a placed chip back
        if (d.fromBoard && state.sel === d.idx) return unplace(d.idx);
        // another player is selected and this one is on the board: put the selected player here
        if (d.fromBoard && state.sel != null && state.sel !== d.idx) return placeAt(svgPoint(ev), state.sel);
        state.sel = state.sel === d.idx ? null : d.idx;
        drawBoard(); drawTray();
        return;
      }
      const svgRect = $("#venn").getBoundingClientRect();
      const inside = ev.clientX >= svgRect.left && ev.clientX <= svgRect.right && ev.clientY >= svgRect.top && ev.clientY <= svgRect.bottom;
      if (inside) placeAt(svgPoint(ev), d.idx);
      else if (d.fromBoard) unplace(d.idx);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  function check() {
    if (Object.keys(state.place).length !== total() || state.checked) return;
    state.checked = true;
    state.sel = null;
    save();
    render();
    if (window.innerWidth < 860) $("#result").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function share() {
    const p = state.puzzle;
    const sq = (i) => (state.place[i] === p.cards[i].region ? "🟩" : "🟥");
    const by = Object.fromEntries(REGIONS.map((r) => [r, []]));
    for (const [i, code] of Object.entries(state.place)) by[code].push(sq(Number(i)));
    const score = p.cards.filter((c, i) => state.place[i] === c.region).length;
    const text = [`Triple Play ${PACKS[p.pack] || ""} #${p.number} — ${score}/${total()}`,
      `◎ ${by.ABC.join("")}  ⧉ ${by.AB.join("")} ${by.AC.join("")} ${by.BC.join("")}`,
      `○ ${by.A.join("")} ${by.B.join("")} ${by.C.join("")}  ✕ ${by[""].join("")}`,
      location.href.split("#")[0]].join("\n");
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(
      () => toast("Result copied — paste it anywhere"), () => prompt("Copy your result:", text));
  }

  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.remove("hidden");
    clearTimeout(toast.t);
    toast.t = setTimeout(() => t.classList.add("hidden"), 2200);
  }

  // ── modals ───────────────────────────────────────────────────────────────
  // the page behind an open dialog is out of reach of Tab and screen readers
  function behindModal(open) {
    for (const n of document.body.children) if (n.id !== "modal" && n.id !== "toast" && n.tagName !== "SCRIPT") n.inert = open;
  }
  let modalReturn = null;   // what had focus before the modal opened
  function modal(...content) {
    $("#modal-body").replaceChildren(...content.filter((x) => x !== null && x !== undefined));
    const title = $("#modal-body").querySelector("h2");
    if (title) title.id = "modal-title";   // the dialog's name (aria-labelledby)
    if ($("#modal").classList.contains("hidden")) modalReturn = document.activeElement;
    $("#modal").classList.remove("hidden");
    behindModal(true);
    $("#modal-close").focus();
  }
  function closeModal(refocus = true) {
    if ($("#modal").classList.contains("hidden")) return;
    $("#modal").classList.add("hidden");
    behindModal(false);
    const back = modalReturn;
    modalReturn = null;
    if (refocus && back && back !== document.body && document.contains(back)) back.focus();
  }
  function showHelp() {
    modal(el("h2", {}, "How to play"),
      el("p", {}, "Place each card into the one section of the three-circle Venn diagram where it belongs. Standard baseball puzzles have 11 spots:"),
      el("ul", {},
        el("li", {}, "1 in the center (fits all three circles)"),
        el("li", {}, "1 in each two-circle overlap"),
        el("li", {}, "2 in each single-circle section (3 on Sundays)"),
        el("li", {}, "1 outside all three circles")),
      el("p", {}, "Every baseball puzzle pairs a team, a position, and a third category (a stat milestone, an award, or birthplace). We only include players who clearly fit—or clearly don't fit—each circle."),
      el("p", {}, "Mondays flip it around: the three circles are three players, and the 8 cards are teams, positions and stats or honors. Each card goes where it's true of exactly those players (the center if all three, outside if none), one card per section, by the same clear-cut rules."),
      el("p", {}, "Drag a card onto the diagram, or tap a card and then tap where you want it. Tap a placed card twice to move it back to the tray."),
      el("p", {}, "You only get one check, and you score a point for every card in the right spot."),
      el("p", {}, "A fresh puzzle drops every day: Three Players on Monday (MLB's traditional off day), and baseball players Tuesday through Sunday—Tuesday easiest (the most famous players), Friday and Saturday hardest, with a bigger board on Sunday."),
      el("p", { class: "hint" }, "Tip: tap any circle label to see its exact cutoff rules."),
      el("p", { class: "hint" }, `Data: ${state.index?.source || "Lahman Baseball Database"}.`));
  }
  function showRules() {
    const p = state.puzzle;
    modal(el("h2", {}, "Today's rules"),
      el("ul", { class: "rule-list" }, ...p.categories.map((c, i) =>
        el("li", {}, el("strong", { style: `color:${COLORS["ABC"[i]]}` }, c.label), " — ", c.rule))),
      p.pack === "players" ? el("ul", { class: "rule-list" }, ...p.cards.map((c) => el("li", {}, el("strong", {}, c.name), " — ", c.rule))) : null,
      el("p", { class: "hint" }, p.pack === "places"
        ? "Teams and facts reflect the 2026 season. Metro areas include suburban teams (so the Giants and Jets count for New York), and states include every team and school inside their borders."
        : p.pack === "players"
        ? "Stats are regular-season totals from the Lahman Baseball Database. Every card is a clear yes or clear no for each player: a team he played at least 3 seasons and 25% of his games for (or never played for); a position where he played 78%+ of his games (or under 50 games); and no stat where he's anywhere near the cutoff."
        : "Stats are regular-season totals from the Lahman Baseball Database. Every player is a clear yes or clear no for each circle: either zero games with a team or at least 3 seasons and 25% of their games there; either 78%+ of games at a position or under 50 games there; and nobody anywhere near a stat's cutoff."));
  }
  async function showArchive() {
    const list = [...available()].reverse();
    const saves = new Map(list.map((q) => [q.date, loadSaved(q.date)]));
    // load the months of played days to score them (from what's already saved; nothing new is stored)
    const need = new Set(list.filter((q) => saves.get(q.date)?.checked).map((q) => q.date.slice(0, 7)));
    await Promise.all([...need].filter((m) => !months[m]).map((m) =>
      fetch(`puzzles/daily/${m}.json`).then((r) => r.json()).then((d) => { months[m] = d; }).catch(() => null)));
    let right = 0, spots = 0, perfect = 0, n = 0;
    const items = list.map((q) => {
      const saved = saves.get(q.date);
      let s = "not played";
      if (saved?.checked) {
        s = "played";
        const m = months[q.date.slice(0, 7)];
        const pz = m && m.find((x) => x.date === q.date);
        if (pz) {
          const got = pz.cards.filter((c, i) => saved.place?.[i] === c.region).length;
          const of = Object.values(pz.need || NEED_17).reduce((a, b) => a + b, 0);
          s = `${got}/${of}`;
          right += got; spots += of; n++; if (got === of) perfect++;
        }
      } else if (saved && Object.keys(saved.place || {}).length) s = "in progress";
      const d = new Date(q.date + "T12:00:00");
      return el("button", { class: saved?.checked ? "done" : "", onclick: () => { closeModal(false); location.hash = q.date; } },
        `#${q.number} · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`,
        el("span", { class: "s" }, `${q.pack === "places" ? "cities & states" : q.pack === "players" ? "three players" : q.level === "big" ? "big Sunday" : q.level} · ${s}`));
    });
    const summary = n
      ? `${n} played · ${right} of ${spots} spots right (${Math.round(100 * right / spots)}%) · ${perfect} perfect`
      : "None played yet on this device.";
    modal(el("h2", {}, "Archive"), el("p", { class: "arch-sum" }, summary), el("div", { class: "arch" }, ...items));
  }

  // ── boot ─────────────────────────────────────────────────────────────────
  async function boot() {
    $("#packs").replaceChildren();
    state.index = await (await fetch("puzzles/daily/index.json")).json();
    const go = () => {
      const want = location.hash.slice(1);
      const list = available();
      const pick = list.find((q) => q.date === want) || list.at(-1) || state.index.puzzles[0];
      loadPuzzle(pick.date);
    };
    window.addEventListener("hashchange", go);
    let rz;
    window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => state.puzzle && drawBoard(), 150); });
    $("#btn-check").addEventListener("click", check);
    $("#btn-clear").addEventListener("click", () => { state.place = {}; state.sel = null; save(); drawBoard(); drawTray(); });
    $("#btn-help").addEventListener("click", showHelp);
    $("#btn-archive").addEventListener("click", showArchive);
    $("#modal-close").addEventListener("click", () => closeModal());
    $("#modal").addEventListener("click", (e) => { if (e.target.id === "modal") closeModal(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !$("#modal").classList.contains("hidden")) { e.preventDefault(); closeModal(); } });
    go();
    if (!store.get("triple-play:seen-help")) { store.set("triple-play:seen-help", "1"); showHelp(); }
  }
  boot().catch((err) => { document.body.prepend(el("p", { style: "color:#b91c1c;padding:12px" }, `Could not load the puzzle: ${err.message}`)); });
})();
