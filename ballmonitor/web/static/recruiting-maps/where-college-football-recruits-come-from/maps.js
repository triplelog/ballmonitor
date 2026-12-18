/* Draws every map card present on the page (cards not shown are hidden, not removed). */
(() => {
  const DATA = window.TL_EMBED_DATA;
  const R = 11.7;
  const statePaths = Object.entries(DATA.states).map(([st, d]) => [st, new Path2D(d)]);
  function drawHexPath(ctx, cx, cy, r) {
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 180) * (60 * k - 30);
      const px = cx + r * Math.cos(a), py = cy + r * Math.sin(a);
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function drawStateBorders(ctx, strokeCol = "rgba(255,255,255,0.82)", lw = 1.15) {
    ctx.save();
    ctx.strokeStyle = strokeCol; ctx.lineWidth = lw * px1(ctx); ctx.lineJoin = "round";
    for (const [, p] of statePaths) ctx.stroke(p);
    if (DATA.inset && DATA.inset.HI) {           // the Hawaii inset's frame and name (not to scale with the mainland)
      const [x, y, w, h] = DATA.inset.HI;
      ctx.setLineDash([]); ctx.strokeStyle = "rgba(87,96,106,0.75)"; ctx.lineWidth = 0.9 * px1(ctx); ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = "#57606a"; ctx.font = `${11 * px1(ctx)}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif`;
      ctx.textAlign = "left"; ctx.textBaseline = "top"; ctx.fillText("Hawaii", x + 4 * px1(ctx), y + 3 * px1(ctx));
    }
    ctx.restore();
  }

  // Cells: hexes cut at state lines, small pieces merged into a neighbouring cell of the same state. A cell is drawn
  // as its member hexes (DATA.cellHexes) clipped to its state; DATA.hexes[i] = [x, y, state, label, labelX, labelY].
  const HG = DATA.hexGrid, CH = DATA.cellHexes;
  const statePathOf = Object.fromEntries(statePaths);
  function hexSub(ctx, cx, cy, r) {
    for (let k = 0; k < 6; k++) {
      const a = (Math.PI / 180) * (60 * k - 30);
      const px = cx + r * Math.cos(a), py = cy + r * Math.sin(a);
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }
  function fillCell(ctx, i, style) {
    ctx.save(); ctx.clip(statePathOf[DATA.hexes[i][2]]);
    ctx.beginPath(); for (const h of CH[i]) hexSub(ctx, HG[h][0], HG[h][1], R + 0.45);
    ctx.fillStyle = style; ctx.fill(); ctx.restore();
  }
  function washCell(ctx, i, style) { fillCell(ctx, i, style); }
  // Outline a shape drawn by drawMask(g) in ctx's current transform: black ring outside (2.5 px), white ring inside
  // (1 px), in screen pixels. Rings come from shifted copies of the shape's mask (dilate / erode).
  const MK = [0, 1, 2, 3].map(() => document.createElement("canvas"));
  function markShape(ctx, drawMask) {
    const W = ctx.canvas.width, H = ctx.canvas.height, T = ctx.getTransform();
    for (const c of MK) if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    const [m, o, e, w] = MK.map(c => c.getContext("2d"));
    for (const g of [m, o, e, w]) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = "source-over"; g.clearRect(0, 0, W, H); }
    m.setTransform(T); m.fillStyle = "#000"; drawMask(m); m.setTransform(1, 0, 0, 1, 0, 0);
    const shifts = (rad, n) => Array.from({ length: n }, (_, k) => [rad * Math.cos(2 * Math.PI * k / n), rad * Math.sin(2 * Math.PI * k / n)]);
    for (const [dx, dy] of shifts(2.5, 16)) o.drawImage(MK[0], dx, dy);              // dilate
    o.globalCompositeOperation = "destination-out"; o.drawImage(MK[0], 0, 0);           // outer ring
    o.globalCompositeOperation = "source-in"; o.fillStyle = "#111"; o.fillRect(0, 0, W, H);
    e.drawImage(MK[0], 0, 0); e.globalCompositeOperation = "destination-in";          // erode by 1 px
    for (const [dx, dy] of shifts(1, 8)) e.drawImage(MK[0], dx, dy);
    w.drawImage(MK[0], 0, 0); w.globalCompositeOperation = "destination-out"; w.drawImage(MK[2], 0, 0);   // inner ring
    w.globalCompositeOperation = "source-in"; w.fillStyle = "#fff"; w.fillRect(0, 0, W, H);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(MK[1], 0, 0); ctx.drawImage(MK[3], 0, 0); ctx.restore();
  }
  function markCell(ctx, i) {
    markShape(ctx, g => {
      g.save(); g.clip(statePathOf[DATA.hexes[i][2]]);
      g.beginPath(); for (const h of CH[i]) hexSub(g, HG[h][0], HG[h][1], R + 0.45); g.fill(); g.restore();
    });
  }
  function markHex(ctx, x, y, r) { markShape(ctx, g => { g.beginPath(); hexSub(g, x, y, r); g.fill(); }); }
  // The drafts' state outlines don't meet exactly, so cells clipped to them leave hairline gaps that open up when
  // zoomed. First pass: each cell's whole member hexes, clipped to the national outline (DATA.nation, gaps closed);
  // second pass: the cells clipped to their states on top.
  const NATION = new Path2D(DATA.nation);
  function fillCells(ctx, colorOf) {
    const cols = DATA.hexes.map((_, i) => colorOf(i));
    ctx.save(); ctx.clip(NATION);
    for (let i = 0; i < cols.length; i++) {
      ctx.beginPath(); for (const h of CH[i]) hexSub(ctx, HG[h][0], HG[h][1], R + 0.45);
      ctx.fillStyle = cols[i]; ctx.fill();
    }
    ctx.restore();
    for (let i = 0; i < cols.length; i++) fillCell(ctx, i, cols[i]);
  }
  function mixHex(hex, a) {      // opaque colour = hex over white at opacity a
    const n = parseInt(hex.slice(1), 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return `rgb(${Math.round(255 + (r - 255) * a)},${Math.round(255 + (g - 255) * a)},${Math.round(255 + (b - 255) * a)})`;
  }
  const CELL_AT = new Map();
  CH.forEach((hs, i) => { for (const h of hs) CELL_AT.set(h + "|" + DATA.hexes[i][2], i); });
  const probe = document.createElement("canvas").getContext("2d");
  // ---- Zoom and pan. A view maps world points (the canvas's own 1x coordinates) to the canvas: p = k * w + t.
  // Wheel zooms only after the map has been clicked/touched (or with Ctrl/Cmd, which trackpad pinch sends);
  // touch: one finger scrolls the page at 1x and pans when zoomed, two fingers pinch.
  const ZMAX = 6;
  function makeView(canvas, redraw) {
    const W = canvas.width, H = canvas.height;
    const v = { k: 1, tx: 0, ty: 0, armed: false, dragging: false, moved: false, last: 0 };
    const clamp = () => {
      v.k = Math.min(ZMAX, Math.max(1, v.k));
      v.tx = Math.min(0, Math.max(W - v.k * W, v.tx)); v.ty = Math.min(0, Math.max(H - v.k * H, v.ty));
      canvas.style.touchAction = v.k > 1.001 ? "none" : "pan-x pan-y";
    };
    const toCanvas = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height]; };
    v.toWorld = e => { const [x, y] = toCanvas(e); return [(x - v.tx) / v.k, (y - v.ty) / v.k]; };
    v.apply = ctx => ctx.setTransform(v.k, 0, 0, v.k, v.tx, v.ty);
    v.screen = (x, y) => [v.k * x + v.tx, v.k * y + v.ty];
    v.key = () => v.k.toFixed(3) + "," + v.tx.toFixed(1) + "," + v.ty.toFixed(1);
    v.zoomAt = (cx, cy, f) => {
      const k0 = v.k; v.k = Math.min(ZMAX, Math.max(1, v.k * f)); const sc = v.k / k0;
      v.tx = cx - (cx - v.tx) * sc; v.ty = cy - (cy - v.ty) * sc; clamp(); v.last = performance.now(); redraw();
    };
    v.reset = (draw = true) => { v.k = 1; v.tx = 0; v.ty = 0; clamp(); v.last = 0; if (draw) redraw(); };
    const wrap = canvas.parentElement; wrap.style.position = "relative";
    const ui = document.createElement("div"); ui.className = "zoom-ui";
    ui.innerHTML = '<button type="button" data-z="in" aria-label="Zoom in" title="Zoom in">+</button><button type="button" data-z="out" aria-label="Zoom out" title="Zoom out">−</button><button type="button" data-z="reset" aria-label="Reset zoom" title="Reset zoom">⟲</button>';
    wrap.appendChild(ui);
    ui.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.z === "reset") v.reset(); else v.zoomAt(W / 2, H / 2, b.dataset.z === "in" ? 1.6 : 1 / 1.6);
    });
    const hint = document.createElement("div"); hint.className = "zoom-hint";
    hint.textContent = "Click map, then scroll to zoom · drag to pan";
    wrap.appendChild(hint);
    let hintT = 0;
    canvas.addEventListener("wheel", e => {
      if (!(v.armed || e.ctrlKey || e.metaKey)) {
        hint.style.opacity = "1"; clearTimeout(hintT); hintT = setTimeout(() => { hint.style.opacity = "0"; }, 1600); return;
      }
      e.preventDefault();
      const [x, y] = toCanvas(e);
      v.zoomAt(x, y, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0022)));
    }, { passive: false });
    canvas.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") v.armed = false; });
    const pts = new Map(); let start = null, pinch = null;
    canvas.addEventListener("pointerdown", e => {
      v.armed = true; pts.set(e.pointerId, toCanvas(e));
      if (pts.size === 1) { start = { p: toCanvas(e), tx: v.tx, ty: v.ty }; v.moved = false; }
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.max(1, Math.hypot(a[0] - b[0], a[1] - b[1])), k: v.k, c: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], tx: v.tx, ty: v.ty };
      }
      if (e.pointerType !== "touch" || v.k > 1.001 || pts.size === 2) { try { canvas.setPointerCapture(e.pointerId); } catch (_) {} }
    });
    canvas.addEventListener("pointermove", e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, toCanvas(e));
      if (pts.size === 2 && pinch) {
        const [a, b] = [...pts.values()];
        const k1 = Math.min(ZMAX, Math.max(1, pinch.k * Math.hypot(a[0] - b[0], a[1] - b[1]) / pinch.d)), sc = k1 / pinch.k;
        const c = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        v.k = k1; v.tx = c[0] - (pinch.c[0] - pinch.tx) * sc; v.ty = c[1] - (pinch.c[1] - pinch.ty) * sc;
        clamp(); v.moved = v.dragging = true; v.last = performance.now(); redraw(); return;
      }
      if (start && pts.size === 1) {
        if (e.pointerType === "touch" && v.k <= 1.001) return;
        const p = toCanvas(e), dx = p[0] - start.p[0], dy = p[1] - start.p[1];
        if (!v.moved && Math.hypot(dx, dy) < 4) return;
        v.moved = v.dragging = true; v.tx = start.tx + dx; v.ty = start.ty + dy; clamp(); v.last = performance.now(); redraw();
      }
    });
    const up = e => {
      pts.delete(e.pointerId); if (pts.size < 2) pinch = null;
      if (pts.size === 0) { start = null; if (v.dragging) { v.dragging = false; v.last = performance.now(); redraw(); } }
    };
    canvas.addEventListener("pointerup", up); canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("click", e => { if (v.moved) { e.stopImmediatePropagation(); v.moved = false; } }, true);
    clamp();
    canvas.__view = v;
    return v;
  }
  function evtWorld(canvas, evt) {
    if (canvas.__view) return canvas.__view.toWorld(evt);
    const rect = canvas.getBoundingClientRect();
    return [(evt.clientX - rect.left) * (canvas.width / rect.width), (evt.clientY - rect.top) * (canvas.height / rect.height)];
  }
  const px1 = ctx => 1 / ctx.getTransform().a;        // one screen pixel in current drawing units
  function nearestHex(canvas, evt, ox = 0, oy = 0) {
    const [wx, wy] = evtWorld(canvas, evt);
    const mx = wx - ox, my = wy - oy;
    let bh = -1, bd = (R * 1.15) ** 2;
    for (let h = 0; h < HG.length; h++) {
      const d2 = (HG[h][0] - mx) ** 2 + (HG[h][1] - my) ** 2;
      if (d2 < bd) { bd = d2; bh = h; }
    }
    if (bh < 0) return -1;
    for (const [st, p] of statePaths) if (probe.isPointInPath(p, mx, my) && CELL_AT.has(bh + "|" + st)) return CELL_AT.get(bh + "|" + st);
    return DATA.hexCell[bh];
  }

  // ---- Part 3
  const NY = DATA.meta.nYears, NYD = 9;           // talent: 15 classes (2012-26); draft: 9 classes (2012-20)
  const fmt = x => x < 100 ? x.toFixed(1) : Math.round(x).toLocaleString();
  const city = i => DATA.hexes[i][3], stOf = i => DATA.hexes[i][2], stName = st => DATA.stateNames[st] || st;
  function seqColor(t) {
    const stops = [[246,245,240],[254,224,139],[253,174,97],[244,109,67],[215,48,39],[127,0,13]];
    const x = Math.max(0, Math.min(1, t)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i, a = stops[i], b = stops[i + 1];
    return `rgb(${Math.round(a[0]+(b[0]-a[0])*f)},${Math.round(a[1]+(b[1]-a[1])*f)},${Math.round(a[2]+(b[2]-a[2])*f)})`;
  }
  function radiusColor(mi, maxMi = 700) {
    if (mi >= 9999) return "#5b0009";
    const stops = [[0,90,50],[65,171,93],[199,233,180],[254,217,118],[244,109,67],[127,0,13]];
    const t = Math.max(0, Math.min(1, Math.pow(mi / maxMi, 0.62))), x = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i, a = stops[i], b = stops[i + 1];
    return `rgb(${Math.round(a[0]+(b[0]-a[0])*f)},${Math.round(a[1]+(b[1]-a[1])*f)},${Math.round(a[2]+(b[2]-a[2])*f)})`;
  }
  function posLiftColor(lift) {
    if (lift < 0.72) return "#313695"; if (lift < 0.88) return "#74add1"; if (lift < 1.08) return "#f0efe9";
    if (lift < 1.22) return "#fdae61"; if (lift < 1.42) return "#f46d43"; return "#b2182b";
  }
  function shiftColor(pct) {                       // change in the area's share of the nation's blue-chips (%)
    if (Math.abs(pct) < 8) return "#f0efe9";
    if (pct > 0) { const t = Math.min(1, pct / 80); return `rgb(${Math.round(240-213*t)},${Math.round(239-119*t)},${Math.round(233-178*t)})`; }
    const t = Math.min(1, -pct / 60); return `rgb(${Math.round(240-122*t)},${Math.round(239-197*t)},${Math.round(233-102*t)})`;
  }
  function oeColor(v) {
    const lo = [140,81,10], mid = [245,243,236], hi = [1,102,94];
    const t = Math.max(-1, Math.min(1, Math.log(v) / Math.log(1.35))), a = t < 0 ? lo : hi, f = Math.abs(t);
    return `rgb(${Math.round(mid[0]+(a[0]-mid[0])*f)},${Math.round(mid[1]+(a[1]-mid[1])*f)},${Math.round(mid[2]+(a[2]-mid[2])*f)})`;
  }
  // ---- Washington, DC inset (Part 3 only): DC is one whole-district cell, a few pixels on the map. A box in the Atlantic with
  // a diamond (DC's shape) and a leader line to the real DC stands in for it: colour, hover/click, outlines. Both highlight together.
  const DCI = DATA.hexes.findIndex(h => h[2] === "DC"), DCBOX = [742, 228, 36, 36];
  function dcPath(g) { const [x, y, w] = DCBOX, cx = x + w / 2, cy = y + w / 2, r = w / 2 - 4; g.moveTo(cx, cy - r); g.lineTo(cx + r, cy); g.lineTo(cx, cy + r); g.lineTo(cx - r, cy); g.closePath(); }
  function drawDCInset(ctx, fill) {
    if (DCI < 0) return;
    const p = px1(ctx), [x, y, w, h] = DCBOX;
    ctx.save();
    ctx.strokeStyle = "rgba(87,96,106,0.75)"; ctx.lineWidth = 0.9 * p;
    ctx.beginPath(); ctx.moveTo(DATA.hexes[DCI][0], DATA.hexes[DCI][1]); ctx.lineTo(x, y + h / 2); ctx.stroke();
    ctx.fillStyle = "#fff"; ctx.fillRect(x, y, w, h); ctx.strokeRect(x, y, w, h);
    ctx.beginPath(); dcPath(ctx); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = "rgba(30,35,42,0.55)"; ctx.lineWidth = 1.1 * p; ctx.stroke();
    ctx.fillStyle = "#57606a"; ctx.font = `${10.5 * p}px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif`;
    ctx.textAlign = "center"; ctx.textBaseline = "top"; ctx.fillText("Washington, DC", x + w / 2, y + h + 3 * p);
    ctx.restore();
  }
  function inDC(cv, e) { if (DCI < 0) return false; const [wx, wy] = evtWorld(cv, e), [x, y, w, h] = DCBOX; return wx >= x && wx <= x + w && wy >= y && wy <= y + h; }
  const pickCell = (cv, e) => inDC(cv, e) ? DCI : nearestHex(cv, e);
  function maskCells(g, cells) {
    for (const i of cells) {
      g.save(); g.clip(statePathOf[DATA.hexes[i][2]]); g.beginPath(); for (const h of CH[i]) hexSub(g, HG[h][0], HG[h][1], R + 0.45); g.fill(); g.restore();
      if (i === DCI) { g.beginPath(); dcPath(g); g.fill(); }
    }
  }
  function maskStates(g, sts) { for (const st of sts) { if (statePathOf[st]) g.fill(statePathOf[st]); if (st === "DC") { g.beginPath(); dcPath(g); g.fill(); } } }
  const cellsOf = st => DATA.hexes.map((h, i) => h[2] === st ? i : -1).filter(i => i >= 0);
  const statesOf = cells => [...new Set(cells.map(i => DATA.hexes[i][2]))];
  // A map of cells or, on lenses that colour by state (opt.stateFill() returns a colour function), of states.
  // Hover shows a cell (or its whole state), click pins it, Shift/Ctrl/Cmd-click or "Select several" adds cells or states
  // (opt.multi), Escape or Clear clears. The selection is kept as cells, so switching lens maps a state to its cells and
  // cells to their whole states.
  function cellMap(o) {
    const cv = document.getElementById(o.canvas), ctx = cv.getContext("2d"), card = document.getElementById(o.card);
    const sel = new Set(); let pin = false, pooled = false, shown = -1, multi = false;
    const byState = () => !!(o.stateFill && o.stateFill());
    const unit = i => byState() ? cellsOf(DATA.hexes[i][2]) : [i];
    const view = makeView(cv, () => draw());
    // a custom colour scale (the image editor's, window.BMMapScale below): fn(value) -> colour, null = the map's own
    let scaleFn = null;
    const num = v => v === null || v === undefined || !isFinite(v) ? null : v;
    const cellColor = i => { if (scaleFn && o.value) { const v = num(o.value(i)); if (v !== null) return scaleFn(v); } return o.color(i); };
    const stateColor = sf => st => { if (scaleFn && o.stateValue) { const v = num(o.stateValue(st)); if (v !== null) return scaleFn(v); } return sf(st); };
    function draw(hover = []) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, cv.width, cv.height); view.apply(ctx);
      const sf = byState() ? stateColor(o.stateFill()) : null;
      if (sf) { for (const [st, p] of statePaths) { ctx.fillStyle = sf(st); ctx.fill(p); } }
      else fillCells(ctx, cellColor);
      drawStateBorders(ctx, "rgba(30,35,42,0.55)", 1.1);
      drawDCInset(ctx, sf ? sf("DC") : cellColor(DCI));
      if (o.extra) o.extra(ctx);
      const cells = sel.size ? [...sel] : hover;
      if (cells.length) markShape(ctx, g => byState() ? maskStates(g, statesOf(cells)) : maskCells(g, cells));
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    }
    function show(cells) {
      if (!cells.length) return;
      const ro = document.getElementById(o.readout), st = byState(), sts = statesOf(cells);
      const many = pooled || (st ? sts.length > 1 : cells.length > 1);
      const names = st ? sts.map(stName) : [...new Set(cells.map(city))];
      let html = !many ? (st ? o.stateText(sts[0]) : o.cellText(cells[0]))
        : `<strong>${st ? sts.length + (sts.length === 1 ? " state" : " states") : cells.length + (cells.length === 1 ? " cell" : " cells")} selected</strong> (${names.slice(0, 3).join("; ")}${names.length > 3 ? "…" : ""}) · ` + (st ? o.statesText(sts) : o.poolText(cells));
      if (pin && !many) html += ' <span class="pin-badge" title="Click again or press Escape to unpin">Pinned</span>';
      ro.innerHTML = html; selUI();
      if (o.table) document.getElementById(o.table).innerHTML = st ? o.stateTable(sts) : o.tableHtml(cells);
    }
    const current = () => sel.size ? [...sel] : shown >= 0 ? unit(shown) : [];
    if (card && card.hasAttribute("data-embed") && o.value) window.BMMapScale = {
      info: () => {
        const st = byState();
        const values = (st ? statePaths.map(([k]) => num(o.stateValue ? o.stateValue(k) : null)) : DATA.hexes.map((_, i) => num(o.value(i)))).filter(v => v !== null);
        return values.length > 2 ? { values, label: o.scaleLabel ? o.scaleLabel() : "", neutral: o.neutral ? o.neutral() : null } : null;
      },
      set: fn => { scaleFn = fn || null; draw(); },
    };
    function clear() { sel.clear(); pin = pooled = false; draw(); show(current()); selUI(); }
    // "Select several" (a toggle) and "Clear" (only while something is selected): an overlay in the map's bottom-right corner,
    // fixed on screen while zooming or panning
    let mb = null, cb = null;
    if (o.multi) {
      const ui = document.createElement("div"); ui.className = "sel-ui";
      ui.innerHTML = '<button type="button" data-multi aria-pressed="false" title="Tap or click several cells to add them up (or shift-click)">Multi-select</button><button type="button" data-clear hidden title="Clear the selection (Escape)">Clear</button>';
      cv.parentElement.appendChild(ui); mb = ui.querySelector("[data-multi]"); cb = ui.querySelector("[data-clear]");
      const hint = document.createElement("div"); hint.className = "sel-hint"; hint.hidden = true;
      hint.textContent = "Drag to paint"; ui.appendChild(hint);
      let hintT = 0;
      const showHint = on => {                 // shown when the mode turns on, fades after 3 s (just hidden under reduced motion)
        clearTimeout(hintT); hint.classList.remove("fade"); hint.hidden = !on; if (!on) return;
        hintT = setTimeout(() => { if (matchMedia("(prefers-reduced-motion: reduce)").matches) { hint.hidden = true; return; }
          hint.classList.add("fade"); hintT = setTimeout(() => { hint.hidden = true; }, 450); }, 3000);
      };
      const wrap = cv.parentElement;
      // leaving the mode keeps the selection (Clear, Escape or a plain click on a cell replace it); drag-to-pan resumes
      mb.addEventListener("click", () => { multi = !multi; mb.setAttribute("aria-pressed", String(multi)); showHint(multi); wrap.classList.toggle("painting", multi); });
      cb.addEventListener("click", () => { clear(); mb.focus(); });
      // Paint: in Select several mode a one-pointer drag adds every cell (or state, on a state lens) it passes over, or removes them
      // when it starts on a selected one. Samples between pointer moves are filled in at about half a cell on screen, hit-tested
      // through the zoom. Two pointers (pinch) and Space+drag still pan; a click without a drag toggles one cell as before.
      // The handlers run in the capture phase on the map's wrapper, so they come before the zoom/pan and hover handlers.
      let paint = null, painted = false, raf = 0, space = false, over = false; const ptrs = new Set();
      const render = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; draw(); show(sel.size ? [...sel] : current()); }); };
      const applyAt = ev => {
        const i = pickCell(cv, ev); if (i < 0) return;
        const u = unit(i), key = u.join(","); if (paint.seen.has(key)) return; paint.seen.add(key);
        for (const c of u) paint.erase ? sel.delete(c) : sel.add(c);
        pooled = pin = sel.size > 0; shown = i; render();
      };
      wrap.addEventListener("pointerdown", e => {
        if (e.target !== cv) return; ptrs.add(e.pointerId);
        if (!multi || space || ptrs.size > 1) { paint = null; return; }
        const i = pickCell(cv, e);
        paint = { id: e.pointerId, x: e.clientX, y: e.clientY, last: [e.clientX, e.clientY], started: false, seen: new Set(), erase: i >= 0 && unit(i).every(c => sel.has(c)) };
        painted = false;
      }, true);
      wrap.addEventListener("pointermove", e => {
        if (!paint || e.pointerId !== paint.id || ptrs.size > 1 || space) return;
        e.stopPropagation();                                        // no panning and no hover while painting
        if (!paint.started) { if (Math.hypot(e.clientX - paint.x, e.clientY - paint.y) < 4) return; paint.started = painted = true; applyAt({ clientX: paint.x, clientY: paint.y }); }
        const r = cv.getBoundingClientRect(), stepPx = Math.max(2, R * view.k * (r.width / cv.width) / 2);
        const [x0, y0] = paint.last, n = Math.max(1, Math.ceil(Math.hypot(e.clientX - x0, e.clientY - y0) / stepPx));
        for (let k = 1; k <= n; k++) applyAt({ clientX: x0 + (e.clientX - x0) * k / n, clientY: y0 + (e.clientY - y0) * k / n });
        paint.last = [e.clientX, e.clientY];
      }, true);
      const end = e => { ptrs.delete(e.pointerId); if (paint && e.pointerId === paint.id) { paint = null; if (painted) selUI(); } };
      wrap.addEventListener("pointerup", end, true); wrap.addEventListener("pointercancel", end, true);
      wrap.addEventListener("click", e => { if (painted && e.target === cv) { e.stopPropagation(); painted = false; } }, true);   // the click that ends a stroke
      wrap.addEventListener("pointerenter", () => { over = true; }); wrap.addEventListener("pointerleave", () => { over = false; });
      document.addEventListener("keydown", e => { if (e.key === " " && multi && over && !e.target.closest("button,input,select,textarea")) { space = true; e.preventDefault(); } });
      document.addEventListener("keyup", e => { if (e.key === " ") space = false; });
    }
    function selUI() { if (cb) cb.hidden = !sel.size; }
    cv.addEventListener("pointermove", e => { if (view.dragging || pin) return; const i = pickCell(cv, e); const u = i >= 0 ? unit(i) : []; draw(u); if (i >= 0) { shown = i; show(u); } });
    cv.addEventListener("click", e => {
      const i = pickCell(cv, e);
      if (o.multi && i >= 0 && (e.shiftKey || e.ctrlKey || e.metaKey || multi)) {
        const u = unit(i), all = u.every(c => sel.has(c));
        for (const c of u) all ? sel.delete(c) : sel.add(c);
        pooled = pin = sel.size > 0; shown = i; draw(); show(sel.size ? [...sel] : u); return;
      }
      if (i < 0) { if (sel.size) clear(); return; }
      const u = unit(i), same = pin && !pooled && u.length === sel.size && u.every(c => sel.has(c));
      sel.clear(); pooled = false; shown = i;
      if (same) { pin = false; draw(u); show(u); } else { for (const c of u) sel.add(c); pin = true; draw(); show(u); }
    });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && sel.size) clear(); });
    const api = { draw: () => {                    // after a lens change: widen cells to whole states on a state lens
        if (sel.size && byState()) for (const st of statesOf([...sel])) for (const c of cellsOf(st)) sel.add(c);
        draw(); show(current()); selUI(); },
      view, start: i => { shown = i; draw(); show(unit(i)); },
      selected: () => [...sel], hit: (x, y) => pickCell(cv, { clientX: x, clientY: y }) };
    (window.__p3maps = window.__p3maps || {})[o.canvas] = api;      // for tests
    return api;
  }
  const defaultCell = DATA.hexes.reduce((b, h, i) => h[3] === "Atlanta, GA" && (b < 0 || DATA.cellTalent[i][1] > DATA.cellTalent[b][1]) ? i : b, -1);
  const tbl = (head, rows) => `<thead><tr>${head.map((h, k) => `<th${k ? ' class="num"' : ""}>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, k) => k ? `<td class="num">${c}</td>` : `<th>${c}</th>`).join("")}</tr>`).join("")}</tbody>`;
  const how = (i, rk, bk, what) => {
    const t = DATA.cellTalent[i], rule = t[rk], bw = t[bk];
    return rule === 1 ? "local sample" : `smoothed, ${bw} mi${rule === 3 ? " incl. nearby states" : ` in ${stName(stOf(i))}`}`;
  };

  // ---- MAP 1: talent
  const NST = Object.keys(DATA.states).length;     // states on the map (incl. DC and Hawaii)
  const stRank = (st, k) => 1 + Object.values(DATA.stateStats).filter(v => v[k] > DATA.stateStats[st][k]).length;
  function statePool(sts) {
    const S = sts.map(st => DATA.stateStats[st]).filter(Boolean), sum = k => S.reduce((a, v) => a + v[k], 0);
    const pop = sum("pop"), f = sum("fbs"), b = sum("blue"), e = sum("eb"), l = sum("lb");
    const pos = Object.fromEntries(["QB", "Skill", "OL_TE", "Front7"].map(k => [k, S.reduce((a, v) => a + v.pos[k] * v.fbs, 0) / Math.max(1, f)]));
    return { pop, f, b, e, l, pos, fpc: f / Math.max(1e-9, pop) / NY, bpc: b / Math.max(1e-9, pop) / NY,
      sh: e + l > 0 ? 100 * ((l / DATA.nat.blueL) / Math.max(1e-9, e / DATA.nat.blueE) - 1) : 0 };
  }
  let hotMode = "metro_blue";
  const NATB = DATA.cellTalent.reduce((a, t) => a + t[1], 0), NATF = DATA.cellTalent.reduce((a, t) => a + t[0], 0);
  function talentPool(cells) {
    const T = DATA.cellTalent, f = cells.reduce((a, i) => a + T[i][0], 0), b = cells.reduce((a, i) => a + T[i][1], 0);
    const lift = k => cells.reduce((a, i) => a + T[i][k] * T[i][0], 0) / Math.max(1, f) / 100;
    const e = cells.reduce((a, i) => a + T[i][8], 0), l = cells.reduce((a, i) => a + T[i][9], 0);
    const sh = cells.length === 1 ? T[cells[0]][7] : (e + l > 0 ? 100 * ((l / DATA.nat.blueL) / Math.max(1e-9, e / DATA.nat.blueE) - 1) : 0);
    const rate = cells.length === 1 ? T[cells[0]][2] / 10 : 100 * b / Math.max(1, f);
    return { f, b, rate, qb: lift(3), sk: lift(4), ol: lift(5), f7: lift(6), e, l, sh };
  }
  const M1 = cellMap({ card: "p3-map1-card", canvas: "cv-hotbeds", readout: "ro-hotbeds", table: "t3-hot", multi: true,
    stateFill: () => hotMode.startsWith("st_") ? (st => { const s = DATA.stateStats[st]; const v = s ? (hotMode === "st_blue_pc" ? s.blue_pc : s.fbs_pc) : 0;
      return seqColor(Math.pow(Math.min(1, v / (hotMode === "st_blue_pc" ? 4.2 : 21.0)), 0.75)); }) : null,
    color: i => { const t = DATA.cellTalent[i];
      if (hotMode === "metro_blue") return seqColor(Math.pow(Math.min(1, t[1] / NY / 16), 0.5));
      if (hotMode === "pos_ol") return posLiftColor(t[5] / 100);
      if (hotMode === "pos_skill") return posLiftColor(t[4] / 100);
      return shiftColor(t[7]); },
    value: i => { const t = DATA.cellTalent[i]; return hotMode === "metro_blue" ? t[1] / NY : hotMode === "pos_ol" ? t[5] / 100 : hotMode === "pos_skill" ? t[4] / 100 : t[7]; },
    stateValue: st => { const v = DATA.stateStats[st]; return v ? (hotMode === "st_blue_pc" ? v.blue_pc : v.fbs_pc) : null; },
    scaleLabel: () => ({ metro_blue: "4–5★ recruits a year", pos_ol: "OL/TE share of recruits ÷ the national share", pos_skill: "Skill-position share ÷ the national share",
      shift: "Change in the area's share of the nation's blue-chips (%)", st_blue_pc: "4–5★ recruits per million residents a year", st_fbs_pc: "FBS recruits per million residents a year" })[hotMode] || "",
    neutral: () => hotMode.startsWith("pos_") ? 1 : hotMode === "shift" ? 0 : null,
    stateText: st => { const s = DATA.stateStats[st];
      if (!s) return `<strong>${stName(st)}</strong> · no FBS recruits in the 2012–26 classes`;
      return `<strong>${stName(st)}</strong> (${s.pop.toFixed(1)}M) · <strong>${s.blue_pc.toFixed(2)}</strong> 4–5★/M/yr (#${stRank(st, "blue_pc")} of ${NST}) · <strong>${s.fbs_pc.toFixed(1)}</strong> FBS/M/yr (#${stRank(st, "fbs_pc")}) · ${fmt(s.blue / NY)} 4–5★, ${fmt(s.fbs / NY)} FBS/yr`; },
    statesText: sts => { const p = statePool(sts); return `<strong>${p.bpc.toFixed(2)}</strong> 4–5★ and <strong>${p.fpc.toFixed(1)}</strong> FBS per million/yr (${fmt(p.b / NY)} and ${fmt(p.f / NY)}/yr)`; },
    stateTable: sts => { const p = statePool(sts), n = statePool(Object.keys(DATA.stateStats)), one = sts.length === 1, x = v => `${v.toFixed(2)}×`;
      const rk = k => one && DATA.stateStats[sts[0]] ? ` (#${stRank(sts[0], k)} of ${NST})` : "";
      return tbl(["2012–26", one ? stName(sts[0]) : "Selected states", "Nation"], [["Residents", `${p.pop.toFixed(1)}M`, `${n.pop.toFixed(1)}M`],
        ["Blue-chips a year", fmt(p.b / NY), fmt(n.b / NY)], ["FBS recruits a year", fmt(p.f / NY), fmt(n.f / NY)],
        ["Blue-chips per million a year", p.bpc.toFixed(2) + rk("blue_pc"), n.bpc.toFixed(2)], ["FBS recruits per million a year", p.fpc.toFixed(1) + rk("fbs_pc"), n.fpc.toFixed(1)],
        ["Share that are 4–5★", `${(100 * p.b / Math.max(1, p.f)).toFixed(1)}%`, `${(100 * n.b / n.f).toFixed(1)}%`],
        ["QB vs. national share", x(p.pos.QB), "1.00×"], ["Skill positions", x(p.pos.Skill), "1.00×"], ["OL / TE", x(p.pos.OL_TE), "1.00×"], ["Front seven", x(p.pos.Front7), "1.00×"],
        ["Blue-chips 2012–16 → 2022–26", `${p.e} → ${p.l}`, `${DATA.nat.blueE} → ${DATA.nat.blueL}`],
        ["Change in share of the nation's", `${p.sh >= 0 ? "+" : ""}${Math.round(p.sh)}%`, "0%"]]); },
    cellText: i => { const t = DATA.cellTalent[i];
      const base = `<strong>${city(i)}</strong> · <strong>${fmt(t[1] / NY)}</strong> blue-chips and <strong>${fmt(t[0] / NY)}</strong> FBS recruits/yr`;
      if (hotMode.startsWith("pos_")) return base + ` · ${hotMode === "pos_ol" ? `OL/TE ${(t[5] / 100).toFixed(2)}×` : `Skill ${(t[4] / 100).toFixed(2)}×`} US avg <span style="color:#57606a">(${how(i, 10, 11, "recruits")})</span>`;
      if (hotMode === "shift") return base + ` · 10-yr share shift: <strong>${t[7] >= 0 ? "+" : ""}${t[7]}%</strong> <span style="color:#57606a">(${t[8]} → ${t[9]}; ${how(i, 12, 13, "blue-chips")})</span>`;
      return base; },
    poolText: cells => { const p = talentPool(cells); return `<strong>${fmt(p.b / NY)}</strong> blue-chips and <strong>${fmt(p.f / NY)}</strong> FBS recruits/yr`; },
    tableHtml: cells => { const p = talentPool(cells), x = v => `${v.toFixed(2)}×`;
      return tbl(["2012–26", "Here", "Nation"], [["Blue-chips a year", fmt(p.b / NY), fmt(NATB / NY)], ["FBS recruits a year", fmt(p.f / NY), fmt(NATF / NY)],
        ["Share that are 4–5★", `${p.rate.toFixed(1)}%`, `${(100 * NATB / NATF).toFixed(1)}%`], ["QB vs. national share", x(p.qb), "1.00×"], ["Skill positions", x(p.sk), "1.00×"],
        ["OL / TE", x(p.ol), "1.00×"], ["Front seven", x(p.f7), "1.00×"], ["Blue-chips 2012–16 → 2022–26", `${p.e} → ${p.l}`, `${DATA.nat.blueE} → ${DATA.nat.blueL}`],
        ["Change in share of the nation's", `${p.sh >= 0 ? "+" : ""}${Math.round(p.sh)}%`, "0%"]]); } });
  function hotLegend() {
    const leg = document.getElementById("leg-hotbeds");
    leg.innerHTML = hotMode === "st_blue_pc" ? `<span><strong>4–5★ recruits per million residents/yr</strong> (by state)</span>`
      : hotMode === "st_fbs_pc" ? `<span><strong>FBS recruits per million residents/yr</strong> (by state)</span>`
      : hotMode === "metro_blue" ? `<span><strong>Blue-chips/yr (2012–26):</strong> pale = few → <strong style="color:#d73027">dark red = 16+</strong></span>`
      : hotMode.startsWith("pos_") ? `<span><strong>Position share vs. US average:</strong> <span style="color:#313695">blue &lt;0.85×</span> · cream ~1.0× · <strong style="color:#b2182b">red 1.35×+</strong></span>`
      : `<span><strong>Change in US blue-chip share (2022–26 vs. 2012–16):</strong> <strong style="color:#762a83">purple = fell</strong> · <strong style="color:#1b7837">green = rose</strong></span>`;
  }
  document.querySelectorAll("#p3-map1-card button[data-m]").forEach(b => b.addEventListener("click", () => {
    hotMode = b.dataset.m; document.querySelectorAll("#p3-map1-card button[data-m]").forEach(x => x.setAttribute("aria-pressed", String(x === b))); hotLegend(); M1.draw();
  }));
  hotLegend(); M1.start(defaultCell);

  // ---- MAP 2: local talent radius for any signing rate x target rank (geo/mono_grid.py; 2 base64url chars per radius)
  const MG = DATA.monoGrid, MGP = MG.ps.length, MGK = MG.ks.length;
  const MGV = (() => { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_", v = new Int16Array(MG.cells.length / 2);
    for (let i = 0; i < v.length; i++) v[i] = A.indexOf(MG.cells[2 * i]) * 64 + A.indexOf(MG.cells[2 * i + 1]); return v; })();
  const monoR = (c, pi, ki) => MGV[(c * MGP + pi) * MGK + ki];     // miles; 4095 = never
  let monoP = MG.ps.indexOf(0.5), monoK = MG.ks.indexOf(10);
  const MONO_BREAKS = [25, 50, 100, 200, 400, 800, 1600];       // fixed for every setting, so the map visibly changes
  const MONO_COLS = ["#005a32", "#238b45", "#74c476", "#c7e9c0", "#fed976", "#fd8d3c", "#e31a1c", "#800026"];
  const monoColor = mi => MONO_COLS[MONO_BREAKS.filter(b => mi >= b).length];
  const pLab = pi => `${Math.round(100 * MG.ps[pi])}%`, kLab = ki => `Top ${MG.ks[ki]}`;
  const miTxt = v => v >= 4095 ? "never" : `${v.toLocaleString()} mi`;
  function monoLegend() {
    const sw = c => `<span style="display:inline-block;width:11px;height:11px;background:${c};vertical-align:-1px;border-radius:2px"></span>`;
    const labs = ["&lt;25", "25–50", "50–100", "100–200", "200–400", "400–800", "800–1,600", "1,600+"];
    document.getElementById("leg-mono").innerHTML = `<span><strong>Radius (miles):</strong></span>` + MONO_COLS.map((c, k) => `<span>${sw(c)} ${labs[k]}</span>`).join("");
    document.getElementById("mono-title").textContent = `${pLab(monoP)} signing rate, ${kLab(monoK)}`;
    document.getElementById("mono-p-val").textContent = pLab(monoP); document.getElementById("mono-k-val").textContent = kLab(monoK);
    const ip = document.getElementById("mono-p"), ik = document.getElementById("mono-k");
    ip.value = monoP; ik.value = monoK; ip.setAttribute("aria-valuetext", pLab(monoP)); ik.setAttribute("aria-valuetext", kLab(monoK));
  }
  const M2 = cellMap({ card: "p3-map2-card", canvas: "cv-mono", readout: "ro-mono", table: "t3-mono",
    color: i => monoColor(monoR(i, monoP, monoK)),
    value: i => { const r = monoR(i, monoP, monoK); return r >= 4095 ? null : r; },
    scaleLabel: () => `Miles needed for a ${kLab(monoK)} class at a ${pLab(monoP)} signing rate`,
    cellText: i => `<strong>${city(i)}</strong> · ${kLab(monoK)} class at ${pLab(monoP)} local signing rate: <strong>${miTxt(monoR(i, monoP, monoK))}</strong>`,
    poolText: () => "",
    tableHtml: cells => { const c = cells[0], pis = [monoP + 1, monoP, monoP - 1].filter(x => x >= 0 && x < MGP), kis = [monoK - 1, monoK, monoK + 1].filter(x => x >= 0 && x < MGK);
      return `<thead><tr><th>Signing rate</th>${kis.map(k => `<th class="num">${kLab(k)}</th>`).join("")}</tr></thead><tbody>` + pis.map(pi => `<tr><th>${pLab(pi)}</th>${kis.map(k => `<td class="num"${pi === monoP && k === monoK ? ' style="font-weight:700;background:#fff8c5"' : ""}>${miTxt(monoR(c, pi, k))}</td>`).join("")}</tr>`).join("") + "</tbody>"; } });
  const monoSet = (pi, ki) => { monoP = pi; monoK = ki; monoLegend(); M2.draw(); };
  document.getElementById("mono-p").addEventListener("input", e => monoSet(+e.target.value, monoK));
  document.getElementById("mono-k").addEventListener("input", e => monoSet(monoP, +e.target.value));
  monoLegend(); M2.start(defaultCell);

  // ---- MAP 3: where a school should get its blue-chips (geo/where.py; computed here from its inputs, tested against it)
