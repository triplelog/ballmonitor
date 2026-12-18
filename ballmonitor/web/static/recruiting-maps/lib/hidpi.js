/* Sharper maps, and a record of what the map draws.

   1. Sharper: the map code draws each canvas at a fixed size (820 or 980 px wide), which is soft on
      phones and retina screens and when a map is shown large. This makes the canvas of the card on
      show twice as large underneath while the map code goes on working in its own sizes: it must load
      BEFORE the map code. The canvas still reports its drawing size (canvas.width, 820), every
      transform the code sets is scaled up, and the transform it reads back is in its own units.
      canvas.dataset.scale holds the factor, for anything that reads the pixels.

   2. A record: every drawing call on that canvas since the map last cleared it (one "frame") is kept,
      so the frame can be drawn again elsewhere at any size, with changes: labels left out or renamed,
      colours swapped. window.BMMapFrame.frame(canvas) gives it; .texts() and .colors() list what is in
      it; .replay(frame, ctx, scale, options) draws it. Ball Monitor's "Save image" editor uses this. */
(function () {
  var SCALE = 2;
  var cproto = HTMLCanvasElement.prototype, xproto = CanvasRenderingContext2D.prototype;
  var wDesc = Object.getOwnPropertyDescriptor(cproto, "width"), hDesc = Object.getOwnPropertyDescriptor(cproto, "height");
  var METHODS = ["save", "restore", "beginPath", "closePath", "moveTo", "lineTo", "bezierCurveTo", "quadraticCurveTo", "arc",
    "arcTo", "ellipse", "rect", "roundRect", "fill", "stroke", "clip", "fillRect", "strokeRect", "clearRect", "fillText",
    "strokeText", "drawImage", "setLineDash", "translate", "scale", "rotate", "transform"];
  var PROPS = ["fillStyle", "strokeStyle", "lineWidth", "lineCap", "lineJoin", "miterLimit", "lineDashOffset", "font", "textAlign",
    "textBaseline", "direction", "globalAlpha", "globalCompositeOperation", "shadowBlur", "shadowColor", "shadowOffsetX",
    "shadowOffsetY", "imageSmoothingEnabled", "imageSmoothingQuality", "letterSpacing"];
  var canvases = document.querySelectorAll("body > [data-embed] canvas");
  for (var i = 0; i < canvases.length; i++) sharpen(canvases[i]);

  function sharpen(cv) {
    var ctx = cv.getContext("2d");
    if (!ctx || cv.dataset.scale) return;
    var size = { width: cv.width, height: cv.height };
    var frame = { state: null, calls: [] };
    function rec(name, args) { frame.calls.push([name, Array.prototype.slice.call(args)]); }
    function base() { xproto.setTransform.call(ctx, SCALE, 0, 0, SCALE, 0, 0); }
    function resize(desc, key, value) { size[key] = +value || 0; desc.set.call(cv, Math.round(size[key] * SCALE)); base(); frame = { state: null, calls: [] }; }
    function mapTransform() {
      var m = xproto.getTransform.call(ctx);
      return [m.a / SCALE, m.b / SCALE, m.c / SCALE, m.d / SCALE, m.e / SCALE, m.f / SCALE];
    }
    Object.defineProperty(cv, "width", { configurable: true, get: function () { return size.width; }, set: function (v) { resize(wDesc, "width", v); } });
    Object.defineProperty(cv, "height", { configurable: true, get: function () { return size.height; }, set: function (v) { resize(hDesc, "height", v); } });
    ctx.setTransform = function (a, b, c, d, e, f) {
      if (a && typeof a === "object") { f = a.f; e = a.e; d = a.d; c = a.c; b = a.b; a = a.a; }
      else if (a === undefined) { a = 1; b = 0; c = 0; d = 1; e = 0; f = 0; }
      rec("setTransform", [a, b, c, d, e, f]);
      return xproto.setTransform.call(ctx, a * SCALE, b * SCALE, c * SCALE, d * SCALE, e * SCALE, f * SCALE);
    };
    ctx.resetTransform = function () { rec("setTransform", [1, 0, 0, 1, 0, 0]); base(); };
    ctx.getTransform = function () { return new DOMMatrix(mapTransform()); };
    METHODS.forEach(function (name) {
      var fn = xproto[name];
      if (!fn) return;
      ctx[name] = name === "clearRect" ? function (x, y, w, h) {
        // clearing the whole canvas (in its own units) starts a new frame: keep the drawing state it starts from
        var t = mapTransform();
        if (t[0] === 1 && t[1] === 0 && t[2] === 0 && t[3] === 1 && t[4] === 0 && t[5] === 0 && x <= 0 && y <= 0 && x + w >= size.width && y + h >= size.height) {
          var state = { transform: t, props: {}, dash: ctx.getLineDash() };
          PROPS.forEach(function (p) { if (p in ctx) state.props[p] = ctx[p]; });
          frame = { state: state, calls: [] };
        }
        rec(name, arguments);
        return fn.apply(ctx, arguments);
      } : function () { rec(name, arguments); return fn.apply(ctx, arguments); };
    });
    PROPS.forEach(function (p) {
      var d = Object.getOwnPropertyDescriptor(xproto, p);
      if (!d || !d.set) return;
      Object.defineProperty(ctx, p, { configurable: true, get: function () { return d.get.call(ctx); },
        set: function (v) { frame.calls.push(["=", [p, v]]); d.set.call(ctx, v); } });
    });
    cv.__bmFrame = function () { return { width: size.width, height: size.height, state: frame.state, calls: frame.calls.slice() }; };
    cv.dataset.scale = String(SCALE);
    wDesc.set.call(cv, Math.round(size.width * SCALE));
    hDesc.set.call(cv, Math.round(size.height * SCALE));
    base();
  }

  // ── reading and redrawing a frame ──────────────────────────────────────────────
  var scratch = document.createElement("canvas").getContext("2d");
  function norm(c) {   // a colour as the canvas writes it: "#rrggbb" or "rgba(r, g, b, a)"
    scratch.fillStyle = "#000"; scratch.fillStyle = c; return scratch.fillStyle;
  }
  function hexOf(c) {   // "#rrggbb" of any colour string (its alpha dropped), or null
    var n = norm(c);
    if (n[0] === "#") return n;
    var m = n.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)/);
    return m ? "#" + [m[1], m[2], m[3]].map(function (v) { return (+v).toString(16).padStart(2, "0"); }).join("") : null;
  }
  function alphaOf(c) { var m = norm(c).match(/^rgba\([^)]*,\s*([\d.]+)\)$/); return m ? +m[1] : 1; }
  function withHex(c, hex) {   // colour c with its red, green and blue from hex, its alpha kept
    var a = alphaOf(c);
    if (a >= 1) return hex;
    return "rgba(" + parseInt(hex.slice(1, 3), 16) + ", " + parseInt(hex.slice(3, 5), 16) + ", " + parseInt(hex.slice(5, 7), 16) + ", " + a + ")";
  }
  var TEXT = { fillText: 1, strokeText: 1 };
  var LABEL_OK = { save: 1, restore: 1, "=": 1, beginPath: 1, closePath: 1, rect: 1, roundRect: 1, fillRect: 1, fill: 1, stroke: 1, fillText: 1, strokeText: 1, setLineDash: 1 };

  // Labels: a save()…restore() holding one text and nothing but boxes around it (a map's name tag) is
  // the label as a whole; hiding that text leaves the whole group out. A line drawn to a hidden label
  // (a leader line ending in its box) goes with it.
  function groups(calls) {
    var out = {}, stack = [];
    for (var i = 0; i < calls.length; i++) {
      var n = calls[i][0];
      if (n === "save") stack.push(i);
      else if (n === "restore" && stack.length) {
        var s = stack.pop(), texts = {}, ok = true, box = null, lines = [], strokes = 0;
        for (var j = s + 1; j < i; j++) {
          var c = calls[j];
          if (c[0] === "save") { ok = false; break; }
          if (TEXT[c[0]]) texts[c[1][0]] = 1;
          if ((c[0] === "rect" || c[0] === "roundRect") && !box) box = { at: j, x: c[1][0], y: c[1][1], w: c[1][2], h: c[1][3] };
          if (c[0] === "lineTo") lines.push(c[1]);
          if (c[0] === "stroke") strokes++;
          if (c[0] === "fill" && c[1].length) ok = false;   // fill(path): a shape, not a box
          if (!LABEL_OK[c[0]]) ok = false;   // a path of lines or curves: a shape, so not a name tag
        }
        var names = Object.keys(texts);
        // a leader line: no text, one short stroked line (and maybe an arrowhead), nothing else to speak of
        var leader = names.length === 0 && strokes > 0 && lines.length <= 4 && i - s <= 30;
        out[s] = { end: i, text: ok && names.length === 1 ? names[0] : null, box: box, lines: leader ? lines : [] };
      }
    }
    return out;
  }

  window.BMMapFrame = {
    frame: function (cv) { return cv && cv.__bmFrame ? cv.__bmFrame() : null; },
    // the texts drawn, in order of first appearance: [{text, count, color}]. color: for a name tag, the colour of the
    // little square in it (the colour of the area it names, e.g. a school's), as "#rrggbb"; null when it has none
    texts: function (f) {
      var seen = {}, out = [], g = groups(f.calls), keyColor = {};
      Object.keys(g).forEach(function (s0) {
        var G = g[s0]; if (G.text === null || keyColor[G.text]) return;
        var fill = null, textFill = null, cand = [];
        for (var j = +s0 + 1; j < G.end; j++) {
          var c = f.calls[j];
          if (c[0] === "=" && c[1][0] === "fillStyle") fill = c[1][1];
          if (c[0] === "fillRect" && typeof fill === "string") cand.push(fill);
          if (TEXT[c[0]] && typeof fill === "string") textFill = hexOf(fill);
        }
        for (var k = 0; k < cand.length; k++) {
          var h = hexOf(cand[k]); if (!h || h === textFill) continue;
          var r = parseInt(h.slice(1, 3), 16), gg = parseInt(h.slice(3, 5), 16), b = parseInt(h.slice(5, 7), 16);
          if (r > 225 && gg > 225 && b > 225) continue;   // a white backing, not a key
          keyColor[G.text] = h; break;
        }
      });
      f.calls.forEach(function (c) {
        if (!TEXT[c[0]]) return;
        var t = String(c[1][0]);
        if (!t.trim()) return;
        if (!seen[t]) { seen[t] = { text: t, count: 0, color: keyColor[t] || null }; out.push(seen[t]); }
        seen[t].count++;
      });
      return out;
    },
    // the colours set for filling and stroking, most used first: [{color: "#rrggbb", count}]
    colors: function (f) {
      var count = {};
      var add = function (v) { if (typeof v !== "string") return; var h = hexOf(v); if (h) count[h] = (count[h] || 0) + 1; };
      if (f.state) { add(f.state.props.fillStyle); add(f.state.props.strokeStyle); }
      f.calls.forEach(function (c) { if (c[0] === "=" && (c[1][0] === "fillStyle" || c[1][0] === "strokeStyle")) add(c[1][1]); });
      return Object.keys(count).map(function (h) { return { color: h, count: count[h] }; }).sort(function (a, b) { return b.count - a.count; });
    },
    hex: hexOf,
    // draw frame f on ctx at `scale` canvas pixels per map unit. options: hide (text -> true), rename
    // (text -> new text), colors ("#rrggbb" -> "#rrggbb"), noText (leave out every text)
    replay: function (f, ctx, scale, o) {
      o = o || {};
      var hide = o.hide || {}, rename = o.rename || {}, colors = o.colors || {};
      var hidden = function (t) { return o.noText || hide[t]; };
      // a colour swapped: that exact colour, and its lighter tints (the colour over white at some opacity, as the maps
      // draw an area's share) become the same tints of the new colour
      var swapped = Object.keys(colors).filter(function (h) { return colors[h] && colors[h] !== h; });
      var rgb = function (h) { return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)]; };
      var memo = {};
      var tint = function (h) {
        if (h in memo) return memo[h];
        var f = rgb(h), out = null;
        for (var k = 0; k < swapped.length && !out; k++) {
          var c = rgb(swapped[k]), a = null, ok = true;
          for (var ch = 0; ch < 3 && ok; ch++) {
            if (Math.abs(255 - c[ch]) < 24) { ok = Math.abs(f[ch] - 255) <= 3 || Math.abs(f[ch] - c[ch]) <= 3; continue; }
            var x = (255 - f[ch]) / (255 - c[ch]);
            if (a === null) a = x; else if (Math.abs(a - x) > 0.035) ok = false;
          }
          if (ok && a !== null && a > 0.04 && a <= 1.02) {
            var n = rgb(colors[swapped[k]]);
            out = "#" + n.map(function (v) { return Math.max(0, Math.min(255, Math.round(255 + (v - 255) * Math.min(1, a)))).toString(16).padStart(2, "0"); }).join("");
          }
        }
        return (memo[h] = out);
      };
      var color = function (v) {
        if (typeof v !== "string") return v;
        var h = hexOf(v);
        if (!h) return v;
        if (colors[h] && colors[h] !== h) return withHex(v, colors[h]);
        var t = swapped.length ? tint(h) : null;
        return t ? withHex(v, t) : v;
      };
      var setT = function (t) { ctx.setTransform(t[0] * scale, t[1] * scale, t[2] * scale, t[3] * scale, t[4] * scale, t[5] * scale); };
      var calls = f.calls, g = groups(calls), skipBoxes = [];
      Object.keys(g).forEach(function (s) { var G = g[s]; if (G.text !== null && hidden(G.text) && G.box) skipBoxes.push(G.box); });
      var onHidden = function (p) {
        return skipBoxes.some(function (b) {
          var x0 = Math.min(b.x, b.x + b.w), y0 = Math.min(b.y, b.y + b.h);
          return p[0] >= x0 - 4 && p[0] <= x0 + Math.abs(b.w) + 4 && p[1] >= y0 - 4 && p[1] <= y0 + Math.abs(b.h) + 4;
        });
      };
      ctx.save();
      if (f.state) {
        setT(f.state.transform);
        Object.keys(f.state.props).forEach(function (p) {
          try { ctx[p] = p === "fillStyle" || p === "strokeStyle" || p === "shadowColor" ? color(f.state.props[p]) : f.state.props[p]; } catch (e) { /* not settable here */ }
        });
        if (f.state.dash) ctx.setLineDash(f.state.dash);
      } else setT([1, 0, 0, 1, 0, 0]);
      var grow = null;   // a renamed label: how much wider its box gets
      for (var i = 0; i < calls.length; i++) {
        var n = calls[i][0], a = calls[i][1];
        if (n === "save" && g[i]) {
          var G = g[i];
          if (G.text !== null && hidden(G.text)) { i = G.end; continue; }
          if (skipBoxes.length && G.lines.some(onHidden)) { i = G.end; continue; }
          grow = G.text !== null && rename[G.text] !== undefined && rename[G.text] !== G.text ? { end: G.end, box: G.box ? G.box.at : -1 } : null;
          if (grow) grow.by = ctx.measureText(rename[G.text]).width - ctx.measureText(G.text).width;
        }
        if (n === "restore" && grow && grow.end === i) grow = null;
        if (n === "=") {
          var p = a[0], v = a[1];
          ctx[p] = p === "fillStyle" || p === "strokeStyle" || p === "shadowColor" ? color(v) : v;
          continue;
        }
        if (TEXT[n]) {
          var t = String(a[0]);
          if (hidden(t)) continue;
          if (rename[t] !== undefined) { a = a.slice(); a[0] = rename[t]; }
          ctx[n].apply(ctx, a);
          continue;
        }
        if (n === "setTransform") { setT(a); continue; }
        if ((n === "rect" || n === "roundRect") && grow && grow.box === i) { a = a.slice(); a[2] += grow.by; }
        if (n === "drawImage" && a[0] && a[0].__bmFrame) continue;   // the map canvas itself
        ctx[n].apply(ctx, a);
      }
      ctx.restore();
    }
  };
})();
