/* Sortable tables: click (or Enter/Space on) a column header to sort; again to reverse.
   Works on any <table> with a <thead> and <tbody>, including tables a script redraws. */
(function () {
  if (window.__tlSortable) return; window.__tlSortable = true;
  var css = "table[data-sortable] thead th{cursor:pointer;user-select:none;white-space:nowrap}" +
    "table[data-sortable] thead th:focus-visible{outline:2px solid #0969da;outline-offset:-2px}" +
    "table[data-sortable] thead th::after{content:\" \\2195\";opacity:.35;font-size:.8em}" +
    "table[data-sortable] thead th[aria-sort=ascending]::after{content:\" \\25B2\";opacity:.8}" +
    "table[data-sortable] thead th[aria-sort=descending]::after{content:\" \\25BC\";opacity:.8}";
  var st = document.createElement("style"); st.textContent = css; (document.head || document.documentElement).appendChild(st);
  function val(c) {
    var t = (c ? c.textContent : "").trim();
    var n = parseFloat(t.replace(/[\u2212\u2013]/g, "-").replace(/^[#~]|[,%\u00d7\u2605$]|\s.*$/g, ""));
    return { n: isNaN(n) ? null : n, t: t };
  }
  function prep() {
    var ts = document.querySelectorAll("table");
    for (var k = 0; k < ts.length; k++) {
      var tb = ts[k], head = tb.tHead && tb.tHead.rows[0];
      if (!head || !tb.tBodies[0]) continue;
      tb.setAttribute("data-sortable", "");
      for (var i = 0; i < head.cells.length; i++) {
        var th = head.cells[i];
        if (!th.hasAttribute("tabindex")) { th.tabIndex = 0; th.setAttribute("role", "columnheader"); }
      }
    }
  }
  function sort(th) {
    var tb = th.closest("table"), body = tb.tBodies[0], cells = Array.prototype.slice.call(th.parentNode.cells), i = cells.indexOf(th);
    var dir = th.getAttribute("aria-sort") === "descending" ? "ascending" : "descending";
    cells.forEach(function (h) { h.removeAttribute("aria-sort"); });
    th.setAttribute("aria-sort", dir);
    var rows = Array.prototype.slice.call(body.rows), vals = rows.map(function (r) { return val(r.cells[i]); });
    var numeric = vals.filter(function (v) { return v.n !== null; }).length >= vals.length / 2;
    var order = rows.map(function (r, k) { return k; }).sort(function (a, b) {
      var A = vals[a], B = vals[b];
      var d = numeric ? (A.n === null ? -Infinity : A.n) - (B.n === null ? -Infinity : B.n) : A.t.localeCompare(B.t);
      if (dir === "descending") d = -d;
      return d || a - b;
    });
    order.forEach(function (k) { body.appendChild(rows[k]); });
  }
  document.addEventListener("click", function (e) {
    var th = e.target.closest && e.target.closest("table[data-sortable] thead th"); if (th) sort(th);
  });
  document.addEventListener("keydown", function (e) {
    var th = e.target.closest && e.target.closest("table[data-sortable] thead th");
    if (th && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); sort(th); }
  });
  function go() { prep(); new MutationObserver(prep).observe(document.body, { childList: true, subtree: true }); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
})();