// Awesomplete - Lea Verou - MIT license
!function(){function t(t){var e=Array.isArray(t)?{label:t[0],value:t[1]}:"object"==typeof t&&"label"in t&&"value"in t?t:{label:t,value:t};this.label=e.label||e.value,this.value=e.value}function e(t,e,i){for(var n in e){var s=e[n],r=t.input.getAttribute("data-"+n.toLowerCase());"number"==typeof s?t[n]=parseInt(r):!1===s?t[n]=null!==r:s instanceof Function?t[n]=null:t[n]=r,t[n]||0===t[n]||(t[n]=n in i?i[n]:s)}}function i(t,e){return"string"==typeof t?(e||document).querySelector(t):t||null}function n(t,e){return o.call((e||document).querySelectorAll(t))}function s(){n("input.awesomplete").forEach(function(t){new r(t)})}var r=function(t,n){var s=this;r.count=(r.count||0)+1,this.count=r.count,this.isOpened=!1,this.input=i(t),this.input.setAttribute("autocomplete","off"),this.input.setAttribute("aria-expanded","false"),this.input.setAttribute("aria-owns","awesomplete_list_"+this.count),this.input.setAttribute("role","combobox"),this.options=n=n||{},e(this,{minChars:2,maxItems:10,autoFirst:!1,data:r.DATA,filter:r.FILTER_CONTAINS,sort:!1!==n.sort&&r.SORT_BYLENGTH,container:r.CONTAINER,item:r.ITEM,replace:r.REPLACE,tabSelect:!1,listLabel:"Results List"},n),this.index=-1,this.container=this.container(t),this.ul=i.create("ul",{hidden:"hidden",role:"listbox",id:"awesomplete_list_"+this.count,inside:this.container,"aria-label":this.listLabel}),this.status=i.create("span",{className:"visually-hidden",role:"status","aria-live":"assertive","aria-atomic":!0,inside:this.container,textContent:0!=this.minChars?"Type "+this.minChars+" or more characters for results.":"Begin typing for results."}),this._events={input:{input:this.evaluate.bind(this),blur:this.close.bind(this,{reason:"blur"}),keydown:function(t){var e=t.keyCode;s.opened&&(13===e&&s.selected?(t.preventDefault(),s.select(void 0,void 0,t)):9===e&&s.selected&&s.tabSelect?s.select(void 0,void 0,t):27===e?s.close({reason:"esc"}):38!==e&&40!==e||(t.preventDefault(),s[38===e?"previous":"next"]()))}},form:{submit:this.close.bind(this,{reason:"submit"})},ul:{mousedown:function(t){t.preventDefault()},click:function(t){var e=t.target;if(e!==this){for(;e&&!/li/i.test(e.nodeName);)e=e.parentNode;e&&0===t.button&&(t.preventDefault(),s.select(e,t.target,t))}}}},i.bind(this.input,this._events.input),i.bind(this.input.form,this._events.form),i.bind(this.ul,this._events.ul),this.input.hasAttribute("list")?(this.list="#"+this.input.getAttribute("list"),this.input.removeAttribute("list")):this.list=this.input.getAttribute("data-list")||n.list||[],r.all.push(this)};r.prototype={set list(t){if(Array.isArray(t))this._list=t;else if("string"==typeof t&&t.indexOf(",")>-1)this._list=t.split(/\s*,\s*/);else if((t=i(t))&&t.children){var e=[];o.apply(t.children).forEach(function(t){if(!t.disabled){var i=t.textContent.trim(),n=t.value||i,s=t.label||i;""!==n&&e.push({label:s,value:n})}}),this._list=e}document.activeElement===this.input&&this.evaluate()},get selected(){return this.index>-1},get opened(){return this.isOpened},close:function(t){this.opened&&(this.input.setAttribute("aria-expanded","false"),this.ul.setAttribute("hidden",""),this.isOpened=!1,this.index=-1,this.status.setAttribute("hidden",""),i.fire(this.input,"awesomplete-close",t||{}))},open:function(){this.input.setAttribute("aria-expanded","true"),this.ul.removeAttribute("hidden"),this.isOpened=!0,this.status.removeAttribute("hidden"),this.autoFirst&&-1===this.index&&this.goto(0),i.fire(this.input,"awesomplete-open")},destroy:function(){if(i.unbind(this.input,this._events.input),i.unbind(this.input.form,this._events.form),!this.options.container){var t=this.container.parentNode;t.insertBefore(this.input,this.container),t.removeChild(this.container)}this.input.removeAttribute("autocomplete"),this.input.removeAttribute("aria-autocomplete");var e=r.all.indexOf(this);-1!==e&&r.all.splice(e,1)},next:function(){var t=this.ul.children.length;this.goto(this.index<t-1?this.index+1:t?0:-1)},previous:function(){var t=this.ul.children.length,e=this.index-1;this.goto(this.selected&&-1!==e?e:t-1)},goto:function(t){var e=this.ul.children;this.selected&&e[this.index].setAttribute("aria-selected","false"),this.index=t,t>-1&&e.length>0&&(e[t].setAttribute("aria-selected","true"),this.status.textContent=e[t].textContent+", list item "+(t+1)+" of "+e.length,this.input.setAttribute("aria-activedescendant",this.ul.id+"_item_"+this.index),this.ul.scrollTop=e[t].offsetTop-this.ul.clientHeight+e[t].clientHeight,i.fire(this.input,"awesomplete-highlight",{text:this.suggestions[this.index]}))},select:function(t,e,n){if(t?this.index=i.siblingIndex(t):t=this.ul.children[this.index],t){var s=this.suggestions[this.index];i.fire(this.input,"awesomplete-select",{text:s,origin:e||t,originalEvent:n})&&(this.replace(s),this.close({reason:"select"}),i.fire(this.input,"awesomplete-selectcomplete",{text:s,originalEvent:n}))}},evaluate:function(){var e=this,i=this.input.value;i.length>=this.minChars&&this._list&&this._list.length>0?(this.index=-1,this.ul.innerHTML="",this.suggestions=this._list.map(function(n){return new t(e.data(n,i))}).filter(function(t){return e.filter(t,i)}),!1!==this.sort&&(this.suggestions=this.suggestions.sort(this.sort)),this.suggestions=this.suggestions.slice(0,this.maxItems),this.suggestions.forEach(function(t,n){e.ul.appendChild(e.item(t,i,n))}),0===this.ul.children.length?(this.status.textContent="No results found",this.close({reason:"nomatches"})):(this.open(),this.status.textContent=this.ul.children.length+" results found")):(this.close({reason:"nomatches"}),this.status.textContent="No results found")}},r.all=[],r.FILTER_CONTAINS=function(t,e){return RegExp(i.regExpEscape(e.trim()),"i").test(t)},r.FILTER_STARTSWITH=function(t,e){return RegExp("^"+i.regExpEscape(e.trim()),"i").test(t)},r.SORT_BYLENGTH=function(t,e){return t.length!==e.length?t.length-e.length:t<e?-1:1},r.CONTAINER=function(t){return i.create("div",{className:"awesomplete",around:t})},r.ITEM=function(t,e,n){return i.create("li",{innerHTML:""===e.trim()?t:t.replace(RegExp(i.regExpEscape(e.trim()),"gi"),"<mark>$&</mark>"),role:"option","aria-selected":"false",id:"awesomplete_list_"+this.count+"_item_"+n})},r.REPLACE=function(t){this.input.value=t.value},r.DATA=function(t){return t},Object.defineProperty(t.prototype=Object.create(String.prototype),"length",{get:function(){return this.label.length}}),t.prototype.toString=t.prototype.valueOf=function(){return""+this.label};var o=Array.prototype.slice;i.create=function(t,e){var n=document.createElement(t);for(var s in e){var r=e[s];if("inside"===s)i(r).appendChild(n);else if("around"===s){var o=i(r);o.parentNode.insertBefore(n,o),n.appendChild(o),null!=o.getAttribute("autofocus")&&o.focus()}else s in n?n[s]=r:n.setAttribute(s,r)}return n},i.bind=function(t,e){if(t)for(var i in e){var n=e[i];i.split(/\s+/).forEach(function(e){t.addEventListener(e,n)})}},i.unbind=function(t,e){if(t)for(var i in e){var n=e[i];i.split(/\s+/).forEach(function(e){t.removeEventListener(e,n)})}},i.fire=function(t,e,i){var n=document.createEvent("HTMLEvents");n.initEvent(e,!0,!0);for(var s in i)n[s]=i[s];return t.dispatchEvent(n)},i.regExpEscape=function(t){return t.replace(/[-\\^$*+?.()|[\]{}]/g,"\\$&")},i.siblingIndex=function(t){for(var e=0;t=t.previousElementSibling;e++);return e},"undefined"!=typeof self&&(self.Awesomplete=r),"undefined"!=typeof Document&&("loading"!==document.readyState?s():document.addEventListener("DOMContentLoaded",s)),r.$=i,r.$$=n,"object"==typeof module&&module.exports&&(module.exports=r)}();
  const ALIASES = { "bama": "Alabama", "roll tide": "Alabama", "uga": "Georgia", "dawgs": "Georgia", "osu": ["Ohio State", "Oklahoma State"], "tosu": "Ohio State",
    "miami": "Miami (FL)", "the u": "Miami (FL)", "ole miss": "Ole Miss", "lsu": "LSU", "tamu": "Texas A&M", "a&m": "Texas A&M", "aggies": "Texas A&M",
    "ut": ["Texas", "Tennessee"], "psu": "Penn State", "nd": "Notre Dame", "unc": "North Carolina", "fsu": "Florida State", "uf": "Florida", "gt": "Georgia Tech",
    "vt": "Virginia Tech", "mizzou": "Missouri", "ou": "Oklahoma", "okst": "Oklahoma State", "cal": "California", "bc": "Boston College", "cuse": "Syracuse",
    "uw": "Washington", "wazzu": "Washington State", "msu": ["Michigan State", "Mississippi State"], "ucf": "UCF", "usc": "USC", "ucla": "UCLA", "byu": "BYU",
    "tcu": "TCU", "smu": "SMU", "asu": "Arizona State", "isu": "Iowa State", "ksu": "Kansas State", "wvu": "West Virginia", "uk": "Kentucky", "ecu": "East Carolina" };
  function schoolMatches(name, input) {
    const q = input.trim().toLowerCase(); if (!q) return false;
    if (name.toLowerCase().includes(q)) return true;
    return Object.entries(ALIASES).some(([a, t]) => a.startsWith(q) && (Array.isArray(t) ? t.includes(name) : t === name));
  }
  function attachPicker(select, onPick) {
    if (!window.Awesomplete) return;
    const input = document.createElement("input");
    input.type = "text"; input.className = "school-ac"; input.value = select.value; input.setAttribute("aria-label", "Search programs");
    input.autocomplete = "off"; input.spellcheck = false;
    select.insertAdjacentElement("afterend", input);
    select.style.display = "none";
    const lbl = select.closest("label"); if (lbl) lbl.setAttribute("for", "");
    const ac = new Awesomplete(input, { list: WH.schools, minChars: 1, maxItems: 10, autoFirst: true,
      filter: (text, inp) => schoolMatches(String(text), inp), sort: false });
    const pick = name => { if (!WH.schools.includes(name)) return false; select.value = name; input.value = name; onPick(); return true; };
    input.addEventListener("awesomplete-selectcomplete", e => pick(e.text.value));
    input.addEventListener("focus", () => input.select());
    input.addEventListener("keydown", e => { if (e.key === "Enter" && !ac.opened) { const hit = WH.schools.find(n => schoolMatches(n, input.value)); if (hit) pick(hit); } });
    input.addEventListener("blur", () => setTimeout(() => { if (!ac.opened) input.value = select.value; }, 150));
    select.addEventListener("change", () => { input.value = select.value; });
    return input;
  }

  const WH = DATA.where, WY = WH.years.length, WNC = DATA.hexes.length;
  const WSI = Object.fromEntries(WH.schools.map((n, k) => [n, k]));
  function havMi(a, b) {                    // great-circle miles, as geo/common.py dist_mi
    const r = Math.PI / 180, h = Math.sin((b[0] - a[0]) * r / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin((b[1] - a[1]) * r / 2) ** 2;
    return 2 * 3958.8 * Math.asin(Math.sqrt(Math.min(1, h)));
  }
  const fDist = d => WH.f.form === "power" ? Math.pow(WH.f.d0 / (d + WH.f.d0), WH.f.beta) : Math.exp(-d / WH.f.lam);
  const WD = WH.campLL.map(ll => WH.rep.map(r => havMi(ll, r)));        // schools x cells, miles campus -> cell centre
  const WF = WD.map(row => row.map(fDist));
  const WDEN = WH.rep.map((_, c) => WH.P.reduce((t, p, k) => t + (WH.in69[k] ? p * WF[k][c] : 0), WH.O));   // rivals: the 69 + everyone else
  const NBY = WH.nb.map(n => n / WY);
  const expA = (s, c) => NBY[c] * WF[s][c];                              // distance only
  const expB = (s, c) => NBY[c] * WH.P[s] * WF[s][c] / (WDEN[c] + (WH.in69[s] ? 0 : WH.P[s] * WF[s][c]));   // with rivals (a school outside the 69 as a 70th rival)
  const ACTY = WH.act.map(list => { const a = new Float64Array(WNC); for (const [c, n] of list) a[c] = n / WY; return a; });
  const totA = s => NBY.reduce((t, _, c) => t + expA(s, c), 0), totB = s => NBY.reduce((t, _, c) => t + expB(s, c), 0), totAct = s => ACTY[s].reduce((t, v) => t + v, 0);
  window.__where = { expA, expB, totA, totB, totAct, WSI };             // for tests
  let wS = WSI["Georgia"];
  // The selected program's prestige: its 2016-21 standing unless the reader picks another (slider / quick choices). The
  // rivals keep theirs (and the outside pull O), so its share of cell c = p f / (everyone else's pull + p f).
  const P69 = WH.P.filter((_, k) => WH.in69[k]).sort((a, b) => b - a);
  const P_LEVELS = { median: 1, top25: P69[24], top10: P69[9] };        // 1x = the median of the 69
  let wP = null;                                                          // null: the program's own
  const curP = () => wP ?? WH.P[wS];
  const rivals = (s, c) => WDEN[c] - (WH.in69[s] ? WH.P[s] * WF[s][c] : 0);
  const expP = (s, c, p) => NBY[c] * p * WF[s][c] / (rivals(s, c) + p * WF[s][c]);
  const totP = (s, p) => NBY.reduce((t, _, c) => t + expP(s, c, p), 0);
  const wExp = (s, c) => s === wS ? expP(s, c, curP()) : expB(s, c);      // the map shows the with-rivals version
  function impliedP(s) {                                                  // the prestige at which s's location yields what it signed
    const want = totAct(s); let lo = Math.log(0.01), hi = Math.log(100);
    if (totP(s, Math.exp(hi)) < want) return Infinity;
    if (totP(s, Math.exp(lo)) > want) return 0;
    for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (totP(s, Math.exp(m)) < want) lo = m; else hi = m; }
    return Math.exp((lo + hi) / 2);
  }
  const xP = p => `${p >= 10 ? p.toFixed(0) : p.toFixed(2)}×`;
  window.__where.expP = expP; window.__where.impliedP = impliedP; window.__where.P_LEVELS = P_LEVELS;
  const f2 = x => x >= 10 ? x.toFixed(1) : x >= 1 ? x.toFixed(1) : x.toFixed(2);
  const wName = s => WH.schools[s] === "Miami (FL)" ? "Miami" : WH.schools[s];
  let wMax = 1;
  const wColor = i => { const v = wExp(wS, i); return v <= 0 ? "#f6f5f0" : seqColor(Math.pow(Math.min(1, v / wMax), 0.55)); };
  // rings (Part 2's Map 2: great circles in the maps' Albers projection)
  const ALB = (() => { const r = Math.PI / 180, p1 = 29.5 * r, p2 = 45.5 * r, la0 = 37.5 * r, n = (Math.sin(p1) + Math.sin(p2)) / 2, C = Math.cos(p1) ** 2 + 2 * n * Math.sin(p1); return { n, C, rho0: Math.sqrt(C - 2 * n * Math.sin(la0)) / n }; })();
  function llToPx(lat, lon) {
    const r = Math.PI / 180, rho = Math.sqrt(ALB.C - 2 * ALB.n * Math.sin(lat * r)) / ALB.n, th = ALB.n * (lon + 96) * r;
    const x = 3958.8 * rho * Math.sin(th), y = 3958.8 * (ALB.rho0 - rho * Math.cos(th));
    return [WH.proj.a * x + WH.proj.b, -WH.proj.a * y + WH.proj.c];
  }
  function destLL(lat, lon, brgDeg, mi) {
    const r = Math.PI / 180, d = mi / 3958.8, b = brgDeg * r, p = lat * r;
    const p2 = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(b));
    const l2 = lon * r + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(p2));
    return [p2 / r, l2 / r];
  }
  function drawRingsStar(ctx, view) {
    const ll = WH.campLL[wS], W = ctx.canvas.width, H = ctx.canvas.height, placed = [];
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.beginPath(); ctx.rect(0, 0, W, H); ctx.clip();
    const cs = view.screen(WH.campPx[wS][0], WH.campPx[wS][1]); placed.push(cs);
    if (ll[0] > 23) for (const mi of [100, 200, 400, 800]) {               // no rings around an inset campus (Hawai'i)
      const pts = []; for (let b = 0; b <= 360; b += 3) pts.push(view.screen(...llToPx(...destLL(ll[0], ll[1], b, mi))));
      ctx.beginPath(); pts.forEach(([x, y], k) => k ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
      ctx.setLineDash([]); ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.lineWidth = 3; ctx.stroke();
      ctx.setLineDash([6, 4]); ctx.strokeStyle = "rgba(20,24,30,0.78)"; ctx.lineWidth = 1.2; ctx.stroke();
      for (const b of [45, 30, 60, 0, 90, 315, 135, 270, 225, 180]) {
        const [x, y] = view.screen(...llToPx(...destLL(ll[0], ll[1], b, mi)));
        if (x < 28 || x > W - 28 || y < 12 || y > H - 12 || (x > W - 80 && y < 125) || placed.some(([px, py]) => Math.abs(px - x) < 44 && Math.abs(py - y) < 14)) continue;
        placed.push([x, y]); ctx.setLineDash([]); ctx.font = '600 11px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif';
        ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.lineWidth = 3; ctx.strokeStyle = "rgba(255,255,255,0.92)"; ctx.strokeText(`${mi} mi`, x, y); ctx.fillStyle = "#1b1f23"; ctx.fillText(`${mi} mi`, x, y);
        break;
      }
    }
    ctx.setLineDash([]); ctx.font = "18px sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.lineWidth = 3; ctx.strokeStyle = "#fff"; ctx.fillStyle = "#111"; ctx.strokeText("★", cs[0], cs[1]); ctx.fillText("★", cs[0], cs[1]);
    ctx.restore();
  }
  function wPool(cells) {
    return { n: cells.reduce((t, c) => t + NBY[c], 0), a: cells.reduce((t, c) => t + expA(wS, c), 0), b: cells.reduce((t, c) => t + wExp(wS, c), 0), act: cells.reduce((t, c) => t + ACTY[wS][c], 0) };
  }
  const M3 = cellMap({ card: "p3-map3-card", canvas: "cv-where", readout: "ro-where", table: "t3-where", multi: true,
    color: wColor,
    value: i => wExp(wS, i),
    scaleLabel: () => `Expected 4–5★ recruits a year for ${wName(wS)} at ${xP(curP())}`,
    extra: ctx => { if (typeof M3 !== "undefined") drawRingsStar(ctx, M3.view); },
    cellText: i => `<strong>${city(i)}</strong> (${Math.round(WD[wS][i]).toLocaleString()} mi) · <strong>${fmt(NBY[i])}</strong> blue-chips/yr · ${wName(wS)}: <strong>${f2(wExp(wS, i))}</strong> expected, <strong>${f2(ACTY[wS][i])}</strong> actual (${f2(expA(wS, i))} distance-only)`,
    poolText: cells => { const p = wPool(cells); return `<strong>${fmt(p.n)}</strong> blue-chips/yr · ${wName(wS)}: <strong>${f2(p.b)}</strong> expected, <strong>${f2(p.act)}</strong> actual (${f2(p.a)} distance-only)`; },
    tableHtml: cells => {
      if (cells.length === 1) {
        const c = cells[0], den = rivals(wS, c) + curP() * WF[wS][c];
        const pull = k => (k === wS ? curP() : WH.P[k]) * WF[k][c];
        const top = WH.schools.map((_, k) => k).filter(k => WH.in69[k] || k === wS).sort((x, y) => pull(y) - pull(x)).slice(0, 5);
        if (!top.includes(wS)) top.push(wS);
        return tbl(["Top schools here (expected)", "Share", "Expected / yr", "Actual / yr"], top.map(k => [(k === wS ? "▸ " : "") + wName(k), `${(100 * pull(k) / den).toFixed(1)}%`, f2(NBY[c] * pull(k) / den), f2(ACTY[k][c])]));
      }
      const p = wPool(cells);
      return tbl(["2022–26, a year", cells.length === 1 ? city(cells[0]) : `${cells.length} cells`], [["4–5★ blue-chips living here", fmt(p.n)],
        ...(cells.length === 1 ? [["Miles from campus", Math.round(WD[wS][cells[0]]).toLocaleString()]] : []),
        [`Expected for ${wName(wS)}, distance only`, f2(p.a)], [`Expected for ${wName(wS)}, with rivals`, f2(p.b)], [`Actual ${wName(wS)} signings`, f2(p.act)]]); } });
  function wLegend() {
    const sw = c => `<span style="display:inline-block;width:11px;height:11px;background:${c};vertical-align:-1px;border-radius:2px"></span>`;
    const steps = [0.03, 0.12, 0.3, 0.6, 1].map(t => [t * wMax, seqColor(Math.pow(t, 0.55))]);
    document.getElementById("leg-where").innerHTML = `<span><strong>Expected 4–5★/yr for ${wName(wS)}:</strong></span>`
      + steps.map(([v, c]) => `<span>${sw(c)} ${f2(v)}</span>`).join("") + `<span>· ★ campus · rings: 100–800 mi</span>`;
  }
  function wHead() {
    const e = totP(wS, curP()), diffW = totAct(wS) - e, imp = impliedP(wS);
    const at = wP === null ? `its 2016–21 prestige, ${xP(WH.P[wS])}` : `prestige ${xP(wP)} (its own: ${xP(WH.P[wS])})`;
    const like = imp === Infinity ? "more than any prestige level explains" : imp === 0 ? "less than any prestige level explains" : `like a <strong>${xP(imp)}</strong> program`;
    document.getElementById("where-head").innerHTML = `<strong>${WH.schools[wS]}</strong> at ${at} · Expected: <strong>${e.toFixed(1)}</strong>/yr · Actual (2022–26): <strong>${totAct(wS).toFixed(1)}</strong>/yr (<strong>${diffW >= 0 ? "+" : ""}${diffW.toFixed(1)}</strong>, ${(totAct(wS) / e).toFixed(2)}×) · Signed ${like} · Reachable pool: ${totA(wS).toFixed(1)}/yr`;
    document.getElementById("where-method").innerHTML = `Splits each cell's 2022–26 blue-chips among the 69 programs by 2016–21 blue-chip share and distance${WH.in69[wS] ? "" : ` (${WH.schools[wS]} added as a 70th program)`}; reachable pool discounts by distance alone. Prestige: 1× = the median of the 69 programs' 2016–21 share of blue-chips; changing it moves only ${wName(wS)}, the rivals keep theirs; "signed like" = the prestige at which this location yields its 2022–26 signings.`;
  }
  // cumulative chart: expected with rivals, the reachable pool (distance only) and actual within r miles, log x from 25 to
  // 3,200 mi; areas closer than 25 mi count at the left edge, farther than 3,200 mi at the right edge
  const DMIN = 25, DMAX = 3200, CXW = 640, CYW = 236, CL3 = 44, CR3 = 14, CT3 = 10, CB3 = 36, X0 = Math.log(DMIN), X1 = Math.log(DMAX);
  const cx3 = d => CL3 + (Math.log(Math.min(DMAX, Math.max(DMIN, d))) - X0) / (X1 - X0) * (CXW - CL3 - CR3);
  let wCurves = null;
  function wCurve() {
    const order = [...Array(WNC).keys()].sort((x, y) => WD[wS][x] - WD[wS][y]);
    const refs = wRefs(), acc = refs.map(() => 0);
    let e = 0, a = 0, r = 0; const pts = [[DMIN, 0, 0, 0, ...acc]];
    for (const c of order) {
      e += wExp(wS, c); r += expA(wS, c); a += ACTY[wS][c];
      refs.forEach(([p], k) => { acc[k] += expP(wS, c, p); });
      pts.push([WD[wS][c], e, a, r, ...acc]);
    }
    return pts;
  }
  // reference lines: this campus at the median, top-25 and top-10 levels (and at its own level when another is picked)
  function wRefs() {
    const out = [[P_LEVELS.median, "#9a6fb0", `Median program (1×)`], [P_LEVELS.top25, "#d08b2c", `Top-25 level (${xP(P_LEVELS.top25)})`],
      [P_LEVELS.top10, "#2f8f6b", `Top-10 level (${xP(P_LEVELS.top10)})`]];
    if (wP !== null) out.push([WH.P[wS], "#6e7781", `Its own 2016–21 level (${xP(WH.P[wS])})`]);
    return out.filter(([p]) => Math.abs(p - curP()) > 1e-6);
  }
  const atR = (pts, d, k) => { let v = 0; for (const p of pts) { if (p[0] <= d) v = p[k]; else break; } return v; };
  function wChart() {
    const pts = wCurves = wCurve(), svg = document.getElementById("where-cdf");
    const lines = [[1, "#d7301f", `Expected at ${xP(curP())}`], [2, "#1f6feb", "Actual (2022–26)"], [3, "#8c959f", "Reachable pool (distance only)"],
      ...wRefs().map(([, col, lab], k) => [4 + k, col, lab, true])];
    const ymax = Math.max(1, ...lines.map(([k]) => pts[pts.length - 1][k])) * 1.06;
    const cy3 = v => CT3 + (CYW - CT3 - CB3) * (1 - v / ymax);
    const step = k => { let dPath = `M${cx3(DMIN)},${cy3(0)}`; let prev = 0; for (const p of pts) { const x = cx3(p[0]); dPath += `L${x},${cy3(prev)}L${x},${cy3(p[k])}`; prev = p[k]; } return dPath + `L${cx3(DMAX)},${cy3(prev)}`; };
    const yt = []; const stepY = ymax > 60 ? 20 : ymax > 30 ? 10 : ymax > 12 ? 5 : ymax > 5 ? 2 : 1; for (let v = 0; v <= ymax; v += stepY) yt.push(v);
    svg.innerHTML = `<rect x="${CL3}" y="${CT3}" width="${CXW - CL3 - CR3}" height="${CYW - CT3 - CB3}" fill="#fff" stroke="#d0d7de"/>`
      + [25, 50, 100, 200, 400, 800, 1600, 3200].map(d => `<line x1="${cx3(d)}" x2="${cx3(d)}" y1="${CT3}" y2="${CYW - CB3}" stroke="#eef0f2"/><text x="${cx3(d)}" y="${CYW - CB3 + 14}" font-size="10" text-anchor="middle" fill="#57606a">${d.toLocaleString()}</text>`).join("")
      + yt.map(v => `<line x1="${CL3}" x2="${CXW - CR3}" y1="${cy3(v)}" y2="${cy3(v)}" stroke="#eef0f2"/><text x="${CL3 - 5}" y="${cy3(v) + 3}" font-size="10" text-anchor="end" fill="#57606a">${v}</text>`).join("")
      + `<text x="${(CXW + CL3) / 2}" y="${CYW - 4}" font-size="10.5" text-anchor="middle" fill="#57606a">miles from campus (log scale)</text>`
      + `<text x="12" y="${(CYW - CB3 + CT3) / 2}" font-size="10.5" text-anchor="middle" fill="#57606a" transform="rotate(-90 12 ${(CYW - CB3 + CT3) / 2})">blue-chips / yr</text>`
      + lines.map(([k, col, , ref]) => `<path d="${step(k)}" fill="none" stroke="${col}" stroke-width="${ref ? 1.4 : 2}"${k === 3 ? ' stroke-dasharray="5 3"' : ref ? ' stroke-dasharray="2 3"' : ""}/>`).join("")
      + `<line id="where-cdf-x" x1="0" x2="0" y1="${CT3}" y2="${CYW - CB3}" stroke="#57606a" stroke-dasharray="3 3" visibility="hidden"/>`
      + `<rect x="${CL3}" y="${CT3}" width="${CXW - CL3 - CR3}" height="${CYW - CT3 - CB3}" fill="transparent" id="where-cdf-hit"/>`;
    document.getElementById("where-cdf-key").innerHTML = lines.map(([, col, lab, ref]) => `<span><span style="display:inline-block;width:14px;height:${ref ? 2 : 3}px;background:${col};vertical-align:3px${ref ? ";opacity:.85" : ""}"></span> ${lab}</span>`).join("");
    const ro = document.getElementById("where-cdf-ro");
    const show = d => { const L = wCurves, dd = Math.min(DMAX, Math.max(DMIN, d)), all = dd >= DMAX * 0.995; ro.innerHTML = `${all ? `Nationwide total for <strong>${wName(wS)}</strong>` : `Within <strong>${Math.round(dd).toLocaleString()} mi</strong> of ${wName(wS)}`}: <strong>${f2(atR(L, all ? Infinity : dd, 1))}</strong> expected · <strong>${f2(atR(L, all ? Infinity : dd, 2))}</strong> actual · ${f2(atR(L, all ? Infinity : dd, 3))} reachable pool`; };
    const hit = document.getElementById("where-cdf-hit"), xl = document.getElementById("where-cdf-x");
    hit.addEventListener("pointermove", e => { const b = svg.getBoundingClientRect(), x = (e.clientX - b.left) * CXW / b.width;
      const d = Math.exp(X0 + (x - CL3) / (CXW - CL3 - CR3) * (X1 - X0)); xl.setAttribute("x1", x); xl.setAttribute("x2", x); xl.setAttribute("visibility", "visible"); show(d); });
    show(400);
  }
  function wPerf() {
    const rows = WH.schools.map((n, k) => k).filter(k => WH.in69[k]).map(k => [k, totAct(k), totB(k), totA(k)]).sort((x, y) => (y[1] - y[2]) - (x[1] - x[2]));
    document.getElementById("t3-perf").innerHTML = `<thead><tr><th>Program</th><th class="num">Actual / yr</th><th class="num">Expected / yr</th><th class="num">Diff / yr</th><th class="num">Actual ÷ exp.</th><th class="num">Reachable pool</th></tr></thead><tbody>`
      + rows.map(([k, a, e, pool]) => { const df = a - e; return `<tr${k === wS ? ' class="sel"' : ""}><th><button type="button" class="linkish" data-ws="${WH.schools[k]}">${WH.schools[k]}</button></th><td class="num">${a.toFixed(1)}</td><td class="num">${e.toFixed(1)}</td><td class="num ${df >= 0 ? "pos" : "neg"}">${df >= 0 ? "+" : ""}${df.toFixed(1)}</td><td class="num">${(a / e).toFixed(2)}×</td><td class="num">${pool.toFixed(1)}</td></tr>`; }).join("") + "</tbody>";
  }
  function syncQuickWhere() {
    document.querySelectorAll("#quick-where button").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.q === WH.schools[wS])));
  }
  function wAll() {
    wMax = Math.max(1e-9, ...[...Array(WNC).keys()].map(c => wExp(wS, c)));
    wLegend(); wHead(); M3.draw(); wChart(); syncQuickWhere();
    document.querySelectorAll("#t3-perf tr.sel").forEach(r => r.classList.remove("sel"));
    const btn = document.querySelector(`#t3-perf button[data-ws="${CSS.escape(WH.schools[wS])}"]`); if (btn) btn.closest("tr").classList.add("sel");
  }
  const selW = document.getElementById("sel-where");
  selW.innerHTML = WH.schools.map(n => `<option${n === "Georgia" ? " selected" : ""}>${n}</option>`).join("");
  const rangeP = document.getElementById("where-p"), valP = document.getElementById("where-p-val");
  function syncP() {                                                     // slider, its value and the quick choices follow curP()
    const p = curP();
    rangeP.value = String(Math.max(-3, Math.min(3, Math.log2(p))));
    valP.textContent = xP(p);
    rangeP.setAttribute("aria-valuetext", `${xP(p)} the median program`);
    const which = wP === null ? "own" : Object.keys(P_LEVELS).find(k => Math.abs(P_LEVELS[k] - wP) < 1e-6);
    document.querySelectorAll("#where-p-quick button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.wp === which)));
  }
  rangeP.addEventListener("input", () => {
    const p = Math.pow(2, +rangeP.value);
    wP = Math.abs(Math.log2(p) - Math.log2(WH.P[wS])) < 0.025 ? null : p;    // a step from its own level counts as its own
    syncP(); wAll();
  });
  document.querySelectorAll("#where-p-quick button").forEach(b => b.addEventListener("click", () => {
    wP = b.dataset.wp === "own" ? null : P_LEVELS[b.dataset.wp]; syncP(); wAll();
  }));
  const pickW = () => { wS = WSI[selW.value]; wP = null; syncP(); wAll(); };
  selW.addEventListener("change", pickW);
  attachPicker(selW, pickW);
  document.querySelectorAll("#quick-where button").forEach(b => b.addEventListener("click", () => { selW.value = b.dataset.q; selW.dispatchEvent(new Event("change")); }));
  document.getElementById("t3-perf").addEventListener("click", e => { const b = e.target.closest("button[data-ws]"); if (!b) return; selW.value = b.dataset.ws; selW.dispatchEvent(new Event("change")); });
  wPerf(); syncP(); wMax = Math.max(1e-9, ...[...Array(WNC).keys()].map(c => wExp(wS, c))); wLegend(); wHead(); wChart(); M3.start(defaultCell);
  { const btn = document.querySelector(`#t3-perf button[data-ws="Georgia"]`); if (btn) btn.closest("tr").classList.add("sel"); }

  // ---- MAP 5: NFL draft
  let draftMode = "picks";
  const dRank = st => 1 + Object.values(DATA.draft.state).filter(v => v[1] > DATA.draft.state[st][1]).length;
  function dState(sts) {           // state rows: [picks, per million x100, O/E stars x100, O/E offers x100, round 1, blue share x100, pick share x100]
    const S = sts.map(st => [DATA.draft.state[st], (DATA.stateStats[st] || {}).pop || 0]).filter(r => r[0]);
    const p = S.reduce((a, r) => a + r[0][0], 0), r1 = S.reduce((a, r) => a + r[0][4], 0), pop = S.reduce((a, r) => a + r[1], 0);
    const e = S.reduce((a, r) => a + (r[0][2] > 0 ? r[0][0] / (r[0][2] / 100) : 0), 0), eo = S.reduce((a, r) => a + (r[0][3] > 0 ? r[0][0] / (r[0][3] / 100) : 0), 0);
    return { p, r1, pop, e, pc: p / Math.max(1e-9, pop) / NYD, oe: p / Math.max(1e-9, e), oeo: p / Math.max(1e-9, eo), bs: S.reduce((a, r) => a + r[0][5] / 100, 0) };
  }
  function draftPool(cells) {
    const C = DATA.draft.cell, p = cells.reduce((a, i) => a + C[i][0], 0), b = cells.reduce((a, i) => a + C[i][3], 0), e = cells.reduce((a, i) => a + C[i][4] / 10, 0);
    return { p, b, e, oe: cells.length === 1 ? C[cells[0]][1] / 100 : p / Math.max(e, 1e-9), oeo: cells.length === 1 ? C[cells[0]][2] / 100 : null };
  }
  const M5 = cellMap({ card: "p3-draft-card", canvas: "cv-draft", readout: "ro-draft", table: "t3-draft", multi: true,
    stateFill: () => (draftMode === "pc" || draftMode === "share") ? (st => { const s = DATA.draft.state[st];
      if (draftMode === "pc") return seqColor(Math.pow(Math.min(1, (s ? s[1] / 100 : 0) / 1.95), 0.8));
      return s && s[0] >= 10 ? oeColor(s[2] / 100) : "#e9e9e9"; }) : null,
    color: i => { const h = DATA.draft.cell[i];
      if (draftMode === "picks") return seqColor(Math.pow(Math.min(1, h[0] / NYD / 6), 0.5));
      return oeColor((draftMode === "oe_stars" ? h[1] : h[2]) / 100); },
    value: i => { const h = DATA.draft.cell[i]; if (!h) return null; return draftMode === "picks" ? h[0] / NYD : (draftMode === "oe_stars" ? h[1] : h[2]) / 100; },
    stateValue: st => { const v = DATA.draft.state[st]; if (!v) return null; return draftMode === "pc" ? v[1] / 100 : v[0] >= 10 ? v[2] / 100 : null; },
    scaleLabel: () => ({ picks: "NFL draft picks per class", pc: "NFL picks per million residents per class", share: "State's picks ÷ expected from stars",
      oe_stars: "Picks ÷ expected from stars", oe_offers: "Picks ÷ expected from offer scores" })[draftMode] || "",
    neutral: () => draftMode === "share" || draftMode.startsWith("oe_") ? 1 : null,
    stateText: st => { const s = DATA.draft.state[st];
      if (!s) return `<strong>${stName(st)}</strong> · no recruits from the 2012–20 classes`;
      return `<strong>${stName(st)}</strong> · <strong>${s[0]}</strong> picks (${s[4]} Rd 1), <strong>${(s[1] / 100).toFixed(2)}</strong>/M/class (#${dRank(st)} of ${NST}) · ${(s[6] / 100).toFixed(1)}% of picks vs. ${(s[5] / 100).toFixed(1)}% of 4–5★ · vs. stars: <strong>${(s[2] / 100).toFixed(2)}×</strong>`; },
    statesText: sts => { const p = dState(sts); return `<strong>${p.p}</strong> NFL picks (${p.r1} in round 1), <strong>${p.pc.toFixed(2)}</strong> per million residents per class · picks ÷ expected from stars <strong>${p.oe.toFixed(2)}×</strong>`; },
    stateTable: sts => { const p = dState(sts), n = dState(Object.keys(DATA.draft.state)), one = sts.length === 1;
      return tbl(["2012–20 classes", one ? stName(sts[0]) : "Selected states", "Nation"], [["NFL picks (2015–26 drafts)", p.p, n.p], ["Round-1 picks", p.r1, n.r1],
        ["Picks per class year", (p.p / NYD).toFixed(1), (n.p / NYD).toFixed(1)],
        ["Picks per million residents per class", p.pc.toFixed(2) + (one && DATA.draft.state[sts[0]] ? ` (#${dRank(sts[0])} of ${NST})` : ""), n.pc.toFixed(2)],
        ["Share of all picks", `${(100 * p.p / n.p).toFixed(1)}%`, "100%"], ["Share of the blue-chips", `${p.bs.toFixed(1)}%`, "100%"],
        ["Picks expected from stars", p.e.toFixed(1), n.e.toFixed(1)], ["Picks ÷ expected (stars)", `${p.oe.toFixed(2)}×`, `${n.oe.toFixed(2)}×`],
        ["Picks ÷ expected (offer scores)", `${p.oeo.toFixed(2)}×`, `${n.oeo.toFixed(2)}×`]]); },
    cellText: i => { const h = DATA.draft.cell[i];
      const ruleTxt = h[5] === 1 ? "local sample" : `smoothed, ${h[6]} mi${h[5] === 3 ? " incl. nearby states" : ` in ${stName(stOf(i))}`}`;
      return `<strong>${city(i)}</strong> · <strong>${h[0]}</strong> NFL picks from <strong>${h[3]}</strong> blue-chips · vs. stars: <strong>${(h[1] / 100).toFixed(2)}×</strong>, vs. offers: ${(h[2] / 100).toFixed(2)}× <span style="color:#57606a">(${ruleTxt})</span>`; },
    poolText: cells => { const p = draftPool(cells); return `<strong>${p.p}</strong> NFL picks grew up here, from <strong>${p.b}</strong> blue-chips; <strong>${p.e.toFixed(1)}</strong> expected from their stars (${p.oe.toFixed(2)}×)`; },
    tableHtml: cells => { const p = draftPool(cells);
      return tbl(["2012–20 classes", "Here"], [["NFL picks who grew up here", p.p], ["Picks per class year", (p.p / NYD).toFixed(1)], ["4–5★ recruits", p.b], ["Picks expected from stars", p.e.toFixed(1)],
        ["Picks ÷ expected (stars)", `${p.oe.toFixed(2)}×${cells.length === 1 ? " (smoothed)" : ""}`]].concat(p.oeo != null ? [["Picks ÷ expected (offer scores, smoothed)", `${p.oeo.toFixed(2)}×`]] : [])); } });
  function draftLegend() {
    const leg = document.getElementById("leg-draft");
    leg.innerHTML = draftMode === "pc" ? `<span><strong>NFL picks per million residents per class</strong> (by state)</span>`
      : draftMode === "share" ? `<span><strong>State picks ÷ expected from stars:</strong> <span style="color:#8c510a;font-weight:600">brown = fewer</span> · cream 1.00× · <span style="color:#01665e;font-weight:600">teal = more</span></span>`
      : draftMode === "picks" ? `<span><strong>NFL picks by hometown (2012–20 classes):</strong> pale = few → <strong style="color:#d73027">dark red = 6+/class</strong></span>`
      : `<span><strong>Picks ÷ expected from ${draftMode === "oe_stars" ? "stars" : "offer scores"}:</strong> <span style="color:#8c510a;font-weight:600">brown 0.75× (fewer)</span> · cream 1.00× · <span style="color:#01665e;font-weight:600">teal 1.35× (more)</span></span>`;
  }
  document.querySelectorAll("#p3-draft-card button[data-dm]").forEach(b => b.addEventListener("click", () => { draftMode = b.dataset.dm; document.querySelectorAll("#p3-draft-card button[data-dm]").forEach(x => x.setAttribute("aria-pressed", String(x === b))); draftLegend(); M5.draw(); }));
  draftLegend(); M5.start(defaultCell);

})();
