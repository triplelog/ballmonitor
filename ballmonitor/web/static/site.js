// Ball Monitor public page. Shows the tables and charts that `ballmonitor build-site` wrote to
// data/site.json and data/views/<model>.json (from each model's site.py). It never runs a
// model: every number on the page was computed at build time.
// Addresses are real paths (/ncaaf_bowls/, /ncaaf_bowls/team/georgia/, /tables/<id>/, /charts/<id>/):
// each page has a source file in web/site/ holding its words as plain HTML, and the build writes it
// at every address it serves (web/pages.py). This script leaves those words alone and fills only the
// parts marked data-slot (tables, charts, headline) and data-fill (a number in a sentence). Links
// between pages are followed without reloading: the new page's <main> is fetched and swapped in.
// Old #/ addresses are turned into paths on arrival.
"use strict";

const app = document.getElementById("app");
const cache = {};
// The open model page and its pickers: /<model>/<picker id>/<option slug>/ selects an option.
let current = { model: null, pickers: {} };
const slugify = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");

function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") n.className = v;
    else if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return n;
}

const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid) n.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return n;
}

async function getJSON(path) {
  if (!cache[path]) {
    cache[path] = fetch(path).then((r) => {
      if (!r.ok) throw Object.assign(new Error(`${path}: ${r.status}`), { status: r.status });
      return r.json();
    }).catch((e) => { delete cache[path]; throw e; });   // not kept: the next try asks again
  }
  return cache[path];
}

