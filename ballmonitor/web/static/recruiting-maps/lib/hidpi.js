/* Sharper maps. The map code draws each canvas at a fixed size (820 or 980 px wide), which is soft on
   phones and retina screens and when a map is shown large. This makes the canvas of the card on show
   twice as large underneath while the map code goes on working in its own sizes: it must load BEFORE
   the map code. The canvas still reports its drawing size (canvas.width, 820), every transform the
   code sets is scaled up, and the transform it reads back is in its own units.
   canvas.dataset.scale holds the factor, for anything that reads the pixels. */
(function () {
  var SCALE = 2;
  var cproto = HTMLCanvasElement.prototype, xproto = CanvasRenderingContext2D.prototype;
  var wDesc = Object.getOwnPropertyDescriptor(cproto, "width"), hDesc = Object.getOwnPropertyDescriptor(cproto, "height");
  var canvases = document.querySelectorAll("body > [data-embed] canvas");
  for (var i = 0; i < canvases.length; i++) sharpen(canvases[i]);
  function sharpen(cv) {
    var ctx = cv.getContext("2d");
    if (!ctx || cv.dataset.scale) return;
    var size = { width: cv.width, height: cv.height };
    function base() { xproto.setTransform.call(ctx, SCALE, 0, 0, SCALE, 0, 0); }
    function resize(desc, key, value) { size[key] = +value || 0; desc.set.call(cv, Math.round(size[key] * SCALE)); base(); }
    Object.defineProperty(cv, "width", { configurable: true, get: function () { return size.width; }, set: function (v) { resize(wDesc, "width", v); } });
    Object.defineProperty(cv, "height", { configurable: true, get: function () { return size.height; }, set: function (v) { resize(hDesc, "height", v); } });
    ctx.setTransform = function (a, b, c, d, e, f) {
      if (a && typeof a === "object") { f = a.f; e = a.e; d = a.d; c = a.c; b = a.b; a = a.a; }
      else if (a === undefined) { a = 1; b = 0; c = 0; d = 1; e = 0; f = 0; }
      return xproto.setTransform.call(ctx, a * SCALE, b * SCALE, c * SCALE, d * SCALE, e * SCALE, f * SCALE);
    };
    ctx.resetTransform = base;
    ctx.getTransform = function () {
      var m = xproto.getTransform.call(ctx);
      return new DOMMatrix([m.a / SCALE, m.b / SCALE, m.c / SCALE, m.d / SCALE, m.e / SCALE, m.f / SCALE]);
    };
    cv.dataset.scale = String(SCALE);
    wDesc.set.call(cv, Math.round(size.width * SCALE));
    hDesc.set.call(cv, Math.round(size.height * SCALE));
    base();
  }
})();