// ── number formatting (values arrive raw: seconds, 0-1 probabilities) ────────
function fmtTime(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const pad = (x) => String(x).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

function fmt(v, kind = "text", decimals, zeroDash = true) {
  if (v === null || v === undefined || v === "") return "";
  if (typeof v !== "number") return String(v);
  switch (kind) {
    case "pct": {
      const d = decimals ?? 0;
      if (v === 0) return zeroDash ? "–" : "0%";
      const p = v * 100;
      if (p > 0 && p < 0.5 * Math.pow(10, -d)) return `<${(Math.pow(10, -d)).toString()}%`;
      if (p < 100 && p > 100 - 0.5 * Math.pow(10, -d)) return `>${(100 - Math.pow(10, -d)).toString()}%`;
      return `${p.toFixed(d)}%`;
    }
    case "time": return fmtTime(v);
    case "int": return Math.round(v).toLocaleString("en-US");
    case "signed": {
      const d = decimals ?? 1;
      return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
    }
    case "number": return v.toLocaleString("en-US", { minimumFractionDigits: decimals ?? 1, maximumFractionDigits: decimals ?? 1 });
    default: return String(v);
  }
}

// Where a piece of script-drawn text is written, as a data-src attribute ("<file>#<key>", repo-relative),
// so a change made by eye in Claude UI's Editor can be put in its source (CLAUDE.md, "Text edits").
const SITE_SRC = "ballmonitor/web/site";
const src = (file, key) => ({ "data-src": key ? `${file}#${key}` : file });
const pageSrc = (address, key) => src(`${SITE_SRC}/${address}/index.html`, key);
const tableSrc = (t, key) => src("ballmonitor/web/tables.toml", `${t.id}.${key}`);
const chartSrc = (c, key) => src("ballmonitor/web/charts.toml", `${c.id}.${key}`);
// a forecast page's tables, charts, headline and dropdown intros come from its model's site.py
let viewFile = "";
const viewSrc = (key) => src(viewFile, key);
// the charts page's name and summary, as written in web/site/charts/index.html
const MORE_SPORT = "More sports";   // its pages go in the home page's "More tables and charts" card
const chartsTitle = (site) => (site.charts_text || {}).title || "Baseball charts";

// ── Shioh cells: each sport owns one cell colour ─────────────────────────────
// (the map is core/views.py SPORT_CELL, sent in data/site.json as `cells`)
let SPORT_CELL = {};
const cellClass = (sport) => SPORT_CELL[sport] || "ss-p1";
const cell = (cls, ...kids) => el("section", { class: `ss-cell ${cls}` }, ...kids);

// sidebar: one link per forecast page, grouped like the home page
async function renderNav(active) {
  const site = await getJSON("/data/site.json");
  const nav = document.getElementById("nav-models");
  if (!nav.childElementCount) {
    nav.append(...(site.tables || []).map((t) => el("a", { href: `/tables/${t.id}/`, "data-route": `tables/${t.id}`, ...tableSrc(t, "title") }, t.title)));
    nav.append(...site.models.map((m) => el("a", { href: `/${m.name}/`, "data-route": m.name, ...pageSrc(m.name, "title") }, m.title)));
    if ((site.charts || []).length) nav.append(el("a", { href: "/charts/", "data-route": "charts", ...pageSrc("charts", "title") }, chartsTitle(site)));
  }
  for (const a of document.querySelectorAll(".ss-nav a[data-route]")) {
    if (a.dataset.route === active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
}

// ── the page's own HTML (web/site/<address>/index.html) ─────────────────────────
// <main data-page="<key>"> says which page's words are on screen. Going to another page fetches
// that address and swaps its <main> in (its words, its empty slots); then the slots are filled.
// `drawing` counts the addresses drawn (route): a page still loading when the reader has already gone
// on to another one stops there instead of drawing over it.
let drawing = 0;
async function ensurePage(key) {
  if (app.dataset.page === key) return true;
  const mine = drawing;
  try {
    const r = await fetch(location.pathname);
    if (!r.ok) throw new Error(`${location.pathname}: ${r.status}`);
    const doc = new DOMParser().parseFromString(await r.text(), "text/html");
    if (mine !== drawing) return false;
    const main = doc.getElementById("app");
    if (!main) throw new Error(`${location.pathname}: no <main id="app">`);
    if (key === "") homeDescription = metaDescription(doc) || homeDescription;
    for (const a of [...app.attributes]) if (a.name !== "id") app.removeAttribute(a.name);
    for (const a of main.attributes) if (a.name !== "id") app.setAttribute(a.name, a.value);
    app.replaceChildren(...[...main.childNodes].map((n) => document.importNode(n, true)));
    return true;
  } catch (e) {
    console.error(e);
    if (mine === drawing) location.reload();   // let the browser load it the ordinary way
    return false;
  }
}

// Fill a slot (an element marked data-slot="<name>"); a page whose slot was removed gets the
// content at the end of <main> instead, so no numbers go missing.
function fillSlot(name, ...kids) {
  const slot = app.querySelector(`[data-slot="${name}"]`);
  if (slot) slot.replaceChildren(...kids.flat().filter(Boolean));
  else app.append(...kids.flat().filter(Boolean));
}

// A value in a sentence (<span data-fill="first_year">), from the page's `fill` (site.py).
function fillSpans(fill) {
  for (const n of app.querySelectorAll("[data-fill]")) {
    if (fill && fill[n.dataset.fill] !== undefined) n.textContent = String(fill[n.dataset.fill]);
  }
}

// A page with no source of its own (not found, an error): drawn whole into <main>.
function drawWhole(...kids) {
  for (const a of [...app.attributes]) if (a.name !== "id" && a.name !== "class") app.removeAttribute(a.name);
  app.dataset.page = "!";
  app.replaceChildren(...kids);
}

// ── home ──────────────────────────────────────────────────────────────────────
// The headline, intro and games list are written in web/site/index.html; the forecast pages,
// tables and charts come from data/site.json.
async function renderHome() {
  const mine = drawing;
  const site = await getJSON("/data/site.json");
  if (mine !== drawing || !(await ensurePage(""))) return;
  setHead("Ball Monitor", homeDescription, "/");
  // Sport cards before the Games card (web/site/index.html); the "More sports" pages and the
  // charts share one card after it (slot "more"), like pages.home_page.
  const groups = {};
  for (const m of site.models) if (m.sport !== MORE_SPORT) (groups[m.sport] = groups[m.sport] || []).push(m);
  const more = site.models.filter((m) => m.sport === MORE_SPORT);
  const modelItem = (m) => el("li", {}, el("a", { class: "model-link", href: `/${m.name}/` },
    el("b", pageSrc(m.name, "title"), m.title),
    el("p", pageSrc(m.name, "summary"), m.summary),
    m.updated ? el("span", { class: "ss-chip" }, m.updated) : null));
  fillSlot("models",
    (site.tables || []).length ? cell("ss-p4",
      el("h2", { class: "ss-band" }, "Data tables"),
      el("ul", { class: "model-list" }, site.tables.map((t) =>
        el("li", {}, el("a", { class: "model-link", href: `/tables/${t.id}/` },
          el("b", tableSrc(t, "title"), t.title), el("p", tableSrc(t, "summary"), t.summary)))))) : null,
    // a sport with one page is that page's own section: its title is the heading (as pages.home_page)
    ...Object.entries(groups).map(([sport, models]) => models.length === 1
      ? cell(cellClass(sport),
        el("h2", { class: "ss-band", ...pageSrc(models[0].name, "title") }, models[0].title),
        // the page's own list of links (its source file's data-home-links), else one link with its summary
        (models[0].links || []).length
          ? el("ul", { class: "model-list" }, models[0].links.map((k) => el("li", {}, el("a", { class: "model-link", href: k.href },
            el("b", pageSrc(models[0].name, k.keys[0]), k.title), el("p", pageSrc(models[0].name, k.keys[1]), k.text)))))
          : el("ul", { class: "model-list" }, el("li", {}, el("a", { class: "model-link", href: `/${models[0].name}/` },
            el("p", pageSrc(models[0].name, "summary"), models[0].summary),
            models[0].updated ? el("span", { class: "ss-chip" }, models[0].updated) : null))))
      : cell(cellClass(sport),
        el("h2", { class: "ss-band" }, sport),
        el("ul", { class: "model-list" }, models.map(modelItem)))),
  );
  const charts = (site.charts || []).length;
  fillSlot("more", more.length || charts ? cell("ss-p2",
    el("h2", { class: "ss-band" }, "More tables and charts"),
    el("ul", { class: "model-list" }, more.map(modelItem),
      charts ? el("li", {}, el("a", { class: "model-link", href: "/charts/" },
        el("b", pageSrc("charts", "title"), chartsTitle(site)),
        el("p", pageSrc("charts", "summary"), (site.charts_text || {}).summary || ""))) : null)) : null);
  renderNav("");
  window.scrollTo(0, 0);
}

// ── model page ───────────────────────────────────────────────────────────────
async function renderModel(name, pick) {
  if (current.model === name && pick && current.pickers[pick.id]) {  // same page: just switch the picker
    current.pickers[pick.id].go(pick.slug, { scroll: true, remember: true });
    return;
  }
  const mine = drawing;
  let page;
  try {
    page = await getJSON(`/data/views/${name}.json`);
  } catch (e) {
    if (mine !== drawing) return;
    if (e.status !== 404) throw e;   // no connection, say: "didn't load", not "doesn't exist"
    // an old address (e.g. a page that was split in two): data/site.json maps it to the new one
    const redirects = (await getJSON("/data/site.json").catch(() => ({}))).redirects || {};
    const to = (pick && redirects[`${name}/${pick.id}/${pick.slug}`]) || redirects[name];
    if (to) { location.replace(`/${to}/`); return; }
    notFound("That forecast doesn't exist.");
    return;
  }
  if (mine !== drawing || !(await ensurePage(name))) return;
  setHead(page.title, page.summary, `/${name}/`);
  tableStates.clear();
  const cls = cellClass(page.sport);
  current = { model: name, title: page.title, summary: page.summary, pickers: {},
    // each picker's option slugs: a table cell or bracket name links only to an option that exists
    slugs: Object.fromEntries(page.views.filter((v) => v.kind === "picker").map((v) => [v.id, new Set(v.options.map((o) => o.slug || slugify(o.label)))])) };
  viewFile = `ballmonitor/models/${page.model}/site.py`;
  pending = pick || null;
  // the title, summary and "How this works" are the page's own HTML; the rest is filled in here
  fillSpans(page.fill);
  // Forecast pages show just the tables and charts (owner's call, 2026-11-23): no headline, no
  // subtitles, notes or dropdown intros (still in site.py, for link previews and the editor).
  fillSlot("headline",
    page.updated ? el("span", { class: "ss-chip" }, page.updated) : null,
    jumpBar(page.views));
  fillSlot("views", ...page.views.map((v) => renderView(v, cls, false)));
  moveExtras();
  renderNav(name);
  if (pick && current.pickers[pick.id]) {
    current.pickers[pick.id].go(pick.slug, { scroll: true, remember: true });
    keepInView(document.getElementById(`v-${pick.id}`), Object.values(current.pickers).map((pk) => pk.ready()));
  } else window.scrollTo(0, 0);
}
let pending = null;

// An address that names a dropdown's option scrolls to that dropdown, but the tables above it are still
// loading and push it down (Chrome holds the place by itself, Safari doesn't): scroll to it once more
// when they are in, unless the reader has moved meanwhile.
function keepInView(target, loads) {
  const mine = drawing, stop = new AbortController();
  let moved = false;
  for (const type of ["wheel", "touchmove", "keydown", "pointerdown"]) {
    window.addEventListener(type, () => { moved = true; stop.abort(); }, { passive: true, signal: stop.signal });
  }
  Promise.allSettled(loads).then(() => {
    stop.abort();
    if (!moved && mine === drawing) target?.scrollIntoView({ block: "start" });
  });
}

// A part of a page file that belongs inside one of the drawn views (e.g. a closed table at the bottom of
// the class rankings card): <section data-into="v-<view id>"> has its contents moved to the end of that
// view's card once it is drawn: a copy goes there and the section itself is hidden, so the views can be
// drawn again (the same page reopened) and get it again. Without the view (or the script) the section stays
// where it is, a card of its own.
function moveExtras() {
  for (const box of app.querySelectorAll("[data-into]")) {
    const target = document.getElementById(box.dataset.into);
    if (!target || !app.contains(target)) continue;
    target.append(...[...box.childNodes].map((n) => n.cloneNode(true)));
    box.hidden = true;
  }
}

// Back/Forward between addresses of the page on screen (/ncaaf_bowls/ ⇄ /ncaaf_bowls/team/georgia/):
// switch the pickers back instead of drawing the page again, so searches, sorting and the scroll
// position stay. `saved` is what the click handler stored in that history entry before leaving it.
// Returns false when the page on screen isn't that one (then it's drawn as usual).
function samePage(p, saved) {
  if (!current.model || p[0] !== current.model || app.dataset.page !== current.model) return false;
  const pick = p.length >= 3 && !(p[1] === "map" && !current.pickers.map) ? { id: p[1], slug: p[2] } : null;   // a map's address: the page itself
  if (pick && !current.pickers[pick.id]) return false;
  const picks = { ...((saved && saved.picks) || {}) };
  if (pick) picks[pick.id] = pick.slug;
  for (const [id, slug] of Object.entries(picks)) current.pickers[id]?.go(slug, { remember: false });
  if (pick) {
    const o = current.pickers[pick.id].option();
    setHead(`${o.label}: ${current.title}`, o.intro || current.summary, location.pathname);
  } else setHead(current.title, current.summary, `/${current.model}/`);
  if (saved && typeof saved.scroll === "number") window.scrollTo(0, saved.scroll);
  return true;
}
// what the pickers on screen show, kept in the history entry being left
const shownPicks = () => Object.fromEntries(Object.entries(current.pickers).map(([id, pk]) => [id, pk.slug()]));

// "On this page": a line of links to the page's sections, under the headline, when it has 4 or more.
// Each link has the words (and the data-src) of its section's title.
function jumpBar(views) {
  if (views.length < 4) return null;
  return el("nav", { class: "jump-bar", "aria-label": "On this page" },
    el("span", { class: "jump-label" }, "On this page:"),
    views.map((v) => el("a", { href: `#v-${v.id}`, ...viewSrc(`${v.id}.title`), onclick: (e) => {
      // scrolled here rather than by the address bar's #, which would count as leaving the page
      const to = document.getElementById(`v-${v.id}`);
      if (!to) return;
      e.preventDefault();
      to.setAttribute("tabindex", "-1");
      to.scrollIntoView({ block: "start" });
      to.focus({ preventScroll: true });
    } }, v.title)));
}

// A top-level view is its own cell with a heading band; a view inside a picker is a
// section band within the picker's cell.
function viewShell(v, body, cls, nested) {
  // `show_title: false`: no heading (the title still labels the view for screen readers)
  const head = v.show_title === false ? null
    : nested ? el("h3", { class: "ss-section", ...viewSrc(`${v.id}.title`) }, v.title)
      : el("h2", { class: "ss-band", ...viewSrc(`${v.id}.title`) }, v.title);
  const kids = [head, body].filter(Boolean);
  const label = head ? null : v.title;
  return nested ? el("div", { class: `view view-${v.kind}`, id: `v-${v.id}`, role: label && "region", "aria-label": label }, ...kids)
    : el("section", { class: `ss-cell ${cls} view view-${v.kind}`, id: `v-${v.id}`, "aria-label": label }, ...kids);
}

// `family`: which table of a dropdown's options this is ("by_year/Class rankings"), the same for every option
function renderView(v, cls, nested, family) {
  switch (v.kind) {
    case "table": return viewShell(v, renderTable(v, family), cls, nested);
    case "bar": return viewShell(v, renderBars(v), cls, nested);
    case "line": return viewShell(v, renderLine(v), cls, nested);
    case "picker": return renderPicker(v, cls);
    case "app": return viewShell(v, renderApp(v), cls, nested);
    case "bracket": return viewShell(v, renderBracket(v), cls, nested);
    default: return el("p", {}, `Unknown view ${v.kind}`);
  }
}

// ── table ─────────────────────────────────────────────────────────────────────
// A won-lost record ("10-2", "9-3-1"; a hyphen or an en dash): sorts by share of games won (a tie
// counts half), then by wins, instead of as text ("9-1" after "10-0", not before it). At most three
// digits a part, so a date (2026-11-20) isn't taken for one.
const RECORD = /^\s*(\d{1,3})\s*[-–]\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*$/;
function recordKey(s) {
  const m = typeof s === "string" && s.match(RECORD);
  if (!m) return null;
  const w = +m[1], l = +m[2], t = +(m[3] || 0), g = w + l + t;
  return [g ? (w + t / 2) / g : 0, w];
}
function compareValues(x, y) {
  if (typeof x === "number" && typeof y === "number") return x - y;
  const rx = recordKey(x), ry = recordKey(y);
  if (rx && ry) return rx[0] - ry[0] || rx[1] - ry[1];
  return String(x).localeCompare(String(y), undefined, { numeric: true });   // "SEC (#2/16)" before "SEC (#10/16)"
}
// a column of records sorts best-first on its first click, like a number column
const recordColumn = (rows, key) => rows.some((r) => recordKey(r[key])) && rows.every((r) => r[key] === null || r[key] === undefined || r[key] === "" || recordKey(r[key]));

// The address of a picker option named `text` on the page on screen (/<model>/<picker>/<slug>/),
// or null when the picker has no such option (no link to a page that doesn't exist).
function optionHref(picker, text) {
  if (!picker || !current.model || text === null || text === undefined || text === "") return null;
  const slug = slugify(text), have = current.slugs && current.slugs[picker];
  return !have || have.has(slug) ? `/${current.model}/${picker}/${slug}/` : null;
}
// A cell holding a list of names (views.col `sep`): its text, and its parts, each linked if it can be.
const cellSep = (c) => (c.sep ?? ", ");
const cellString = (c, val) => (Array.isArray(val) ? val.join(cellSep(c)) : val);
function linkedParts(c, val) {
  const out = [];
  val.forEach((part, i) => {
    if (i) out.push(cellSep(c));
    const href = c.link ? optionHref(c.link, part) : null;
    out.push(href ? el("a", { href }, part) : part);
  });
  return out;
}

// What the reader set on a table inside a dropdown (search, sort, quick filter), kept while the page is
// open: going from the 2027 class to the 2026 one keeps "SEC", sorted as it was.
const tableStates = new Map();
function renderTable(v, family) {
  const kept = (family && tableStates.get(family)) || {};
  const state = { q: "", sort: v.sort || null, desc: v.sort_desc !== false, all: !v.page_size, qf: null };
  if (kept.q && v.search) state.q = kept.q;
  if (kept.sort && v.columns.some((c) => c.key === kept.sort)) Object.assign(state, { sort: kept.sort, desc: kept.desc });
  if (v.quick_filters && v.quick_filters.values.includes(kept.qf)) state.qf = kept.qf;
  const max = {};
  for (const c of v.columns) {
    if (c.bar) max[c.key] = Math.max(...v.rows.map((r) => (typeof r[c.key] === "number" ? Math.abs(r[c.key]) : 0)), 1e-9);
  }
  const heatCols = v.columns.filter((c) => c.heat);
  const heatMax = Math.max(1e-9, ...v.rows.flatMap((r) => heatCols.map((c) => (typeof r[c.key] === "number" ? r[c.key] : 0))));
  const numeric = (c) => c.fmt !== "text";
  // the column that stays put when the table scrolls sideways: an explicit `sticky` column, else
  // the first linked one (team names), else the first text column
  const stickKey = (v.columns.find((c) => c.sticky) || v.columns.find((c) => c.link) || v.columns.find((c) => !numeric(c)) || {}).key;
  const wrap = el("div", { class: "table-wrap" });
  const search = v.search ? el("input", { class: "search", type: "search", placeholder: "Search…", "aria-label": `Search ${v.title}`, value: kept.typed && state.q ? kept.typed : null,
    oninput: (e) => { state.q = e.target.value.trim().toLowerCase(); draw(); } }) : null;
  const more = el("button", { class: "ss-btn more", onclick: () => { state.all = true; draw(); } });

  // Columns menu: the reader picks which columns to show (remembered per table in this browser);
  // columns marked `hidden` start off. The name column that stays put can't be hidden.
  // (a table in a dropdown shares one choice between the options; it used to be one per option)
  const colsKey = `ballmonitor:cols:${current.model}:${family || v.id}`;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(colsKey) || localStorage.getItem(`ballmonitor:cols:${current.model}:${v.id}`) || "null"); } catch { /* private mode */ }
  state.hide = new Set(Array.isArray(saved) ? saved.filter((k) => k !== stickKey) : v.columns.filter((c) => c.hidden).map((c) => c.key));
  const shownCols = () => v.columns.filter((c) => !state.hide.has(c.key));
  const chooser = v.columns.length >= 4 ? el("details", { class: "col-chooser" },
    el("summary", {}, "Columns"),
    el("div", { class: "col-list" }, v.columns.map((c) => el("label", {},
      el("input", { type: "checkbox", ...(state.hide.has(c.key) ? {} : { checked: "" }), ...(c.key === stickKey ? { disabled: "" } : {}),
        onchange: (e) => {
          if (e.target.checked) state.hide.delete(c.key); else state.hide.add(c.key);
          try { localStorage.setItem(colsKey, JSON.stringify([...state.hide])); } catch { /* private mode */ }
          draw();
        } }), ` ${c.label}`)))) : null;

  // Quick filters (views.table quick_filters): "All" and one button per value of one column.
  const qf = v.quick_filters;
  const qfButtons = qf ? [null, ...qf.values].map((value) => el("button", { type: "button", class: "ss-btn small",
    "aria-pressed": String(value === state.qf), "data-value": value ?? "",
    onclick: (e) => {
      state.qf = value;
      for (const b of e.currentTarget.parentNode.querySelectorAll("button")) b.setAttribute("aria-pressed", String(b === e.currentTarget));
      draw();
    } }, value === null ? "All" : value)) : null;
  const quick = qf ? el("div", { class: "quick-filters", role: "group", "aria-label": `Show only one ${qf.label || (v.columns.find((c) => c.key === qf.key) || {}).label || qf.key}` }, qfButtons) : null;

  function rows() {
    let rs = v.rows;
    if (state.qf !== null) rs = rs.filter((r) => String(r[qf.key] ?? "") === state.qf);
    if (state.q) rs = rs.filter((r) => v.columns.some((c) => String(cellString(c, r[c.key]) ?? "").toLowerCase().includes(state.q)));
    if (state.sort) {
      const k = state.sort, dir = state.desc ? -1 : 1;
      const col = v.columns.find((c) => c.key === k) || {};
      rs = [...rs].sort((a, b) => {
        const x = cellString(col, a[k]), y = cellString(col, b[k]);
        if (x === y) return 0;
        if (x === null || x === undefined || x === "") return 1;
        if (y === null || y === undefined || y === "") return -1;
        return compareValues(x, y) * dir;
      });
    }
    return rs;
  }

  function draw() {
    if (family) tableStates.set(family, { q: state.q, typed: search?.value, sort: state.sort, desc: state.desc, qf: state.qf });
    const rs = rows();
    const shown = state.all || state.q || state.qf !== null ? rs : rs.slice(0, v.page_size);
    // each header is a button (keyboard and screen readers can sort); aria-sort says which is sorted
    const head = el("tr", {}, shownCols().map((c) => el("th", {
      class: [numeric(c) ? "num" : "", c.key === stickKey ? "stick" : "", state.sort === c.key ? (state.desc ? "sorted desc" : "sorted asc") : ""].join(" ").trim() || null,
      scope: "col",
      "aria-sort": state.sort === c.key ? (state.desc ? "descending" : "ascending") : null,
    }, el("button", { type: "button", class: "sort", title: `Sort by ${c.label}`,
      onclick: () => {
        if (state.sort === c.key) state.desc = !state.desc;
        else { state.sort = c.key; state.desc = (numeric(c) || recordColumn(v.rows, c.key)) && !c.low_first; }
        draw();
        wrap.querySelector(`th[aria-sort] button`)?.focus();
      } }, c.label))));
    const body = shown.map((r) => el("tr", {}, shownCols().map((c) => {
      const val = r[c.key];
      const text = Array.isArray(val) ? val.join(cellSep(c)) : fmt(val, c.fmt, c.decimals);
      const align = c.align || (numeric(c) ? "num" : "");
      if (c.bar && typeof val === "number") {
        const w = Math.max(0, Math.min(100, (Math.abs(val) / max[c.key]) * 100));
        return el("td", { class: `${align} barcell` }, el("span", { class: "cellbar", style: `width:${w}%` }), el("span", { class: "cellval" }, text));
      }
      if (c.heat && typeof val === "number" && val > 0) {
        const a = Math.round(Math.min(1, val / heatMax) * 80);
        return el("td", { class: `${align} heat${a > 42 ? " dark" : ""}`, style: `background: color-mix(in srgb, var(--ss-accent) ${a}%, transparent)` }, text);
      }
      const href = c.link && text && !Array.isArray(val) ? optionHref(c.link, val) : null;
      const out = c.url && text && /^https:\/\//.test(r[c.url] || "") ? r[c.url] : null;   // an outside page (new tab)
      const content = Array.isArray(val) ? linkedParts(c, val) : href ? el("a", { href }, text)
        : out ? el("a", { href: out, target: "_blank", rel: "noopener", title: "Opens in a new tab" }, text) : text;
      return el("td", { class: [align, text.length > 36 ? "long" : "", c.key === stickKey ? "stick" : ""].join(" ").trim() || null }, content);
    })));
    wrap.replaceChildren(el("table", {}, el("thead", {}, head), el("tbody", {}, body)));
    const hidden = rs.length - shown.length;
    more.textContent = `Show all ${rs.length}`;
    more.hidden = hidden <= 0;
    if ((state.q || state.qf !== null) && !rs.length) wrap.append(el("p", { class: "note" }, "No matches."));
  }
  draw();
  return el("div", {}, (quick || search || chooser) ? el("div", { class: "table-tools" }, quick, search, chooser) : null, wrap, more);
}

// ── apps: interactive tools (static/apps/<name>.js, views.app) ─────────────────
// A lightweight tool that computes in the browser: a copy of its model's formulas, checked against
// the Python model by a test. Its script loads the first time it's shown.
const appScripts = {};
function loadApp(name) {
  const version = (siteData && siteData.assets && siteData.assets[`apps/${name}.js`]) || "";
  return appScripts[name] = appScripts[name] || new Promise((resolve, reject) => {
    const s = el("script", { src: `/static/apps/${name}.js${version ? `?v=${version}` : ""}`, defer: "" });
    s.onload = () => (window.BM_APPS && window.BM_APPS[name] ? resolve(window.BM_APPS[name]) : reject(new Error(`no app ${name}`)));
    s.onerror = () => { delete appScripts[name]; reject(new Error(`could not load the ${name} app`)); };
    document.head.append(s);
  });
}

function renderApp(v) {
  const host = el("div", { class: `app app-${v.app}` }, el("p", { class: "loading" }, "Loading…"));
  loadApp(v.app).then((app) => app.mount(host, v.data, { el, svg, fmt, renderLine })).catch((e) => {
    host.replaceChildren(el("p", {}, "This part of the page didn't load. Try again in a moment."));
    console.error(e);
  });
  return host;
}

// ── horizontal bars ───────────────────────────────────────────────────────────
function renderBars(v) {
  const max = Math.max(...v.items.map((i) => Math.abs(i.value)), 1e-9);
  return el("div", { class: "bars" }, v.items.map((i) =>
    el("div", { class: "barrow" },
      el("span", { class: "barlabel" }, i.label, i.sub ? el("small", {}, ` ${i.sub}`) : null),
      el("span", { class: "bartrack" }, el("span", { class: "barfill", style: `width:${(Math.abs(i.value) / max) * 100}%` })),
      el("span", { class: "barval" }, fmt(i.value, v.fmt, v.decimals)))));
}

// ── bracket (views.bracket): one column per round, scrolling sideways on a phone ──
// web/pages.py writes the same markup into the page before this script runs (bracket_html).
function renderBracket(v) {
  const name = (t) => {
    const href = v.link ? optionHref(v.link, t.name) : null;
    return href ? el("a", { href }, t.name) : t.name;
  };
  const side = (t, won) => el("li", { class: `bk-team${won ? " won" : ""}` },
    el("span", { class: "bk-seed" }, t.seed ?? ""),
    el("span", { class: "bk-name" }, name(t)),
    el("span", { class: "bk-p" }, typeof t.p === "number" ? fmt(t.p, "pct") : ""));
  // the champion (if given) sits under the last round's game
  const rounds = v.rounds.map((rd, r) => el("div", { class: "bk-round" },
    el("h4", { class: "bk-round-name", ...viewSrc(`${v.id}.rounds`) }, rd.name),
    el("div", { class: "bk-games" }, rd.games.map((g) => el("div", { class: "bk-game" },
      el("ul", {}, g.teams.map((t, i) => side(t, g.winner === i))),
      g.where ? el("p", { class: "bk-where" }, g.where) : null)),
      v.champion && r === v.rounds.length - 1 ? el("p", { class: "bk-champ" }, el("span", {}, "Champion"), name({ name: v.champion })) : null)));
  return el("div", { class: "bracket", tabindex: "0", role: "group", "aria-label": v.title }, rounds);
}

// ── line chart ────────────────────────────────────────────────────────────────
const COLORS = ["var(--c1)", "var(--c2)", "var(--c3)", "var(--c4)", "var(--c5)", "var(--c6)"];

function niceTicks(lo, hi, n = 5) {
  const span = hi - lo || 1;
  const step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || step0;
  const out = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi + 1e-9; t += step) out.push(+t.toFixed(10));
  return out;
}

function timeTicks(lo, hi) {
  const steps = [15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const step = steps.find((s) => (hi - lo) / s <= 6) || 3600;
  const out = [];
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) out.push(t);
  return out;
}

function renderLine(v) {
  const W = 720, H = 340, L = 64, R = 16, T = 14, B = 46;
  const all = v.series.flatMap((s) => [...s.points, ...(s.band || []).flatMap((b) => [[b[0], b[1]], [b[0], b[2]]])]);
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  let y0 = v.y_min ?? Math.min(...ys), y1 = v.y_max ?? Math.max(...ys);
  if (v.y_min === undefined && v.y_max === undefined) { const pad = (y1 - y0) * 0.06 || 1; y0 -= pad; y1 += pad; }
  if (x1 === x0) x1 = x0 + 1;
  const X = (x) => L + ((x - x0) / (x1 - x0)) * (W - L - R);
  const Y = (y) => T + (v.y_reverse ? (y - y0) / (y1 - y0) : 1 - (y - y0) / (y1 - y0)) * (H - T - B);
  const yt = v.y_fmt === "time" ? timeTicks(y0, y1) : niceTicks(y0, y1);
  const xt = v.x_fmt === "time" ? timeTicks(x0, x1) : niceTicks(x0, x1, 6);
  const g = svg("svg", { viewBox: `0 0 ${W} ${H}`, class: "chart", role: "img", "aria-label": v.title });
  for (const t of yt) {
    g.append(svg("line", { x1: L, x2: W - R, y1: Y(t), y2: Y(t), class: "grid" }));
    g.append(svg("text", { x: L - 8, y: Y(t) + 4, class: "tick", "text-anchor": "end" }, fmt(t, v.y_fmt, v.y_fmt === "pct" ? 0 : undefined, false)));
  }
  if (v.x_ticks) {
    for (const [t, label] of v.x_ticks) {
      g.append(svg("line", { x1: X(t), x2: X(t), y1: T, y2: H - B, class: "grid" }));
      // a label at either edge of the plot lines up with the edge instead of running off it
      const anchor = X(t) > W - R - 30 ? "end" : X(t) < L + 30 ? "start" : "middle";
      g.append(svg("text", { x: X(t), y: H - B + 18, class: "tick", "text-anchor": anchor }, label));
    }
  } else {
    for (const t of xt) {
      g.append(svg("text", { x: X(t), y: H - B + 18, class: "tick", "text-anchor": "middle" }, fmt(t, v.x_fmt, v.x_fmt === "number" ? (Number.isInteger(t) ? 0 : 1) : undefined)));
    }
  }
  if (v.x_label) g.append(svg("text", { x: (L + W - R) / 2, y: H - 6, class: "axis", "text-anchor": "middle" }, v.x_label));
  if (v.y_label) g.append(svg("text", { x: 14, y: (T + H - B) / 2, class: "axis", "text-anchor": "middle", transform: `rotate(-90 14 ${(T + H - B) / 2})` }, v.y_label));
  v.series.forEach((s, i) => {
    const color = COLORS[i % COLORS.length];
    if (s.band && s.band.length) {
      const up = s.band.map((b) => `${X(b[0])},${Y(b[2])}`), down = [...s.band].reverse().map((b) => `${X(b[0])},${Y(b[1])}`);
      g.append(svg("polygon", { points: [...up, ...down].join(" "), fill: color, opacity: 0.15 }));
    }
    const d = s.points.map((p, j) => `${j ? "L" : "M"}${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join("");
    g.append(svg("path", { d, fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round" }));
  });
  for (const m of v.markers || []) {
    const c = svg("circle", { cx: X(m.x), cy: Y(m.y), r: 4.5, class: "marker" });
    c.append(svg("title", {}, m.label));
    g.append(c);
  }
  const legend = v.series.length > 1 ? el("div", { class: "legend" }, v.series.map((s, i) =>
    el("span", {}, el("i", { style: `background:${COLORS[i % COLORS.length]}` }), s.name))) : null;
  return el("div", {}, legend, el("div", { class: "chart-wrap" }, g));
}

// ── picker (dropdown that swaps groups of views) ──────────────────────────────
function renderPicker(v, cls) {
  const body = el("div", { class: "picked" });
  const select = el("select", { "aria-label": v.label, onchange: (e) => show(+e.target.value, true) },
    v.options.map((o, i) => el("option", { value: i }, o.label)));
  // `remember`: put this option in the address bar (/<model>/<picker>/<slug>/) so it can be shared.
  // A big page's options carry `src` instead of views (builder.split_options): fetched when shown.
  let findInput = null;
  let tabName = null;   // the tab last picked (options with `tabs`): kept when the option changes
  // An option with `tabs` shows one of its views at a time, picked with a row of tabs.
  function tabbed(o) {
    const panel = el("div", { class: "tab-panel", role: "tabpanel", id: `tabs-${v.id}` });
    const start = Math.max(0, o.tabs.indexOf(tabName));
    const buttons = o.tabs.map((name, k) => el("button", { type: "button", class: "ss-btn small", role: "tab",
      "aria-controls": `tabs-${v.id}`, ...viewSrc(`${o.views[k].id}.tab`),
      onclick: () => { tabName = name; pick(k); },
      // the usual keys of a row of tabs: Tab goes in and out of it, the arrows move along it
      onkeydown: (e) => {
        const to = { ArrowRight: k + 1, ArrowLeft: k - 1, Home: 0, End: o.tabs.length - 1 }[e.key];
        if (to === undefined) return;
        e.preventDefault();
        const b = buttons[(to + buttons.length) % buttons.length];
        b.click(); b.focus();
      } }, name));
    function pick(k) {
      buttons.forEach((b, j) => { b.setAttribute("aria-selected", String(j === k)); b.tabIndex = j === k ? 0 : -1; });
      panel.setAttribute("aria-label", o.tabs[k]);
      panel.replaceChildren(renderView(o.views[k], cls, true, `${v.id}/${o.tabs[k]}`));
    }
    pick(start);
    return [el("div", { class: "tabs", role: "tablist", "aria-label": v.title }, buttons), panel];
  }
  async function show(i, remember) {
    select.value = String(i);
    // the name is in the dropdown now: don't leave old typing in the find box (unless it's being typed
    // in: a whole name switches as it's typed, and "Georgia" may be on its way to "Georgia Tech")
    if (findInput && document.activeElement !== findInput) findInput.value = "";
    const o = v.options[i];
    if (o.src && !o.views.length) {
      // the option on screen stays, dimmed, until the next one is here (the page doesn't jump)
      if (body.childElementCount && !body.querySelector(":scope > .loading")) body.setAttribute("aria-busy", "true");
      else body.replaceChildren(el("p", { class: "loading" }, "Loading…"));
      try {
        o.views = (await getJSON(o.src)).views;
      } catch (e) {
        console.error(e);
        if (select.value !== String(i)) return;
        body.removeAttribute("aria-busy");
        body.replaceChildren(el("p", {}, "This part of the page didn't load. "),
          el("button", { type: "button", class: "ss-btn small", onclick: () => { shown = show(i, remember); } }, "Try again"));
        return;
      }
      if (select.value !== String(i)) return;   // another option was picked meanwhile
    }
    body.removeAttribute("aria-busy");
    body.replaceChildren(...(o.tabs && o.tabs.length === o.views.length ? tabbed(o)
      : o.views.map((w, k) => renderView(w, cls, true, `${v.id}/${k}`))));
    if (remember && current.model) {
      const path = `/${current.model}/${v.id}/${o.slug || slugify(o.label)}/`;
      history.replaceState(history.state, "", path);
      setHead(`${o.label}: ${current.title}`, o.intro || current.summary, path);
    }
  }
  const fromAddress = pending && pending.id === v.id ? v.options.findIndex((o) => (o.slug || slugify(o.label)) === pending.slug) : -1;
  let shown = show(fromAddress >= 0 ? fromAddress : v.default || 0);   // settled when that option is on screen
  const slugOf = (o) => o.slug || slugify(o.label);
  current.pickers[v.id] = {
    // show the option with this slug; `remember` puts it in the address bar, `scroll` brings the picker into view
    go(slug, { scroll = false, remember = false } = {}) {
      const i = v.options.findIndex((o) => slugOf(o) === slug);
      if (i >= 0 && (remember || String(i) !== select.value)) shown = show(i, remember);
      if (scroll) document.getElementById(`v-${v.id}`)?.scrollIntoView({ block: "start" });
    },
    ready: () => shown,
    option: () => v.options[+select.value],
    slug: () => slugOf(v.options[+select.value]),
  };
  // Long lists also get a type-to-find box (matches anywhere in the option's name).
  let find = null;
  if (v.options.length > 12 && v.find !== false) {
    const listId = `dl-${v.id}`;
    find = el("span", { class: "pick-find" },
      findInput = el("input", { class: "search", type: "search", list: listId, placeholder: `Find a ${v.label.toLowerCase()}…`,
        "aria-label": `Find a ${v.label.toLowerCase()}`,
        // switch only on a whole name (typed, or picked from the list) or on Enter (the first
        // name containing what was typed), not on every letter
        oninput: (e) => {
          const q = e.target.value.trim().toLowerCase();
          const i = v.options.findIndex((o) => o.label.toLowerCase() === q);
          if (q && i >= 0 && String(i) !== select.value) show(i, true);
        },
        onkeydown: (e) => {
          if (e.key !== "Enter") return;
          const q = e.target.value.trim().toLowerCase();
          // best match: the name starts with it, then a word in it does, then it's anywhere in the name
          const names = v.options.map((o) => o.label.toLowerCase());
          const i = !q ? -1 : [(n) => n.startsWith(q), (n) => n.split(/[\s(-]+/).some((w) => w.startsWith(q)), (n) => n.includes(q)]
            .map((test) => names.findIndex(test)).find((k) => k >= 0) ?? -1;
          if (i >= 0) { e.preventDefault(); e.target.value = ""; show(i, true); }
        } }),
      el("datalist", { id: listId }, v.options.map((o) => el("option", { value: o.label }))));
  }
  return el("section", { class: `ss-cell ${cls} view view-picker`, id: `v-${v.id}` },
    el("h2", { class: "ss-band", ...viewSrc(`${v.id}.title`) }, v.title),
    el("div", { class: "pick-row" }, el("label", { class: "pick" }, `${v.label}: `, select), find, copyLink(() => {
      const o = v.options[+select.value];
      return `${location.origin}/${current.model}/${v.id}/${o.slug || slugify(o.label)}/`;
    })),
    body);
}

// "Copy link": the address already names the picked option (/<model>/<picker>/<slug>/).
function copyLink(url) {
  const btn = el("button", { class: "ss-btn copy-link", type: "button", onclick: async () => {
    const href = url();
    try {
      await navigator.clipboard.writeText(href);
      window.ssToast ? ssToast("Link copied") : (btn.textContent = "Link copied");
    } catch {
      window.prompt("Copy this link:", href);
    }
  } }, "Copy link");
  return btn;
}

// ── live data tables (web/tables.toml) at /tables/<id>/: queries go to a tabdn table server ──
// The embed script comes from the server itself (one per server address), so the table always
// matches the server's version. Nothing is computed here: the server filters and sorts.
const embedScripts = {};
function loadEmbed(server) {
  const src = `${server}web/vendor/tabview-embed.js`;
  return embedScripts[src] = embedScripts[src] || new Promise((resolve, reject) => {
    const s = el("script", { src, defer: "" });
    s.onload = () => (window.Tabview ? resolve(window.Tabview) : reject(new Error("no Tabview in the script")));
    s.onerror = () => { delete embedScripts[src]; reject(new Error(`could not load ${src}`)); };
    document.head.append(s);
  });
}

const TABLE_HIDE = ["compiled", "helper", "computed", "stats", "group", "variables", "cards"];
// A Try button may also bring named formulas (`defs`), added columns (`computed`) and, with
// `variables = true`, the variables box where the visitor edits those formulas (web/tables.toml).
function exampleExtras(x, t) {
  if (!x.defs && !x.computed) return {};
  // added columns join the columns shown (by formula, as tabview's `show` names them)
  const added = (Array.isArray(x.computed) ? x.computed : []).map((c) => c.formula).filter(Boolean);
  return { defs: x.defs || {}, computed: x.computed || "", hide: TABLE_HIDE.filter((p) => !(x.variables && p === "variables")),
    ...(t.options.show ? { show: [...t.options.show, ...added] } : {}) };
}

async function renderDataTable(id) {
  const mine = drawing;
  const site = await getJSON("/data/site.json");
  if (mine !== drawing) return;
  // /tables/ alone (the template's own address, e.g. in Claude UI's Editor) shows the first table
  const t = (site.tables || []).find((x) => x.id === id) || (id ? null : (site.tables || [])[0]);
  current = { model: null, pickers: {} };
  if (!t) return notFound("That table isn't on the site.");
  if (!(await ensurePage("tables"))) return;
  setHead(t.title, t.summary, `/tables/${t.id}/`);
  const cls = cellClass(t.sport);
  const host = el("div", { class: "live-table" }, el("p", { class: "loading" }, "Loading the table…"));
  let shownTable = null;
  const show = async (options) => {
    try {
      const Tabview = await loadEmbed(t.server);
      try { shownTable?.destroy?.(); } catch { /* an older embed */ }
      // fans get the filter (its numbers draggable), the Try buttons, sorting, the column list, downloads
      // and the full page button; adding columns, variables, stats, groups and cards stay on tabdn.com.
      // `labels` and `timing` need tabview 2026-11-10 or later, `variables`/`cards` 2026-11-22 (an older
      // embed ignores them).
      shownTable = Tabview.mount(host, { server: t.server, backend: t.backend, theme: "light", timing: false,
        hide: TABLE_HIDE, ...t.options, ...options });
      // the "Loading" line holds the table's room (site.css) until its first rows are in
      let tries = 0;
      const timer = setInterval(() => {
        if (!host.shadowRoot?.querySelector("tbody tr") && ++tries < 50) return;
        clearInterval(timer);
        host.querySelector(":scope > .loading")?.remove();
      }, 200);
    } catch (e) {
      host.replaceChildren(el("p", {}, "The table server isn't responding right now. Please try again in a bit."));
      console.error(e);
    }
  };
  // The Try button whose filter and sort are on screen is pressed (aria-pressed); the table's own
  // filter and sort (t.options) count as the one that matches them. Typing a filter un-presses it.
  const sameSort = (a, b) => (a || null) === (b || null) || (a && b && a.column === b.column && !!a.desc === !!b.desc);
  const press = (btn) => { for (const b of examples?.querySelectorAll("button") || []) b.setAttribute("aria-pressed", String(b === btn)); };
  const examples = t.examples.length ? el("div", { class: "examples" },
    el("span", { class: "small" }, "Try: "),
    ...t.examples.map((x) => el("button", { class: "ss-btn small", type: "button",
      "aria-pressed": String((x.filter || "") === (t.options.filter || "") && sameSort(x.sort, t.options.sort)),
      onclick: (e) => { press(e.currentTarget); show({ filter: x.filter || "", sort: x.sort || null, ...exampleExtras(x, t) }); } }, x.label))) : null;
  host.addEventListener("input", () => press(null));
  // the name a filter uses, then the header it has on the page and what it means
  const labels = t.labels || {};
  // how to use the names, with the first Try example's filter (web/pages.py writes the same line)
  const sample = (t.examples.find((x) => x.filter) || {}).filter;
  const key = Object.keys(t.columns).length ? el("details", { class: "column-key" },
    el("summary", {}, "What the columns mean"),
    el("p", { class: "key-hint" }, sample ? `Type a filter with these short names, like ${sample}.` : "Type a filter with these short names."),
    el("dl", {}, ...Object.entries(t.columns).flatMap(([k, v]) => [el("dt", {}, k),
      el("dd", {}, labels[k] && labels[k].toLowerCase() !== k ? `${labels[k]}: ${v}` : v)]))) : null;
  fillSlot("table",
    cell(`${cls} page-head`,
      el("a", { class: "back", href: "/" }, "← Home"),
      el("div", { class: "ss-kicker" }, `${t.sport ? t.sport + " · " : ""}Data table`),
      el("h1", { class: "ss-title", ...tableSrc(t, "title") }, t.title),
      el("p", { class: "summary", ...tableSrc(t, "summary") }, t.summary),
      examples, key),
    cell(`${cls} live-cell`, host),
    t.how ? cell(`${cls} how`, el("h2", { class: "ss-band" }, "How this works"), el("p", tableSrc(t, "how"), t.how)) : null);
  renderNav(`tables/${t.id}`);
  window.scrollTo(0, 0);
  show({});
}

// ── baseball charts (charts/: pyslots' form and templates, scripts/sync-charts.sh) ──
// The visitor's formulas fill a Python
// (matplotlib) template, which runs in their browser (Pyodide, loaded from jsDelivr on the first run).
const CHARTS = "/charts/";
let pyslotsScript = null;
function loadPyslots() {
  return pyslotsScript = pyslotsScript || new Promise((resolve, reject) => {
    const s = el("script", { src: `${CHARTS}embed/pyslots-embed.js`, defer: "" });
    s.onload = () => (window.Pyslots ? resolve(window.Pyslots) : reject(new Error("no Pyslots in the script")));
    s.onerror = () => { pyslotsScript = null; reject(new Error("could not load the charts script")); };
    document.head.append(s);
  });
}
const chartSlug = (file) => file.replace(/^charts\//, "").replace(/\.py$/, "");
// Python (Pyodide, from jsDelivr) is loaded once per visit, on the first chart drawn. A visitor who
// hasn't drawn a chart yet gets a "Draw the chart" button instead of a download they didn't ask for;
// once they have (this visit, or before: remembered in this browser), charts draw as soon as they open.
// The form itself is mounted only then: pyslots' embed runs its first chart even with autoRun: false.
const DRAWN_KEY = "ballmonitor:charts:drawn";
let chartDrawn = false;
const drewBefore = () => { try { return localStorage.getItem(DRAWN_KEY) === "1"; } catch { return false; } };

const CHART_SLOTS = new Set([
  "keep", "x", "y", "shade", "x_range", "value", "marker", "bins", "score", "how_many",
  "age", "per_age", "fewest", "group", "per_year", "second", "weight", "cells",
  "title", "x_label", "y_label",
]);
function chartUrlFormulas() {
  const out = {};
  for (const [k, v] of new URLSearchParams(location.search)) if (CHART_SLOTS.has(k)) out[k] = v;
  return out;
}
function chartShareUrl(t, mounted) {
  const url = new URL(`/charts/${t.id}/`, location.origin);
  const base = t.formulas || {};
  if (mounted && mounted.formulas) {
    const names = mounted.prepared?.slots ? mounted.prepared.slots.map((s) => s.name) : Object.keys(mounted.formulas);
    for (const k of names) {
      const v = mounted.formulas[k];
      if (v !== undefined && v !== base[k]) url.searchParams.set(k, v);
    }
  } else {
    for (const [k, v] of Object.entries(chartUrlFormulas())) if (v !== base[k]) url.searchParams.set(k, v);
  }
  return url.href;
}

const CHART_DATA = {
  batting: {
    hint: "Click any stat to insert it into the active formula box. Combine stats with + - * / ^, min(a, b), max(a, b), and filters like year >= 1990 and AB >= 500.",
    cols: [
      ["AB", "At-bats (every row has 400+)"], ["H", "Hits"], ["2B", "Doubles"], ["3B", "Triples"],
      ["HR", "Home runs"], ["R", "Runs scored"], ["RBI", "Runs batted in"], ["BB", "Walks"],
      ["SO", "Strikeouts"], ["SB", "Stolen bases"], ["CS", "Caught stealing (complete since 1951)"],
      ["HBP", "Hit by pitch"], ["SF", "Sacrifice flies (tracked since 1954)"], ["G", "Games played"],
      ["year", "Season (1871–2026)"], ["year - born", "Player's age that season"],
      ["league", 'League ("AL", "NL", …)'], ["team", 'Team code ("NYA", "LAN", …)'],
    ],
  },
  pitching: {
    hint: "Click any stat or formula to insert it. Pitching innings are stored in outs (IPouts), so innings pitched is IPouts / 3 and per-9-inning rates multiply by 27 / IPouts.",
    cols: [
      ["IPouts", "Outs pitched (every row has 300+, or 100+ innings)"],
      ["IPouts / 3", "Innings pitched"], ["27 ER / IPouts", "ERA (earned runs per 9 innings)"],
      ["27 SO / IPouts", "Strikeouts per 9 innings"], ["3 (BB + H) / IPouts", "WHIP (walks + hits per inning)"],
      ["ER", "Earned runs allowed"], ["SO", "Strikeouts"], ["BB", "Walks allowed"],
      ["H", "Hits allowed"], ["HR", "Home runs allowed"], ["W", "Wins"], ["L", "Losses"],
      ["G", "Games pitched"], ["GS", "Games started"], ["SV", "Saves"],
      ["year", "Season (1871–2026)"], ["year - born", "Pitcher's age that season"],
      ["league", 'League ("AL", "NL", …)'], ["team", 'Team code ("NYA", "LAN", …)'],
    ],
  },
  teams: {
    hint: "Click any stat to insert it. Yearly line formulas combine all kept teams in each season with sum(...), mean(...), or max(...), like 1000 sum(HR) / sum(AB).",
    cols: [
      ["AB", "Team at-bats"], ["R", "Team runs scored"], ["H", "Team hits"],
      ["2B", "Team doubles"], ["3B", "Team triples"], ["HR", "Team home runs"],
      ["BB", "Team walks"], ["SO", "Team strikeouts"], ["SB", "Team stolen bases (since 1886)"],
      ["CS", "Team caught stealing"], ["HBP", "Team hit by pitch"], ["SF", "Team sacrifice flies (since 1954)"],
      ["year", "Season (1871–2026)"], ["league", 'League ("AL", "NL", …)'], ["team", 'Team code ("NYA", "BOS", …)'],
    ],
  },
};

function chartColumnKey(t, host) {
  const kind = t.template.includes("pitchers") ? "pitching" : t.template.includes("trend") ? "teams" : "batting";
  const info = CHART_DATA[kind];
  let activeInput = null;
  host.addEventListener("focusin", (e) => {
    if (e.target.tagName === "INPUT" && !e.target.placeholder) activeInput = e.target;
  });
  const insert = (code) => {
    const input = (activeInput && host.contains(activeInput) ? activeInput : null)
      || host.querySelector("input:not([placeholder])");
    if (!input) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    const before = input.value.slice(0, start), after = input.value.slice(end);
    const padL = before && /[A-Za-z0-9_)"']$/.test(before) ? " " : "";
    const padR = after && /^[A-Za-z0-9_("']/.test(after) ? " " : "";
    const chunk = `${padL}${code}${padR}`;
    input.value = before + chunk + after;
    const caret = before.length + chunk.length;
    input.focus();
    input.setSelectionRange(caret, caret);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return el("details", { class: "column-key chart-columns" },
    el("summary", {}, "Stats you can use in formulas"),
    el("p", { class: "key-hint" }, info.hint),
    el("dl", {}, ...info.cols.flatMap(([k, v]) => [
      el("dt", {}, el("button", { type: "button", class: "stat-chip", onclick: () => insert(k) }, k)),
      el("dd", {}, v),
    ])));
}

// The buttons under a chart: Reset formulas (mount the form again with the chart's starting
// formulas), Copy link (including any edited formulas) and Download PNG (the picture pyslots drew,
// an <img> in its .pse-out). All work from outside the form, so charts/ stays an untouched copy.
function chartTools(host, t, resetFormulas, getMounted) {
  const note = el("p", { class: "chart-first", role: "status" }, chartDrawn ? null : "Loading Python for your first chart (takes a few seconds)…");
  note.hidden = chartDrawn;
  const reset = el("button", { type: "button", class: "ss-btn small", onclick: () => resetFormulas() }, "Reset formulas");
  const share = copyLink(() => chartShareUrl(t, getMounted()));
  const download = el("a", { class: "ss-btn small", download: `${t.id}.png`, "aria-disabled": "true", href: null }, "Download PNG");
  const watch = () => {
    const pre = host.querySelector(".pse-out pre");
    if (pre && pre.textContent.startsWith("chart.png: ")) {
      pre.textContent = pre.textContent.slice("chart.png: ".length)
        .replace(/\b(\d{4,})(?= (?:of|seasons)\b)/g, (n) => Number(n).toLocaleString("en-US"));
    }
    const img = host.querySelector(".pse-out img");
    const ready = img && img.src && !host.querySelector(".pse-out.stale");
    if (img && !chartDrawn) {
      chartDrawn = true;
      try { localStorage.setItem(DRAWN_KEY, "1"); } catch { /* private mode */ }
    }
    if (img) note.hidden = true;
    if (ready) { download.href = img.src; download.removeAttribute("aria-disabled"); }
    else { download.removeAttribute("href"); download.setAttribute("aria-disabled", "true"); }
  };
  new MutationObserver(watch).observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ["src", "class"] });
  return { note, bar: el("div", { class: "chart-tools" }, reset, share, download) };
}

const chartPicture = (t) => el("img", { class: "chart-preview", src: t.preview, alt: t.title, width: 960, height: 720 });
let chartNav = 0;
// The charts come from web/charts.toml (data/site.json): a name, an intro and starting formulas for
// one of the templates. An old address naming a template (/charts/scatter/) opens its first chart.
async function renderCharts(slug) {
  const nav = ++chartNav;
  const wasCharts = app.dataset.page === "charts";
  const site = await getJSON("/data/site.json");
  if (nav !== chartNav) return;
  const charts = site.charts || [];
  current = { model: null, pickers: {} };
  const t = charts.find((x) => x.id === slug) || charts.find((x) => chartSlug(x.template) === slug) || charts[0];
  if (!t) return notFound("There are no charts yet.");
  if (!(await ensurePage("charts")) || nav !== chartNav) return;
  // the page's title, summary and "How this works" are in web/site/charts/index.html
  const pageTitle = app.querySelector("h1")?.textContent.trim() || "Baseball charts";
  const pageSummary = app.querySelector(".summary")?.textContent.trim() || t.intro;
  setHead(slug ? `${t.title}: ${pageTitle}` : pageTitle, slug ? t.intro : pageSummary, slug ? `/charts/${t.id}/` : "/charts/");
  const groups = {};
  for (const x of charts) (groups[x.group] = groups[x.group] || []).push(x);
  const host = el("div", { class: "live-chart" }, el("p", { class: "loading" }, "Loading the chart…"));
  let Pyslots = null, mounted = null;
  const saveData = !!(navigator.connection && navigator.connection.saveData);
  const mount = async (useQuery = true) => {
    const oldImg = host.querySelector(".pse-out img");
    if (oldImg && oldImg.src.startsWith("blob:")) URL.revokeObjectURL(oldImg.src);
    const formulas = useQuery ? { ...(t.formulas || {}), ...chartUrlFormulas() } : { ...(t.formulas || {}) };
    mounted = await Pyslots.mount(host, { site: new URL(CHARTS, location.href).href, template: t.template, title: t.title, formulas });
  };
  const resetFormulas = () => {
    if (location.search) { history.replaceState(history.state, "", location.pathname); routedPath = location.pathname; }
    if (Pyslots) mount(false).catch((e) => console.error(e));
  };
  const tools = chartTools(host, t, resetFormulas, () => mounted);
  const columns = chartColumnKey(t, host);
  const draw = async () => {
    tools.note.hidden = chartDrawn;
    tools.bar.hidden = false;
    host.replaceChildren(el("p", { class: "loading" }, "Loading the chart…"));
    try {
      Pyslots = await loadPyslots();
      if (nav !== chartNav) return;
      await mount(true);
    } catch (e) {
      if (nav !== chartNav) return;
      tools.note.hidden = true;
      host.replaceChildren(el("p", {}, "Couldn't load the chart right now. Please try again in a bit."));
      console.error(e);
    }
  };
  // The chart as a ready-made picture (scripts/chart-previews.mjs), on screen until Python has drawn the
  // real one; not for a link that carries its own formulas, whose chart it isn't.
  const picture = t.preview && !Object.keys(chartUrlFormulas()).length ? chartPicture(t) : null;
  if (picture) {
    const drawn = new MutationObserver(() => { if (host.querySelector(".pse-out img")) { picture.remove(); drawn.disconnect(); } });
    drawn.observe(host, { childList: true, subtree: true });
  }
  // readers in data-saver mode always press the button themselves
  const atOnce = (chartDrawn || drewBefore()) && !saveData;
  if (!atOnce) {
    tools.note.hidden = tools.bar.hidden = true;
    host.replaceChildren(el("div", { class: "chart-ask" },
      el("button", { type: "button", class: "ss-btn", onclick: draw }, picture ? "Edit this chart" : "Draw the chart"),
      el("span", { class: "small" }, `${picture ? "Change any of its formulas. " : ""}Your first chart loads Python in your browser (a few seconds). After that, charts draw automatically.`)));
  }
  fillSlot("chart-picks",
    ...Object.entries(groups).map(([g, xs]) => el("div", { class: "chart-group" },
      el("span", { class: "chart-group-name" }, g),
      el("div", { class: "chart-group-buttons" }, ...xs.map((x) => el("a", { class: "ss-btn small", href: `/charts/${x.id}/`, ...chartSrc(x, "title"),
        ...(x === t ? { "aria-current": "page" } : {}) }, x.title))))));
  fillSlot("chart",
    el("h2", { class: "ss-band", ...chartSrc(t, "title") }, t.title),
    el("p", { class: "chart-intro", ...chartSrc(t, "intro") }, t.intro),
    tools.note, picture, host, tools.bar, columns);
  renderNav("charts");
  if (!wasCharts || !slug) window.scrollTo(0, 0);
  if (atOnce) await draw();
}

// ── page head: title, description and canonical address follow the page shown ──
// The home page's description, as written in its own file (web/site/index.html): the one in this
// document if the visit started at home, else read from the home page when it's fetched (ensurePage).
const metaDescription = (doc) => doc.querySelector('meta[name="description"]')?.getAttribute("content") || "";
let homeDescription = app.dataset.page === "" && !app.hasAttribute("data-static") ? metaDescription(document) : "";
function setHead(title, description, path) {
  const full = title === "Ball Monitor" ? title : `${title} · Ball Monitor`;
  document.title = full;
  const url = `${location.origin}${path}`;
  const set = (sel, attr, value) => { const n = document.querySelector(sel); if (n && value) n.setAttribute(attr, value); };
  set('meta[name="description"]', "content", description || homeDescription);
  set('meta[property="og:description"]', "content", description || homeDescription);
  set('meta[property="og:title"]', "content", full);
  set('link[rel="canonical"]', "href", url);
  set('meta[property="og:url"]', "content", url);
}

function notFound(message) {
  setHead("Page not found", null, location.pathname);
  drawWhole(cell("ss-p2", el("h2", { class: "ss-band" }, "Page not found"),
    el("p", {}, `${message} `, el("a", { href: "/" }, "See everything"))));
}

function failed(e) {
  drawWhole(cell("ss-p2", el("h2", { class: "ss-band" }, "Something went wrong"),
    el("p", {}, `This page didn't load (${e.message}). Try again in a moment, or `, el("a", { href: "/" }, "go to the home page"), ".")));
  console.error(e);
}

// ── routing: / (home), /<page>/[<picker>/<option>/], /tables/<id>/, /charts/[<id>/] ──
// The text pages (/about/ ...) are plain HTML: <main data-static> is left as it is.
const parts = (path) => path.split("/").filter(Boolean).map(decodeURIComponent);

let routedPath = null;   // the address last drawn (a change of only the # part draws nothing)
function route() {
  const mine = ++drawing;
  routedPath = location.pathname + location.search;
  hideMaps(false);   // a map opened over the page doesn't stay over the next one
  const p = parts(location.pathname);
  if (p[p.length - 1] === "index.html") p.pop();
  if (app.hasAttribute("data-static")) { renderNav(p.join("/")).catch(() => {}); return; }
  if (p[0] === "charts") return renderCharts(p[1] || "").catch(failed);
  if (p[0] === "tables") return renderDataTable(p[1] || "").catch(failed);
  if (!p.length) current = { model: null, pickers: {} };
  // /<page>/map/<slug>/: the page, with that map open over it (openMapHere)
  if (p.length === 3 && p[1] === "map") {
    return renderModel(p[0], null).then(() => {
      if (mine !== drawing || openMapHere() || !current.model) return;
      history.replaceState(null, "", `/${current.model}/`);   // no such map (any more): the page itself
      routedPath = location.pathname + location.search;
    }).catch(failed);
  }
  return (p.length ? renderModel(p[0], p.length >= 3 ? { id: p[1], slug: p[2] } : null) : renderHome()).then(toHash).catch(failed);
}
// An address with a # part (/ncaaf_recruiting/#maps): the tables drawn above it moved it, and drawing
// scrolled to the top, so go to it now.
function toHash() {
  let target = null;
  try { target = location.hash.length > 1 ? document.getElementById(decodeURIComponent(location.hash.slice(1))) : null; } catch (e) { /* not a name */ }
  if (target && app.contains(target)) target.scrollIntoView();
}

// Links to pages this script draws are followed without reloading; the rest (games, text pages,
// the editor, other sites) load normally.
function drawnHere(url) {
  if (url.origin !== location.origin || url.hash) return false;
  const p = parts(url.pathname);
  if (!p.length) return true;
  if (p[0] === "charts" || p[0] === "tables") return true;
  return siteData ? siteData.models.some((m) => m.name === p[0]) || p[0] in (siteData.redirects || {}) : false;
}

document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = e.target.closest("a[href]");
  if (!a || a.target || a.hasAttribute("download") || app.hasAttribute("data-static")) return;
  if (EDITOR) return;   // in Claude UI's Editor every page loads from its own file
  const url = new URL(a.href, location.href);
  if (!drawnHere(url)) return;
  e.preventDefault();
  const keepScroll = parts(location.pathname)[0] === "charts" && parts(url.pathname)[0] === "charts" && parts(url.pathname).length > 1;
  if (url.pathname + url.search !== location.pathname + location.search) {
    // remember where this page was scrolled and what its pickers showed, for Back (samePage)
    history.replaceState({ ...(history.state || {}), scroll: window.scrollY, picks: shownPicks() }, "");
    history.pushState(null, "", url.pathname + url.search);
  }
  focusAfter(route(), keepScroll);
});

// An open Columns menu closes on a click outside it, or on Escape (focus goes back to its button).
document.addEventListener("click", (e) => {
  for (const d of document.querySelectorAll("details.col-chooser[open]")) if (!d.contains(e.target)) d.open = false;
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  for (const d of document.querySelectorAll("details.col-chooser[open]")) {
    d.open = false;
    if (d.contains(document.activeElement)) d.querySelector("summary")?.focus();
  }
});

// ── map cards (web/site/ncaaf_recruiting/index.html): a card's picture and button (a.map-open, links
// to the map's own page) open that page over this one: a layer with a bar (the card's title, Save
// image, Copy link or Share, Close) and the map in an iframe, made the first time and kept, so a map
// reopens as the visitor left it. An open map has its own address, /<page>/map/<slug>/ (slug = the
// card's id without "map-"; the build writes a page there with the map's picture as its link
// preview, pages.map_pages), so a shared link opens the map and Back closes it.
// The map pages are this site's own files, so the layer can add to them: map-full.css (on a wide
// screen: the map on the right, the rest in a column on the left) and Escape to close.
const MAP_CSS = "/static/map-full.css" + (document.currentScript ? new URL(document.currentScript.src, location.href).search : "");
const mapLayers = new Map();   // card id -> its layer
let headUnderMap = null;
const mapSlug = (path) => { const p = parts(path); return p.length === 3 && p[1] === "map" ? p[2] : null; };
const mapCard = (slug) => { const c = slug && document.getElementById(`map-${slug}`); return c && c.querySelector("a.map-open") ? c : null; };
const mapTitle = (card) => (card.querySelector(".ss-band")?.textContent || "Map").trim();
const mapAddress = (card) => `/${app.dataset.page}/map/${card.id.replace(/^map-/, "")}/`;
function mapLayer(card, state) {
  if (mapLayers.has(card.id)) return mapLayers.get(card.id);
  const title = mapTitle(card);
  // a shared link's choices (?sel-a=Texas&sel-b=Oklahoma) go to the map page after "#" (its lib/state.js)
  const inner = el("iframe", { src: card.querySelector("a.map-open").getAttribute("href") + (state ? `#${state}` : ""), title: `${title} (interactive map)` });
  const loading = el("p", { class: "map-loading", role: "status" }, "Loading the map…");
  inner.addEventListener("load", () => {
    loading.remove();
    try {
      const d = inner.contentDocument;
      d.head.append(Object.assign(d.createElement("link"), { rel: "stylesheet", href: MAP_CSS }));
      // the map's shape (width / height), which map-full.css fits to the window
      for (const cv of d.querySelectorAll("body > [data-embed] .cv-wrap canvas")) cv.style.setProperty("--shape", String(cv.width / cv.height));
      d.addEventListener("keydown", (e) => { if (e.key === "Escape" && !closeImageEditor(layer)) closeMap(); });
    } catch (err) { console.error(err); }
  });
  // the address of the map as it is now: the map's own address + what was chosen on it
  const url = () => location.origin + mapAddress(card) + mapState(inner);
  // a phone's own share sheet where there is one; elsewhere the link is copied
  const sheet = !!navigator.share && matchMedia("(pointer: coarse)").matches;
  const layer = el("div", { class: "map-full", role: "dialog", "aria-modal": "true", "aria-label": title, hidden: "" },
    el("div", { class: "map-bar" }, el("b", { class: "map-name" }, title),
      el("button", { class: "ss-btn map-image", type: "button", onclick: () =>
        // (a map still loading has nothing to draw yet: the editor opens when it has)
        mapReady(inner).then(() => { if (!layer.hidden && !layer.querySelector(".img-editor")) openImageEditor(card, inner, layer); }).catch(mapFailed) }, "Save image"),
      sheet ? el("button", { class: "ss-btn", type: "button", onclick: () => shareMap(card, inner, url()).catch(mapFailed) }, "Share")
        : el("button", { class: "ss-btn", type: "button", onclick: () => copyMapLink(url()) }, "Copy link"),
      el("button", { class: "ss-btn map-close", type: "button", onclick: () => closeMap() }, "Close ✕")),
    loading, inner);
  document.body.append(layer);
  mapLayers.set(card.id, layer);
  return layer;
}
// "?sel-a=Texas&..." for what is chosen on a map (its page keeps that after "#"; "" = as it opens)
function mapState(inner) {
  try { const h = inner.contentWindow.location.hash; return h.length > 1 ? `?${h.slice(1)}` : ""; } catch (e) { return ""; }
}
function openMap(card, push) {
  hideMaps(false);
  const layer = mapLayer(card, push ? "" : location.search.slice(1));
  layer.hidden = false;
  document.documentElement.classList.add("map-open");
  // the page under the map is out of reach of Tab and screen readers while it is open
  for (const n of document.body.children) if (n !== layer && !n.classList.contains("ss-toasts") && n.tagName !== "SCRIPT") n.inert = true;
  if (push) {
    // the head of the address being left, put back when Back returns to it
    headUnderMap = { path: location.pathname, title: document.title.replace(/ · Ball Monitor$/, ""), description: metaDescription(document) };
    history.replaceState({ ...(history.state || {}), scroll: window.scrollY, picks: shownPicks() }, "");
    history.pushState({ bmMap: card.id }, "", mapAddress(card) + mapState(layer.querySelector("iframe")));   // a map opened before is as it was left
  }
  setHead(`${mapTitle(card)}: ${current.title || ""}`, card.querySelector("p")?.textContent.replace(/\s+/g, " ").trim(), location.pathname);
  // search engines keep the page, not this copy of it with a map open (as in the built page, pages.shell)
  document.querySelector('link[rel="canonical"]')?.setAttribute("href", `${location.origin}/${app.dataset.page}/`);
  layer.querySelector(".map-close").focus();
}
function hideMaps(focus) {
  for (const [id, layer] of mapLayers) {
    if (layer.hidden) continue;
    closeImageEditor(layer);
    layer.hidden = true;
    if (focus) document.querySelector(`#${CSS.escape(id)} a.ss-btn.map-open`)?.focus({ preventScroll: true });
  }
  document.documentElement.classList.remove("map-open");
  for (const n of document.body.children) n.inert = false;
}
// Close: step back over the entry opening made (popstate below hides the map); a map opened by its
// address has no such entry, so the address becomes the page's own.
function closeMap() {
  if (history.state && history.state.bmMap) { history.back(); return; }
  const card = mapCard(mapSlug(location.pathname));
  hideMaps(true);
  if (!card || !current.model) return;
  history.replaceState(null, "", `/${current.model}/`);
  routedPath = location.pathname + location.search;
  setHead(current.title, current.summary, location.pathname);
  card.scrollIntoView({ block: "center" });
}
// the address on screen is a map's (a shared link, Forward): open that map over the page just drawn.
// "#image" at the end (the blog's "Make an image of this map" link, lib/share.js) opens its image editor too.
function openMapHere() {
  const card = mapCard(mapSlug(location.pathname));
  if (!card) return false;
  openMap(card, false);
  if (location.hash === "#image") {
    history.replaceState(history.state, "", location.pathname + location.search);   // once, not on every Back
    const layer = mapLayers.get(card.id), inner = layer.querySelector("iframe");
    mapReady(inner, 150).then(() => { if (!layer.hidden) openImageEditor(card, inner, layer); }).catch(mapFailed);
  }
  return true;
}
// a map page loaded and drawn with the choices from the address (its first frame recorded)
function mapReady(inner, wait = 0) {
  return new Promise((done) => {
    const drawn = () => {
      const live = mapFrame(inner);
      if (live && live.frame && live.frame.state) setTimeout(done, wait);   // the choices from the address redraw it once more
      else setTimeout(drawn, 100);
    };
    const here = inner.contentDocument;
    if (here && here.readyState === "complete" && inner.contentWindow.BMMapFrame) drawn();
    else if (here && here.readyState === "complete" && here.querySelector("[data-embed]")) done();   // a map page without lib/hidpi.js
    else inner.addEventListener("load", drawn, { once: true });
  });
}
document.addEventListener("click", (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;   // a new tab gets the map's own page
  const a = e.target.closest("a.map-open");
  const card = a && a.closest(".map-card[id]");
  if (!card) return;
  e.preventDefault();
  openMap(card, true);
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !document.documentElement.classList.contains("map-open")) return;
  const layer = document.querySelector(".map-full:not([hidden])");
  if (layer && closeImageEditor(layer)) return;   // the image editor first, then the map
  closeMap();
});
// The open map says what is chosen on it (lib/state.js: {triplelogEmbedState, state}): the address
// on screen follows, so copying it from the address bar gives the map as it is.
window.addEventListener("message", (e) => {
  const d = e.data;
  if (e.origin !== location.origin || !d || typeof d !== "object" || !("triplelogEmbedState" in d) || typeof d.state !== "string") return;
  const card = mapCard(mapSlug(location.pathname));
  const layer = card && mapLayers.get(card.id);
  if (!layer || layer.hidden || layer.querySelector("iframe").contentWindow !== e.source) return;
  const to = mapAddress(card) + (d.state ? `?${d.state}` : "");
  if (to !== location.pathname + location.search) history.replaceState(history.state, "", to);
});
// after the page's own popstate handler (which puts the page back as it was): the map follows the address
window.addEventListener("popstate", () => setTimeout(() => {
  if (openMapHere()) return;
  const was = document.documentElement.classList.contains("map-open");
  hideMaps(true);
  if (was && headUnderMap && headUnderMap.path === location.pathname) setHead(headUnderMap.title, headUnderMap.description, location.pathname);
}, 0));

function mapFailed(e) {
  if (e && e.name === "AbortError") return;   // the visitor closed the share sheet
  console.error(e);
  window.ssToast?.("That didn't work. Try again.", { error: true });
}
async function copyMapLink(url) {
  try { await navigator.clipboard.writeText(url); window.ssToast?.("Link copied"); }
  catch (e) { window.prompt("Copy this link:", url); }
}
// "Share" on a phone: the system share sheet with the link and the picture as last set in the image editor
async function shareMap(card, inner, url) {
  const data = { title: `${mapTitle(card)} · Ball Monitor`, url };
  try {
    const file = new File([await mapImageBlob(card, inner, imageOptions(card, inner))], `ballmonitor-${card.id.replace(/^map-/, "")}.png`, { type: "image/png" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) data.files = [file];
  } catch (e) { console.error(e); }   // the link alone is still worth sharing
  await navigator.share(data);
}

// What the visitor chose on a map page, in the page's order: the program(s), the pressed buttons,
// the sliders (e.g. "Alabama · Share of blue-chips"). For the picture's second line.
function mapChoices(embed) {
  const out = [];
  const shown = (n) => n.getClientRects().length > 0;
  for (const n of embed.querySelectorAll("select, input[type=text], input:not([type]), input[type=search], input[type=range], button[aria-pressed=true]")) {
    if (n.closest(".cv-wrap") || !shown(n)) continue;
    let text = "";
    if (n.tagName === "SELECT") text = n.selectedOptions[0]?.textContent || "";
    if (/\(published view\)/.test(text)) continue;   // "As the buttons say (published view)": means nothing under a picture
    else if (n.type === "range") text = (n.id && embed.querySelector(`label[for="${CSS.escape(n.id)}"]`)?.textContent) || n.getAttribute("aria-valuetext") || "";
    else if (n.tagName === "INPUT") text = n.value;
    else if (/\b(t?chip)\b/.test(n.className) && !/^data-c?multi$/.test([...n.attributes].map((a) => a.name).find((k) => /multi/.test(k)) || "")) text = n.textContent;
    text = text.replace(/\s+/g, " ").trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}
// A map page's legend (words and small colour squares) as pieces to draw: [{text} | {color}].
function mapLegend(embed) {
  const leg = [...embed.children].find((n) => /\b(legend-row|leg)\b/.test(n.className) && n.getClientRects().length);
  const out = [];
  const walk = (n) => {
    if (n.nodeType === 3) { if (n.textContent.trim()) out.push({ text: n.textContent.replace(/\s+/g, " ") }); return; }
    if (n.nodeType !== 1 || !n.getClientRects().length) return;
    const st = n.ownerDocument.defaultView.getComputedStyle(n);
    const r = n.getBoundingClientRect();
    if (!n.textContent.trim() && r.width <= 40 && r.height <= 24 && st.backgroundColor !== "rgba(0, 0, 0, 0)") { out.push({ color: st.backgroundColor }); return; }
    if (st.display !== "inline" && out.length) out.push({ gap: true });
    for (const k of n.childNodes) walk(k);
  };
  if (leg) for (const k of leg.childNodes) walk(k);
  return out;
}
// ── the image editor ("Save image") ───────────────────────────────────────────
// A panel over the open map: the picture on one side, what goes in it on the other (size, title, a line
// under it, a note, legend, credit, each label on the map shown, hidden or renamed, colours swapped,
// background). The map is drawn again from what it last drew (recruiting-maps/lib/hidpi.js,
// window.BMMapFrame in the map's page), so it is sharp at any size and every change is exact. The
// choices are kept per map while the page is open (labels by their text, so they survive a new view).
const IMAGE_SIZES = { fit: ["Fit the map (1200 wide)", 1200, 0], wide: ["Wide 1200 × 675", 1200, 675],
  square: ["Square 1080 × 1080", 1080, 1080], tall: ["Tall 1080 × 1350", 1080, 1350] };
const imageChoices = new Map();   // card id -> the editor's choices
function imageOptions(card, inner) {
  let o = imageChoices.get(card.id);
  if (!o) {
    o = { size: "fit", showTitle: true, title: mapTitle(card), showSub: true, sub: null, note: "", legend: true, credit: true,
      labels: true, hide: {}, rename: {}, colors: {}, bg: "#ffffff",
      scale: { on: false, type: "linear", start: null, mid: null, end: null, useMid: null } };   // colours filled in from the map
    imageChoices.set(card.id, o);
  }
  const embed = inner.contentDocument?.querySelector("body > [data-embed]");
  o.autoSub = embed ? mapChoices(embed).join("  ·  ") : "";   // follows the map's choices until typed over
  return o;
}
function mapFrame(inner) {
  const w = inner.contentWindow, cv = inner.contentDocument?.querySelector("body > [data-embed] .cv-wrap canvas");
  return w && w.BMMapFrame && cv ? { api: w.BMMapFrame, frame: w.BMMapFrame.frame(cv), canvas: cv, doc: inner.contentDocument, scale: w.BMMapScale || null } : null;
}

// A custom colour scale for a heatmap's picture: the map (window.BMMapScale in its page) gives the number behind each
// cell's colour; this turns numbers into colours. Types: linear, log (for numbers above 0; across 0, a signed log), or
// equal-count bins (quintiles, deciles). With a middle colour, it sits at the map's "no difference" value (1 for a
// ratio, 0 for a change) when the numbers span it, else halfway. fn.legend: what the picture's legend needs.
const SCALE_TYPES = { linear: "Linear", log: "Logarithmic", q5: "Quintiles (5 equal groups)", q10: "Deciles (10 equal groups)" };
function makeColorScale(info, sc) {
  const vals = info.values.slice().sort((a, b) => a - b), n = vals.length, lo = vals[0], hi = vals[n - 1];
  const rgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
  const A = rgb(sc.start), M = rgb(sc.mid), B = rgb(sc.end);
  const mix = (p, q, t) => `rgb(${p.map((c, k) => Math.round(c + (q[k] - c) * t)).join(",")})`;
  const colorAt = (t) => { t = Math.max(0, Math.min(1, t)); return sc.useMid ? (t < 0.5 ? mix(A, M, t * 2) : mix(M, B, (t - 0.5) * 2)) : mix(A, B, t); };
  const bins = sc.type === "q10" ? 10 : sc.type === "q5" ? 5 : 0;
  let tOf, mid = null;
  if (bins) {
    const rank = (v) => { let a = 0, b = n; while (a < b) { const m = (a + b) >> 1; if (vals[m] < v) a = m + 1; else b = m; } return a; };
    tOf = (v) => Math.min(bins - 1, Math.floor(bins * rank(v) / n)) / (bins - 1);
  } else {
    const T = sc.type === "log" ? (lo > 0 ? Math.log : (v) => Math.sign(v) * Math.log1p(Math.abs(v))) : (v) => v;
    const tl = T(lo), th = T(hi);
    mid = sc.useMid && info.neutral !== null && lo < info.neutral && info.neutral < hi ? info.neutral : null;
    const tm = mid === null ? null : T(mid);
    tOf = (v) => { const x = T(v);
      if (tm !== null) return x < tm ? 0.5 * (x - tl) / (tm - tl) : 0.5 + 0.5 * (x - tm) / (th - tm);
      return th > tl ? (x - tl) / (th - tl) : 0.5; };
  }
  const fn = (v) => colorAt(tOf(v));
  fn.legend = { lo, hi, mid, bins, colorAt, tOf, edges: bins ? [...Array(bins + 1).keys()].map((k) => vals[Math.min(n - 1, Math.floor(k * n / bins))]) : null };
  return fn;
}
const fmtNum = (v) => Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : Math.abs(v) >= 10 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
let editorCleanup = null;           // undoes what the open image editor did to the map on screen
function openImageEditor(card, inner, layer) {
  const o = imageOptions(card, inner);
  const live = mapFrame(inner);
  const frame = live && live.frame && live.frame.state ? live : null;   // null: the map as a picture, no label or colour changes
  layer.querySelector(".img-editor")?.remove();
  const preview = el("canvas", { class: "img-preview", role: "img", "aria-label": "The picture as it will be saved" });
  let queued = false;
  const redraw = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(async () => {
      queued = false;
      try {
        const c = await composeMapImage(card, inner, o, frame);
        preview.width = c.width; preview.height = c.height;
        preview.getContext("2d").drawImage(c, 0, 0);
      } catch (e) { console.error(e); }
    });
  };
  const field = (label, ...kids) => el("label", { class: "img-field" }, el("span", {}, label), ...kids);
  const check = (key, label) => el("label", { class: "img-check" },
    el("input", { type: "checkbox", ...(o[key] ? { checked: "" } : {}), onchange: (e) => { o[key] = e.target.checked; redraw(); } }), label);
  const text = (key, placeholder, multi) => {
    const n = el(multi ? "textarea" : "input", { ...(multi ? { rows: 2 } : { type: "text" }), placeholder,
      oninput: (e) => { o[key] = e.target.value; redraw(); } });
    n.value = o[key] ?? "";   // the property: a <textarea> has no value attribute (its note came back empty)
    return n;
  };
  const size = el("select", { onchange: (e) => { o.size = e.target.value; redraw(); } },
    Object.entries(IMAGE_SIZES).map(([k, [name]]) => el("option", { value: k, ...(k === o.size ? { selected: "" } : {}) }, name)));
  const sub = el("input", { type: "text", value: o.sub ?? o.autoSub, oninput: (e) => { o.sub = e.target.value; redraw(); } });
  for (const n of [size]) n.value = o.size;
  const groups = [
    el("fieldset", {}, el("legend", {}, "Picture"),
      field("Size", size),
      field("Background", el("input", { type: "color", value: o.bg, oninput: (e) => { o.bg = e.target.value; redraw(); } }))),
    el("fieldset", {}, el("legend", {}, "Words"),
      check("showTitle", "Title"), text("title", "Title"),
      check("showSub", "Line under it (what the map shows)"), sub,
      field("Note (optional)", text("note", "A sentence of your own", true)),
      check("legend", "Legend"),
      check("credit", "Ball Monitor and the map's address")),
  ];
  if (frame) {
    const texts = frame.api.texts(frame.frame);
    const colorInputs = [];      // every colour picker, so one colour changed in one place shows everywhere
    const colorInput = (hex, label) => {
      const n = el("input", { type: "color", value: o.colors[hex] || hex, title: label, "aria-label": label,
        oninput: (e) => { o.colors[hex] = e.target.value; colorInputs.forEach(([h, x]) => { if (h === hex && x !== e.target) x.value = e.target.value; }); redraw(); } });
      colorInputs.push([hex, n]);
      return n;
    };
    const labelRows = texts.map((t) => el("div", { class: "img-label" },
      el("input", { type: "checkbox", "aria-label": `Show ${t.text}`, ...(o.hide[t.text] ? {} : { checked: "" }),
        onchange: (e) => { if (e.target.checked) delete o.hide[t.text]; else o.hide[t.text] = true; redraw(); } }),
      el("input", { type: "text", value: o.rename[t.text] ?? t.text, "aria-label": `Text for ${t.text}`,
        oninput: (e) => { if (e.target.value === t.text) delete o.rename[t.text]; else o.rename[t.text] = e.target.value; redraw(); } }),
      t.color ? colorInput(t.color, `Color of ${t.text}`) : el("span", { class: "img-nocolor" })));
    if (texts.length) {
      groups.push(el("fieldset", {}, el("legend", {}, "Labels on the map"),
        check("labels", "Show labels"),
        el("p", { class: "img-hint" }, "Untick one to leave it out, type over its words, or change the color of what it names."),
        el("div", { class: "img-labels" }, labelRows)));
    }
    const named = new Set(texts.map((t) => t.color).filter(Boolean));
    const colors = frame.api.colors(frame.frame).filter((c) => !named.has(c.color)).slice(0, 16);
    const swatches = colors.map((c) => colorInput(c.color, `Color ${c.color}`));
    const colourSet = el("fieldset", {}, el("legend", {}, "Colors"),
      el("p", { class: "img-hint" }, "The map's other most used colors. Pick one to change it everywhere it appears, legend included."),
      el("div", { class: "img-swatches" }, swatches),
      el("button", { type: "button", class: "ss-btn small", onclick: () => {
        o.colors = {}; colorInputs.forEach(([h, x]) => { x.value = h; }); redraw();
      } }, "Reset colors"));
    groups.push(colourSet);
    // a heatmap: its own colour scale (the map says which number each colour stands for)
    const info = frame.scale && frame.scale.info();
    if (info) {
      const sc = o.scale, div = info.neutral !== null;
      if (!sc.start) Object.assign(sc, div ? { start: "#8c510a", mid: "#f5f3ec", end: "#01665e", useMid: true } : { start: "#fff5eb", mid: "#fd8d3c", end: "#7f2704", useMid: false });
      const apply = () => {
        frame.scale.set(sc.on ? makeColorScale(frame.scale.info(), sc) : null);
        frame.frame = frame.api.frame(frame.canvas);           // the map redrew: draw the picture from the new frame
        colourSet.hidden = sc.on;
        redraw();
      };
      const pickC = (key, label) => el("label", { class: "img-check" }, el("input", { type: "color", value: sc[key], "aria-label": label,
        oninput: (e) => { sc[key] = e.target.value; if (sc.on) apply(); } }), label);
      groups.push(el("fieldset", {}, el("legend", {}, "Color scale"),
        el("p", { class: "img-hint" }, `${info.label}: ${fmtNum(Math.min(...info.values))} to ${fmtNum(Math.max(...info.values))}.`),
        el("label", { class: "img-check" }, el("input", { type: "checkbox", ...(sc.on ? { checked: "" } : {}),
          onchange: (e) => { sc.on = e.target.checked; apply(); } }), "Use my own color scale"),
        el("div", { class: "img-scale-colors" }, pickC("start", "Low"),
          el("label", { class: "img-check" }, el("input", { type: "checkbox", ...(sc.useMid ? { checked: "" } : {}), "aria-label": "Use a middle color",
            onchange: (e) => { sc.useMid = e.target.checked; if (sc.on) apply(); } }),
            el("input", { type: "color", value: sc.mid, "aria-label": "Middle", oninput: (e) => { sc.mid = e.target.value; if (sc.on) apply(); } }), "Middle"),
          pickC("end", "High")),
        field("Spread the colors", el("select", { onchange: (e) => { sc.type = e.target.value; if (sc.on) apply(); } },
          Object.entries(SCALE_TYPES).map(([k, name]) => el("option", { value: k, ...(k === sc.type ? { selected: "" } : {}) }, name)))),
        el("p", { class: "img-hint" }, div ? `The middle color sits at ${fmtNum(info.neutral)} (no difference) on the linear and log scales.`
          : "Equal groups give each color the same number of areas; linear and log follow the numbers.")));
      if (sc.on) apply();
      editorCleanup = () => frame.scale.set(null);           // the map on screen goes back to its own colours
    }
  }
  const fileName = `ballmonitor-${card.id.replace(/^map-/, "")}.png`;
  const blob = () => mapImageBlob(card, inner, o, frame);
  const canCopy = !!(navigator.clipboard && window.ClipboardItem);
  const canShare = !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File([""], "x.png", { type: "image/png" })] }));
  const editor = el("div", { class: "img-editor", role: "group", "aria-label": "Save the map as a picture" },
    el("div", { class: "map-bar" }, el("b", { class: "map-name" }, `Picture: ${mapTitle(card)}`),
      el("button", { class: "ss-btn", type: "button", onclick: async () => {
        try {
          const b = await blob();
          const a = el("a", { href: URL.createObjectURL(b), download: fileName });
          document.body.append(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(a.href), 10000);
          window.ssToast?.("Image saved");
        } catch (e) { mapFailed(e); }
      } }, "Download"),
      canCopy ? el("button", { class: "ss-btn", type: "button", onclick: async () => {
        try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob() })]); window.ssToast?.("Image copied"); }
        catch (e) { mapFailed(e); }
      } }, "Copy image") : null,
      canShare ? el("button", { class: "ss-btn", type: "button", onclick: async () => {
        try { await navigator.share({ title: `${mapTitle(card)} · Ball Monitor`, files: [new File([await blob()], fileName, { type: "image/png" })] }); }
        catch (e) { mapFailed(e); }
      } }, "Share") : null,
      el("button", { class: "ss-btn img-close", type: "button", onclick: () => closeImageEditor(layer) }, "Back to the map")),
    el("div", { class: "img-body" },
      el("form", { class: "img-controls", onsubmit: (e) => e.preventDefault() }, groups),
      el("div", { class: "img-stage" }, preview)));
  layer.append(editor);
  editor.querySelector(".img-close").focus();
  redraw();
}
function closeImageEditor(layer) {
  const ed = layer.querySelector(".img-editor");
  if (!ed) return false;
  if (editorCleanup) { try { editorCleanup(); } catch (e) { console.error(e); } editorCleanup = null; }
  ed.remove();
  layer.querySelector(".map-image")?.focus();
  return true;
}

// The picture: the map under its title, the line under it and a note, then its legend and the credit.
// `frame` (from mapFrame): the map drawn again with the label and colour changes, at the picture's own
// size; without it, the map's canvas as it is on screen. Sizes other than "fit" fix the picture's
// width and height and fit the map into what the words leave.
async function composeMapImage(card, inner, o, frame) {
  const embed = inner.contentDocument.querySelector("body > [data-embed]");
  const map = embed && embed.querySelector(".cv-wrap canvas");
  if (!map) throw new Error("the map hasn't loaded");
  const [, W, fixedH] = IMAGE_SIZES[o.size] || IMAGE_SIZES.fit;
  const PAD = Math.round(W * 0.03), HEAD = '"Montserrat", sans-serif', TEXT = '"Open Sans", sans-serif';
  await Promise.all([document.fonts.load(`700 34px ${HEAD}`), document.fonts.load(`20px ${TEXT}`)]).catch(() => {});
  const hexOf = frame ? frame.api.hex : (c) => c;
  const swap = (c) => { const h = hexOf(c); return (h && o.colors[h]) || c; };
  // text colour from the background: dark on light, light on dark
  const bgRGB = [1, 3, 5].map((k) => parseInt((o.bg || "#ffffff").slice(k, k + 2), 16) / 255);
  const dark = 0.2126 * bgRGB[0] + 0.7152 * bgRGB[1] + 0.0722 * bgRGB[2] < 0.5;
  const ink = dark ? "#f4f4f4" : "#111", soft = dark ? "#cfcfcf" : "#444";
  const c = document.createElement("canvas"), g = c.getContext("2d");
  const wrap = (str, font, width) => {   // lines of `str` that fit `width` in `font`
    g.font = font;
    const out = [];
    for (const para of String(str).split(/\n/)) {
      let line = "";
      for (const word of para.split(/\s+/).filter(Boolean)) {
        const t = line ? `${line} ${word}` : word;
        if (g.measureText(t).width > width && line) { out.push(line); line = word; } else line = t;
      }
      if (line) out.push(line);
    }
    return out;
  };
  const inner_w = W - 2 * PAD;
  const titleLines = o.showTitle && o.title.trim() ? wrap(o.title, `700 34px ${HEAD}`, inner_w) : [];
  const subText = o.sub ?? o.autoSub;
  const subLines = o.showSub && subText.trim() ? wrap(subText, `20px ${TEXT}`, inner_w) : [];
  const noteLines = o.note.trim() ? wrap(o.note, `italic 19px ${TEXT}`, inner_w) : [];
  const scaleFn = frame && o.scale && o.scale.on && frame.scale ? makeColorScale(frame.scale.info(), o.scale) : null;
  const legend = o.legend && !scaleFn ? mapLegend(embed) : [];
  // the legend flows in lines of 17px text; measured first, so the picture is as tall as it needs
  const flow = (draw, top) => {
    g.font = `17px ${TEXT}`; g.textBaseline = "middle";
    let x = PAD, y = top + 12, used = false;
    const line = () => { x = PAD; y += 26; };
    for (const piece of legend) {
      if (piece.gap) { if (x > PAD) x += 14; continue; }
      if (piece.color) {
        if (x + 22 > W - PAD) line();
        if (draw) { g.fillStyle = swap(piece.color); g.fillRect(x, y - 8, 16, 16); }
        x += 22; used = true; continue;
      }
      for (const word of piece.text.split(/(?<=\s)/)) {
        const w = g.measureText(word).width;
        if (x + w > W - PAD && x > PAD) line();
        if (draw) { g.fillStyle = soft; g.fillText(word, x, y); }
        x += w; used = used || !!word.trim();
      }
    }
    return used ? y + 14 - top : 0;
  };
  const top = PAD + titleLines.length * 42 + subLines.length * 28 + noteLines.length * 26 + (titleLines.length + subLines.length + noteLines.length ? 14 : 0);
  const legendH = o.legend && scaleFn ? 64 : Math.min(flow(false, 0), 26 * 5);
  // the custom scale's legend: its name, a bar from low to high (or one block per group) and the numbers under it
  const scaleLegend = (top) => {
    const L = scaleFn.legend, barW = Math.min(inner_w, 620), y = top + 26, h = 16, label = frame.scale.info().label;
    g.textBaseline = "alphabetic"; g.fillStyle = soft; g.font = `600 17px ${TEXT}`; g.fillText(label, PAD, top + 16, inner_w);
    if (L.bins) for (let k = 0; k < L.bins; k++) { g.fillStyle = L.colorAt(k / (L.bins - 1)); g.fillRect(PAD + k * barW / L.bins, y, barW / L.bins + 0.5, h); }
    else for (let k = 0; k < 240; k++) { g.fillStyle = L.colorAt(k / 239); g.fillRect(PAD + k * barW / 240, y, barW / 240 + 0.5, h); }
    g.font = `15px ${TEXT}`; g.fillStyle = soft; g.textBaseline = "top";
    const tick = (x, v, align) => { g.textAlign = align; g.fillText(fmtNum(v), x, y + h + 4); };
    if (L.bins) L.edges.forEach((v, k) => { if (k % (L.bins === 10 ? 2 : 1) === 0 || k === L.bins) tick(PAD + k * barW / L.bins, v, k === 0 ? "left" : k === L.bins ? "right" : "center"); });
    else {
      tick(PAD, L.lo, "left"); tick(PAD + barW, L.hi, "right");
      let a = L.lo, b = L.hi;            // the number halfway along the bar (the scale is monotone): bisection
      for (let k = 0; k < 60; k++) { const m = (a + b) / 2; if (L.tOf(m) < 0.5) a = m; else b = m; }
      tick(PAD + 0.5 * barW, L.mid !== null ? L.mid : (a + b) / 2, "center");
    }
    g.textAlign = "left"; g.textBaseline = "alphabetic";
  };
  const foot = o.credit ? 58 : PAD;
  const fw = frame ? frame.frame.width : map.width, fh = frame ? frame.frame.height : map.height;
  let mapW = inner_w, mapH = Math.round(mapW * fh / fw);
  const H = fixedH || top + mapH + (legendH ? 14 + legendH : 0) + foot;
  if (fixedH) {   // fit the map into the room the words leave
    const room = Math.max(80, H - top - (legendH ? 14 + legendH : 0) - foot);
    if (mapH > room) { mapH = room; mapW = Math.round(mapH * fw / fh); }
  }
  const mapX = Math.round((W - mapW) / 2);
  // a fixed size with room to spare: the map and its legend in the middle of it
  const mapTop = top + (fixedH ? Math.max(0, Math.floor((H - top - mapH - (legendH ? 14 + legendH : 0) - foot) / 2)) : 0);
  c.width = W; c.height = H;
  g.fillStyle = o.bg || "#ffffff"; g.fillRect(0, 0, W, H);
  g.textBaseline = "alphabetic";
  let y = PAD;
  g.fillStyle = ink; g.font = `700 34px ${HEAD}`;
  for (const l of titleLines) { y += 36; g.fillText(l, PAD, y); y += 6; }
  g.fillStyle = soft; g.font = `20px ${TEXT}`;
  for (const l of subLines) { y += 24; g.fillText(l, PAD, y); y += 4; }
  g.font = `italic 19px ${TEXT}`;
  for (const l of noteLines) { y += 22; g.fillText(l, PAD, y); y += 4; }
  // the map: drawn again at the picture's size (in the map page's own window), or its canvas as it is
  if (frame) {
    const m = frame.doc.createElement("canvas");
    m.width = mapW; m.height = mapH;
    frame.api.replay(frame.frame, m.getContext("2d"), mapW / fw, { hide: o.hide, rename: o.rename, colors: o.colors, noText: !o.labels });
    g.drawImage(m, mapX, mapTop);
  } else {
    g.imageSmoothingQuality = "high";
    g.drawImage(map, mapX, mapTop, mapW, mapH);
  }
  if (legendH) { g.save(); g.beginPath(); g.rect(0, mapTop + mapH + 14, W, legendH); g.clip(); if (scaleFn) scaleLegend(mapTop + mapH + 14); else flow(true, mapTop + mapH + 14); g.restore(); }
  if (o.credit) {
    g.textBaseline = "alphabetic"; g.fillStyle = ink; g.font = `700 20px ${HEAD}`; g.textAlign = "left";
    g.fillText("Ball Monitor", PAD, H - 24);
    g.fillStyle = soft; g.font = `17px ${TEXT}`; g.textAlign = "right";
    g.fillText(`${location.host}${mapAddress(card)}`.replace(/\/$/, ""), W - PAD, H - 24);
    g.textAlign = "left";
  }
  return c;
}
async function mapImageBlob(card, inner, o, frame = null) {
  let undo = null;
  if (frame === null) {     // outside the editor (the phone's Share): the map redrawn with the editor's scale for the picture
    const live = mapFrame(inner); frame = live && live.frame && live.frame.state ? live : null;
    if (frame && frame.scale && o.scale && o.scale.on && frame.scale.info()) {
      frame.scale.set(makeColorScale(frame.scale.info(), o.scale)); frame.frame = frame.api.frame(frame.canvas);
      undo = () => frame.scale.set(null);
    }
  }
  let c;
  try { c = await composeMapImage(card, inner, o, frame); } finally { if (undo) undo(); }
  return new Promise((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error("no picture"))), "image/png"));
}

// After in-site navigation, move keyboard and screen-reader focus to the new page's heading
// (a picker link focuses the picker instead, which the page scrolls to).
function focusAfter(done, keepScroll) {
  Promise.resolve(done).then(() => {
    const p = parts(location.pathname);
    // /<page>/<picker id>/<option>/: that picker's dropdown (a page can have several pickers)
    const target = p.length >= 3 && !["charts", "tables"].includes(p[0])
      ? app.querySelector(`#v-${CSS.escape(p[1])} select`) : app.querySelector("h1");
    if (!target) return;
    if (target.tagName === "H1") target.setAttribute("tabindex", "-1");
    target.focus({ preventScroll: keepScroll || target.tagName !== "H1" });
  }).catch(() => {});
}

window.addEventListener("popstate", (e) => {
  if (location.pathname + location.search === routedPath) return;   // only the # changed
  if (app.hasAttribute("data-static") || !drawnHere(new URL(location.href))) { location.reload(); return; }
  const p = parts(location.pathname);
  if (p[p.length - 1] === "index.html") p.pop();
  if (samePage(p, e.state)) { drawing++; routedPath = location.pathname + location.search; focusAfter(null, true); return; }
  const saved = e.state;
  focusAfter(Promise.resolve(route()).then(() => {
    if (saved && typeof saved.scroll === "number") window.scrollTo(0, saved.scroll);
  }), !!saved);
});

// An old #/ address (shared before the site used paths): #/data/<id> is now /tables/<id>/.
function fromHash() {
  const m = location.hash.match(/^#\/(.*?)\/?$/);
  if (!m) return false;
  const rest = m[1].replace(/^data\//, "tables/");
  history.replaceState(null, "", rest ? `/${rest}/` : "/");
  return true;
}

// Claude UI's Editor marks every element of the file it shows (data-cui): there, links load pages
// the ordinary way, so what is on screen is always the file being edited.
const EDITOR = !!document.querySelector("[data-cui]");

let siteData = null;
const sitePromise = getJSON("/data/site.json").then((s) => { siteData = s; SPORT_CELL = s.cells || {}; return s; });
getJSON("/data/manifest.json").then((m) => {
  const day = new Date(m.build_time).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  for (const n of document.querySelectorAll(".built")) { n.textContent = `Updated ${day}.`; n.title = m.build_date; }
}).catch(() => {});
if (fromHash() && app.hasAttribute("data-static")) location.reload();
sitePromise.catch(() => {}).finally(route);
