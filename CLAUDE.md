# CLAUDE.md — ballmonitor

A collection of **simple, open, fully-tweakable models** that predict probabilities and
estimates for sports events (college and pro football, baseball, basketball, running races,
awards and polls), plus the sports games on the same site. Split out of `~/Desktop/projects/modelstuff` on
2026-10-30, which keeps the non-sports and retired models. Three promises
drive every decision:

1. **Uniform output.** Every model returns the same `Prediction` object and is rendered by
   the same code, so all outputs look alike (text, markdown, JSON).
2. **Everything is tweakable.** Every weight, constant and swappable formula lives in the
   model's `config.toml`, never hard-coded in Python. Users change them with `--set`,
   variant files, or by editing the config.
3. **Everything is documented.** Every parameter has a description and source; every model
   has a `MODEL.md` with its method, formulas, assumptions and weaknesses; every output
   prints the steps it took, the parameters used, and the key assumptions.

Prefer simple, explainable models over accurate black boxes. If a choice is between a
clever method and one a user can follow and tweak from the docs, choose the latter.

## Layout

```
ballmonitor/
  cli.py                  `ballmonitor` command (list, params, run, compare, backtest, new, serve)
  web/
    server.py             browser UI backend: stdlib http.server + JSON API (127.0.0.1:8765)
    site/                 public page sources: one whole HTML file per page (index.html, <address>/index.html, 404.html)
    static/               site.js/site.css = public page; index.html/app.js/style.css = editor (vanilla JS)
    pages.py, preview.py  build pages from site/; `ballmonitor preview` serves them live (127.0.0.1:8790)
  core/
    config.py             load config.toml → apply variant → apply --set overrides
    params.py             ParamSpec / FormulaSpec / Params (attribute access + p.formula())
    formula.py            safe evaluator for config formulas (AST whitelist, no eval)
    prediction.py         Outcome + Prediction: the ONLY output type
    render.py             ALL output formatting lives here (text / md / json / compare / backtest)
    model.py              BaseModel: predict(), backtest_case(), score(), prediction() helper
    backtest.py           score a model against data/backtest.csv
    registry.py           discover/load models, examples, variants; scaffold new models
    views.py              public-site page format: page/table/col/bar/line/picker + check()
    stats.py, units.py    shared helpers (normal CDF, softmax, fits; time/distance parsing)
  models/
    _template/            copied by `ballmonitor new <name>`
    <name>/
      config.toml         [meta] + [params.*] + [formulas.*]   ← the tweakable surface
      model.py            exactly one BaseModel subclass
      MODEL.md            method, formulas, assumptions, data format, references, changelog
      examples/*.toml     input sets; `default.toml` is used when none is given
      variants/*.toml     named parameter/formula tweaks
      data/backtest.csv   historical cases (optional; columns documented in MODEL.md)
      site.py             optional: `page(model)` (or `pages(model)`) → the public page's pre-generated tables/charts (core/views.py)
      fetch.py            optional: `fetch(model_dir, offline)` downloads/builds data → `ballmonitor fetch <name>`
      research.py         optional: reproducible study → RESEARCH.md (generated, never hand-edited)
      test_model.py       model-specific tests
tests/
  test_core.py            framework tests
  test_contract.py        rules every model must pass (auto-discovers models)
  test_web.py             API tests for the browser UI
ROADMAP.md                planned models and ideas
attic/ballmonitor-2019/   saved code from the 2019 Ball Monitor site (not wired in; see its NOTES.md)
```

## Commands

```bash
python3 -m venv .venv && .venv/bin/pip install -e '.[dev,data,ml,ingest]'   # once (`video` for export-replay)
source .venv/bin/activate

ballmonitor list                                   # models, status, examples, variants
ballmonitor params race_time                       # every param/formula with docs + source
ballmonitor run race_time                          # examples/default.toml
ballmonitor run race_time --example one_race --format md
ballmonitor run race_time --in target=half --set riegel_exponent=1.08
ballmonitor run race_time --set 'formulas.predict=t * (D / d) ** 1.08'
ballmonitor compare race_time --variant curve_v04 --variant pure_riegel [--backtest]
ballmonitor backtest race_time --variant curve_v04 [--data other.csv]
ballmonitor new nfl_win_totals --title "NFL win totals"
ballmonitor serve                                  # browser UI at http://127.0.0.1:8765 (27K game at /27k/)
ballmonitor build-site --out dist                   # static bundle (GitHub Pages); CI runs update-and-build daily
ballmonitor preview [--rebuild]                     # public site from its sources at :8790 (data from dist/)
python -m ballmonitor.web.pages sync                # copy index.html's sidebar/footer/head blocks to every page
ballmonitor views ncaaf_bowls [--out x.json]       # build + check one model's public page
ballmonitor tables [--check]                        # live data tables (web/tables.toml); --check asks their servers
python -m ballmonitor.data_tables.build [--only nfl_qb]  # CSVs for the QB / NBA / WNBA data tables (raw/ + csv/ gitignored; a season still being played is downloaded again)
python -m ballmonitor.data_tables.update_qb [--dry-run | --rollback | --install]  # the live QB table: a macOS job runs it every Wednesday (data_tables/README.md)
node scripts/chart-previews.mjs                     # the baseball charts' pictures: run after changing a chart, its template or its data
ballmonitor update-and-build [--models ncaaf_bowls]  # fetch the models that are due ([fetch]), rebuild the whole site
ballmonitor fetch mlb_bullpen [--offline]          # download/rebuild a model's data
ballmonitor export-replay --game 401858275 --out x.mp4   # cfb_replay → vertical MP4 (needs `pip install -e '.[video]'` + ffmpeg)

pytest                                            # all tests (core + contract + every model)
pytest ballmonitor/models/race_time                # one model
```

## How a model is built (the contract)

- **config.toml**
  - `[meta]`: `title`, `version`, `status` (`stub` | `draft` | `calibrated`), `question`
    (one sentence), `description`, `assumptions` (plain-language list — printed with every run).
  - `[params.<name>]`: `value` (required), `description` (required), `unit`, `source`
    (citation, or "Judgement", or "DRAFT … verify"), `range = [lo, hi]` or `choices = [...]`.
    Range/choices/type are enforced on every override.
  - `[formulas.<name>]`: `expr`, `description`, `variables` (names model.py passes in).
    All numeric params are automatically available in every formula by name.
    A model computed from local, uncommitted data lists it in `[local] requires = [paths]`: its examples are
  skipped where those files are missing (e.g. `open_war`, from the Lahman CSVs).
  Optional `variable_pattern` (a regex): further names the model supplies itself, e.g.
    `HR_1910` for one per decade (`baseball_birthplaces`).
    Allowed syntax: arithmetic, comparisons, `a if c else b`, and the functions in
    `core/formula.py` `FUNCTIONS`. Add a function there if a model genuinely needs one.
  - `[fetch]` (optional, needs `fetch.py`): `auto = true` + `season = ["MM-DD", "MM-DD"]`
    (inclusive, may wrap the new year) makes the scheduled CI build (`update-and-build`) run
    fetch.py inside that window; `hours = [8, 22]` also limits it to those hours, US Eastern (recruiting), and `days = ["Mon", ...]` to those days of the week. Leave it out when fetch.py needs the local `data/raw/` cache
    (CI has none, so it would re-download everything) or the data is historical; those models
    are refreshed by hand (`ballmonitor fetch <name>`) and their built data committed. Or give
    `fetch()` a `scheduled` argument: `update-and-build` passes `scheduled=True` (by hand:
    `fetch --scheduled`) for a light update that starts from the committed data; state it keeps in
    `data/raw/scheduled/` survives between CI runs (actions/cache), options in `[fetch.scheduled]`
    (e.g. `ncaaf_recruiting`).
- **model.py**
  - Read every tunable number from `self.params` (`p.fit_weight`). **No magic numbers.**
    Physical/definitional constants (meters per mile) are fine in `core/units.py`.
  - Where a user might reasonably want a different formula, compute it with
    `p.formula("name", **vars)` instead of Python.
  - Append a readable line to `steps` for each meaningful calculation; include the
    formula expression (`p.expr("name")`) and intermediate values.
  - Return `self.prediction(inputs=..., outcomes=[Outcome(...)], steps=..., interval_level=..., extras=...)`.
    `inputs` is a display dict; `extras` holds machine-readable intermediates for tests.
  - The **first outcome is the primary one** — backtests score it by default.
  - Outcome fields: `estimate` (+ `interval`) for numbers, `probability` for events,
    `fmt` ∈ `number | int | pct | time | currency | points`, `group` for table sections, `note`.
  - Implement `backtest_case(row) -> (inputs, actual)` to enable backtesting. Numeric
    `actual` → error metrics + interval coverage; string `actual` (the label of the outcome
    that happened) → Brier, log loss, top-pick accuracy. Override `score()` for anything else.
  - Monte Carlo models: take `simulations` and `seed` as params and use `random.Random(seed)`
    so runs are reproducible.
- **MODEL.md**: question, inputs table, method (step by step, naming each config formula),
  assumptions & known weaknesses, variants, backtest CSV columns, references, changelog.
- **Tests**: `test_model.py` checks known values (hand-calculated cases), that overrides
  move results the expected direction, and edge cases. `tests/test_contract.py` checks
  documentation, examples and output shape for every model automatically.

## Rules for changes

- **Never format output inside a model.** If the standard layout can't express something,
  extend `Outcome`/`Prediction` and `render.py` so every model benefits. Keep text width at 78.
- Changing a default value or formula in `config.toml` is a model change: bump `meta.version`,
  add a changelog line in `MODEL.md`, and update the param's `source`. Prefer adding a
  **variant** for experiments and only promote it to the default after a backtest.
- `status = "calibrated"` only when `data/backtest.csv` exists and the backtest results are
  summarised in MODEL.md. Uncalibrated models stay `draft`.
- **Data:** raw downloads go in `data/raw/` (gitignored); built, documented CSVs in `data/`. Backtest
  rows must contain only information known at the start (mind publication lags). Evaluations of
  fitted rules must be walk-forward/out-of-sample, report the number of *independent* periods, and
  flag any hindsight benchmark. Defaults chosen from a study cite it in `source`.
- Do not invent data. Example inputs that aren't real must be labelled as placeholders;
  draft parameter values whose source isn't verified must say "DRAFT … verify" in `source`.
- Keep the core stdlib-only. A model may add a dependency only if it's clearly worth it;
  add it to `pyproject.toml` and note it in that model's MODEL.md.
- Model directories are snake_case; the model class is the CamelCase name + `Model`.
- Run `pytest` after any change; the contract tests catch missing docs and output drift.

## Public site (ballmonitor.com)

- Made for fans, not analysts: each model's page is a few **pre-generated** tables/charts from its
  `site.py` (`page(model)` built with `core/views.py`), written to `data/views/<name>.json` by
  `build-site`; `site.js` only displays them (search, sort, "show all", bars, line charts,
  dropdown pickers). Home index: `data/site.json`.
- **Computing in the browser is fine when it's lightweight** (owner's rule, 2026-11-11): small
  formulas, a calculator, filtering a table already on the page. What to avoid is shipping large
  data or large models to the visitor; those stay pre-generated (big tables computed at build time),
  served by a server (the live data tables) or loaded only on demand (the charts' Pyodide).
- **Every page is a real HTML file** in `web/site/` at its own address (`index.html`, `<address>/index.html`
  per forecast page, `charts/`, `tables/` = template of every `/tables/<id>/`, `about/`, `privacy/`, `terms/`,
  `404.html`), editable as it is in Claude UI's Editor (and on the Content page via its claude-ui markers).
  The words are plain HTML in the file (`data-text="title|summary|how"` elements are read into the page's
  JSON for the menu, home cards and link previews); the numbers go in marked elements: `data-slot` (a forecast
  page's `headline` and `views`, home `models`, charts `chart-picks`/`chart`, tables `table`) and
  `<span data-fill="key">` (a value from `page(fill=...)` inside a sentence). The `shell:head`, `shell:sidebar`
  and `shell:footer` blocks are the same on every page; the build takes them from `index.html`
  (`python -m ballmonitor.web.pages sync` copies them to the other files). A new forecast page needs its
  file (copy another page's; `tests/test_contract.py` and the build check it).
- **Addresses are real paths** (`/ncaaf_bowls/`, `/ncaaf_bowls/team/georgia/`, `/tables/<id>/`,
  `/charts/<id>/`, `/about/`), not `#/` routes, so search engines see every page: `build_pages`
  (`web/pages.py`) writes each address from its source file (a forecast page's file also at each of its
  options, the charts file at every chart) with its own title, description, canonical and share tags and
  the slots already filled with the page's words and links; `site.js` then fills the slots with the full
  tables and charts, leaving the authored HTML alone, and follows links between pages without reloading
  (fetches the new page and swaps its `<main>` in; not inside Claude UI's Editor, where pages load normally).
  Old `#/` links are turned into paths on arrival; `REDIRECTS` get stub pages. `sitemap.xml` lists every
  address. Page addresses may not use the site's own first parts (`pages.RESERVED`).
- **Interactive tools (`views.app`)**: a page can include a lightweight tool that computes in the browser. A view
  `V.app(id, title, name, data)` is drawn by `web/static/apps/<name>.js` (`window.BM_APPS[name].mount`),
  loaded the first time it's shown and versioned by content hash (`assets` in data/site.json). An app
  must be a faithful copy of its model's formulas, fed the model's parameters through `data` at build
  time, with a test that runs it under node against the Python model (`tests/test_race_calc.py` for
  the race time calculator; `tests/test_<model>_app.py` for the progress pages). The progress pages
  (`progress_tracker`, `lichess_rating`, `running_progress`, `strength_progress`, `weight_loss`) keep the
  visitor's log only in localStorage (`bm.log.<model>.v1`: `{model, version, updated, settings, entries}`,
  JSON/CSV export and import) — the format a future upload-for-training feature will accept. A model change that breaks the copy fails that test.
- **Page weight:** a page whose JSON is over 150 KB (`builder.SPLIT_BYTES`) has each top-level picker
  option's views written to `data/views/<address>/<picker>/<slug>.json` (`src` on the option); `site.js`
  fetches one when it's shown. `builder.load_page` reads a split page back whole (tests).
- **Loading without jumps** (2026-12-21): each built page preloads the data files `site.js` asks for first
  (`pages.first_data`: site.json, the page's JSON and the options its dropdowns open on); the cells written before
  the script runs are `prewritten` and keep a screen's height (`site.css`), and a dropdown keeps the last option on
  screen, dimmed, while the next one loads. A table inside a dropdown keeps its search, sort, quick filter and columns
  from one option to the next (`tableStates`, by "<picker>/<tab>"). Card headings are `<h2 class="ss-band">`. Until the
  web fonts arrive the text is in Arial scaled to their widths (`fonts.css`, the "Fallback" faces), so rows don't rewrap.
  27K's `index.html` (source and `dist/`) holds the top of its menu, on screen while the game loads; preloading its ~50
  modules was measured (2026-12-21) and only delayed that.
- **Data files for an app:** a site.py may define `files(model) -> {relative path: bytes}`; the build writes them to
  `data/files/<model>/` and the page's app fetches only what it shows (e.g. `baseball_birthplaces`: one decade's grid PNGs
  and players JSON at a time).
- **Head and assets:** every page shares `static/share.png` (1200×630; source `web/share-card.html`, render
  it with headless Chrome) as its link-preview image; the games' copied pages get the same tags at build
  time (`GAME_META`, their sources untouched). Logo and icons come from `~/Desktop/portfolio/branding/final/ballmonitor/`
  (apply-branding skill; don't edit the copies): `static/logo.webp` in the sidebar (a 660 px copy of `logo.png`, a quarter of its
  size: make it again when `logo.png` changes, `tests/test_pages.py` checks they match), `static/logo.png` in the 404, `favicon.ico`/`.svg` +
  `apple-touch-icon.png` in `static/`, copied to the dist root (`ROOT_ICONS`) and added to Triple Play/Lineup at
  build time (27K keeps its own icon). Fonts are self-hosted (`static/fonts.css` + `static/fonts/`,
  Latin + Latin Extended, OFL), no Google Fonts. `/static/*.css|js` links in the built pages carry
  `?v=<content hash>`. `editor.html` is titled "Model editor" and `noindex`.
- **Text pages** `/about/`, `/privacy/`, `/terms/`: `web/site/<name>/index.html` (`data-static`: site.js leaves
  them alone; claude-ui markers, on Claude UI's Content page), linked from the footer on every page. Keep the privacy page
  true to what the site sends where (hosts, fonts, table server, jsDelivr, local storage).
- One model can feed several pages: `site.py` defines `pages(model) -> {address: page}` instead
  of `page(model)` (e.g. `college_diamond` → `/college_baseball/` and `/college_softball/`), each with
  its own `web/site/<address>/index.html`; old addresses go in the module's `REDIRECTS` (`site.js` follows them).
- **Which models are on the site:** `[web] public = false` in a model's config.toml keeps it off
  the static build (no page, not in the editor; still in the CLI, `serve` and tests). Off for now
  (2026-11-08, owner's call): the MLB models (`next_pitch`, `bvp_similarity`, `mlb_bullpen`),
  `cfb_replay` (until there's a YouTube Shorts account), `race_podium` and `dad`. The Pitch Guesser
  game is off too (not copied into `dist/`, no links; still at `/game` under `serve`).
  **Launch set (2026-11-20, owner's call): only the best pages** — `ncaaf_bowls`, `ncaaf_recruiting`,
  the three data tables (batting, pitching, QB games), the baseball charts and the games
  (Triple Play, Lineup, 27K; Home Turf added 2026-11-22). Archived with no mention on the site (public = false; code, page files,
  tests kept): `race_time`, `college_diamond` (college baseball/softball), `ranked_choice` and the
  progress pages (`progress_tracker`, `lichess_rating`, `running_progress`, `strength_progress`,
  `weight_loss`). The build publishes only the `static/apps/*.js` the built pages use. Also off since 2026-11-22: `baseball_birthplaces` (the birthplace maps). Off since 2026-12-09: `ncaaf_bowls` (the season is over; the playoff/bowl projections return after they are improved; its `[fetch] auto` is false meanwhile). Bringing a
  page back: set public = true and restore its mentions (home description, About, Terms, share card).
- **Live data tables** (`web/tables.toml`, `web/tables.py`): big CSVs served by tabdn table servers
  (tabc/sqldn, ~/Desktop/portfolio/mathzetta/tabdn) get a page at `/tables/<id>/` with a live
  filter/sort table. The data is too big to send to the browser, so the *server* filters
  and sorts; `site.js` loads tabview's embed from `<server><path>web/vendor/tabview-embed.js` and
  mounts it with the advanced controls hidden (adding columns, variables, stats, groups, cards) and `[table.labels]`
  as the headers (`labels`/`timing` need tabview from 2026-11-10 on the server). A Try example may also
  carry `defs` (named formulas), `computed` (added columns) and `variables = true` (the variables box shown so the
  visitor edits them): the QB table's "Custom QB rating" (NFL passer-rating formula, `myrating`). A table whose `[servers]` address is blank stays off the site. `ballmonitor tables
  [--check]` lists them and asks each server for its columns (and flags names in the config it lacks).
  `ballmonitor/data_tables/build.py` makes the CSVs for the QB, NBA and WNBA tables (nflverse,
  SportsDataverse/ESPN; see its README for licenses and the upload steps).
- **The charts' seasons** (2026-12-21: 1871-2026): Lahman through 2025 plus 2026 summed from Retrosheet by pyslots'
  `examples/data/make-data.py` (its README has the commands; Retrosheet's notice must stay on `/charts/` while its season is
  used). When Lahman's next release is out (around New Year): run it on that alone, `scripts/sync-charts.sh`,
  `node scripts/chart-previews.mjs`, then the years and credit in `web/site/charts/index.html` and `CHART_DATA` in `site.js`.
- **Baseball charts** (`/charts/`, `/charts/<id>/`): pyslots' embeddable form (Python chart
  templates with formula slots, ~/Desktop/portfolio/mathzetta/pyslots) and its chart templates and Lahman
  data, copied into `ballmonitor/charts/` by `scripts/sync-charts.sh` (committed, so CI needs nothing
  outside this repo; never edit them here) and to `dist/charts/` by the build. The visitor's formulas
  fill a matplotlib program that runs in their
  browser (Pyodide, from jsDelivr on the first run, a few seconds). `tests/test_charts.py` checks every
  listed template has its data and its title/axis slots. Which charts the page offers is `web/charts.toml` (`web/charts.py`): a
  plain name, an intro and starting formulas per chart, so one template gives several charts; each has a ready-made picture
  (`static/chart-previews/`, drawn by `scripts/chart-previews.mjs`; `charts.pictures` leaves out one that is out of date), on
  screen until Python has drawn the real chart, and used as the chart's link preview; grouped
  buttons at `/charts/<id>/`; checked by `tests/test_chart_pages.py`; on Claude UI's Content page. MathZetta's home links this page (mathzetta-sites'
  registry, `external`).
- **Recruiting maps** (cards on `/ncaaf_recruiting/`, under the tables): the interactive maps of the two recruiting
  map posts on blog.triplelog.com, one page per map, in `web/static/recruiting-maps/` (committed; never edit them here).
  This site is their only home (since 2026-12-17): the blog's embed build (`~/Desktop/portfolio/marketing/bench/embeds/extract.py`)
  writes the pages and their helpers (`lib/`) straight into that folder, and the blog posts frame
  `https://ballmonitor.com/static/recruiting-maps/<post>/<map>.html` and load `lib/post.js` (sizes the frames on the blog),
  so **those addresses must keep working**. After a run of that build, commit and deploy what changed here. Each card in the page file (`.map-grid`, side by side where there
  is room) is a title, a picture of the map (`web/static/map-previews/<map>.webp`, drawn from each map's own canvas by
  `scripts/recruiting-map-previews.mjs`, which that build runs; needs node + Chrome), two or three sentences (what it
  shows, how to use it) and a button. The picture and the button (`a.map-open`, links to the map's page) open the map over
  the whole page: `site.js` (`openMap`) makes a layer with the title, Close and the map in an iframe, loaded only then and
  kept; Back, Escape or Close closes it. An open map has its own address, `/<page>/map/<slug>/` (slug = the card's id
  without `map-`): `pages.map_pages` reads the cards from the page file and the build writes the page there with the card's
  title and words and the map's picture (`map-previews/<map>-share.jpg`, 1200×630, same script) as its link preview, so a
  shared link shows the map and opens it. The layer's bar has **Save image**, which opens an image editor over the map
  (`openImageEditor` / `composeMapImage`): size (fit, wide, square, tall), background, title, the line under it (the
  visitor's choices), a note, legend and credit on or off, every label on the map shown, hidden, renamed or recoloured (a
  name tag's colour picker sits beside it; changing it also recolours the lighter tints of that colour, i.e. the area it names),
  the map's other most used colours swapped (legend too), and on a heatmap a custom colour scale (low / optional middle /
  high colours; linear, log, quintiles or deciles; `makeColorScale`) drawn by the map itself through `window.BMMapScale`
  in its page (`info()` -> its numbers, label and "no difference" value; `set(fn)`), with its own legend in the picture; Download, Copy image, Share. The map is drawn again for the picture from a record
  of what it last drew (`recruiting-maps/lib/hidpi.js` keeps each frame's drawing calls; `window.BMMapFrame` in the map's
  page lists its texts and colours and replays it at any size with those changes), so pictures are sharp and edits exact;
  a group `save()…restore()` holding one text and only boxes counts as a name tag and is left out whole, with any short
  leader line ending in it. A map address ending in `#image` opens the editor at once: the blog's maps end with a
  "Make an image of this map" link (`recruiting-maps/lib/share.js`, its page -> card list checked by the tests) to
  `/ncaaf_recruiting/map/<card>/?<the reader's choices>#image`, in a new tab; Ball Monitor's own full-page view hides that
  link (`map-full.css`). The choices are kept per map while the page is open and **Copy link** (on a phone: **Share**, the system share sheet with the link and the picture). Because the map pages are this site's own files, the layer adds
  `static/map-full.css` to them: on a wide screen the map is fixed on the right, as large as the window allows, and the
  buttons, legend and tables are a column on the left; narrower, the page is as the blog shows it. Change that layout in
  `map-full.css`, never in the map pages. The rankings post's stars-vs-offers table is plain HTML in the page file, in a
  `<section data-into="v-by_year">`: `site.js` (`moveExtras`) puts a copy, a closed `<details>`, at the bottom of the class
  rankings card (the conference-territory table was dropped 2026-12-18). `tests/test_recruiting_maps.py` checks the cards, pictures and layout against those files. Both posts are linked from `maps-source`.
  More on the maps: a map address's canonical is the page itself and it stays out of the sitemap (link previews still use
  the map address). The map pages load two helpers from `recruiting-maps/lib/` (sources in
  `~/Desktop/portfolio/marketing/bench/embeds/lib/`): `hidpi.js` draws the shown canvas at twice its size without changes to
  the map code (`canvas.width` still reads 820/980; `canvas.dataset.scale` = 2), and `state.js` keeps the visitor's choices
  after `#` in the map page's address and reports them to the framing page, so the address on screen becomes
  `/<page>/map/<slug>/?sel-a=Texas&sel-b=Oklahoma` and a copied link opens the map as it was. While a map is open the page
  under it is `inert`, and a "Loading the map…" line shows until its page has loaded.
  The maps' own options (2026-12-18, in the map pages, so on the blog too): "Who leads each area" has a Schools picker (the
  published view by default; the top 25 by blue-chips signed 2017–2026, Power 4 + ND, all FBS, one 2026 conference, or the
  reader's pick); the single-school and head-to-head maps list every FBS school with a small-sample note; "Where a program
  should find its blue-chips" has a prestige slider, reference lines and the implied prestige. Their data and code live in
  `~/Desktop/portfolio/marketing/bench/recruiting/` (geo/part2.py, embed_p2_sets.py, embed_p3_prestige.py).
- **A page's home card can hold several links**: a `<ul data-home-links hidden>` list in the page file (one
  `<li><a href><b>name</b><span>sentence</span></a></li>` per link, claude-ui markers inside; `pages.home_links`, sent as
  `links` in data/site.json) replaces the single summary link, e.g. the recruiting page's "Class rankings" and "Recruiting
  maps" (`/ncaaf_recruiting/#maps`; `site.js` `toHash` goes to a `#` part once the page is drawn).
- In `dist/`, `index.html` is the public page and `editor.html` the (read-only) editor below,
  linked from each page's "How this works".
- Page rules: plain words (no internal stat names), ≤ ~8 table columns, real committed data only
  (CI has no `data/raw/`), off-season pages labelled as final, no private people's names,
  ≤ 60 s and ≤ ~1.5 MB per page. Page-only tunables are `site_*` params in config.toml.
  `views.check` runs on every build and in tests; a failing page fails the build.
- Page text the owner edits lives outside code, in the page files in `web/site/` (a forecast page's
  title/summary/how override site.py's). They are on Claude UI's Editor page (site "Ball Monitor") and
  their claude-ui marked sections on its Content page (project "ballmonitor"); when adding a page, add it
  to both.
- **Text edits from the Editor** (owner's request, 2026-11-18): the owner edits wording by eye in Claude UI's
  Editor. Text written in a page file saves itself. Text drawn by `site.js` (home cards, menu links, view titles,
  notes, headlines, table and chart words) carries `data-src="<file>#<key>"` (also in the pre-written HTML,
  `pages.page_src`/`table_src`/`chart_src`): when the owner selects or edits such an element, change the words
  in that file (a view key is `<view id>.<field>` in `models/<model>/site.py`), never in the built output, rebuild
  `dist/` so the preview shows it, and add a line to `web/EDITS.md`'s log. Text with no `data-src` is in `site.js`.
  Keep `data-src` on any new script-drawn text.
- **Forecast pages show only their tables and charts** (owner's call, 2026-11-23): the page's title, the
  "as of" chip and the views (titles, tables, charts, dropdowns and their controls). The `headline`, view
  `subtitle`/`note`, picker `intro`, and the page file's summary and "How this works" (`hidden`) are still
  written (link previews, home cards, editor) but not shown. Tables keep their name column in place when
  scrolled sideways (`col(sticky=True)`, default: first linked, else first text column).
- Pickers double as sub-pages: each option has an address `/<model>/<picker id>/<slug>/` (e.g.
  `/ncaaf_bowls/team/georgia/`), and a table column with `link="<picker id>"` links its cells there.
- Preview: `ballmonitor preview` (pages and /static straight from the sources, data from `dist/`;
  `--rebuild` rebuilds it in the background), or the built site itself: `ballmonitor build-site --out /tmp/site
  && python3 -m http.server -d /tmp/site 8791`.
- Look: **Shioh style** (`static/shioh-style.css` is the unchanged Shioh base, update it by replacing
  the file; theme overrides and page-specific pieces in `site.css`; phone menu/toasts in `shioh.js`): pastel cells on black, sidebar + main column, Montserrat/Open Sans. Each sport
  owns one cell colour (`SPORT_CELL` in core/views.py, sent to site.js in data/site.json). The build also writes `robots.txt`,
  `sitemap.xml` (every page address + `GAME_PATHS` in builder.py) and copies the Shioh `404.html` (`web/site/404.html`). The editor and
  the games keep their own styles.

## Browser UI (`ballmonitor serve`)

- Shows every model; edits inputs (TOML), parameters (slider/field per param, with
  description, range, default and source) and formulas; auto-runs and shows the same
  text report as the CLI, plus Markdown / JSON / Docs (MODEL.md) / Backtest tabs.
  "Pin baseline" shows how each outcome moved after edits.
- Edits are sent as the same variant + `--set` override layers the CLI uses, so anything
  in the UI is reproducible from the command line.
- Saving writes only `variants/<name>.toml` and `examples/<name>.toml`. It never edits
  `config.toml` — promoting a variant to the defaults stays a deliberate change (see rules).
- The UI is generic: it builds editors from `config.toml`, so new models need no UI work.
  Param control is chosen from the default's type: number (+ slider if `range`), `choices`
  → dropdown, bool → checkbox, list/string → text field.
- Config/variant/example files are re-read on every request; changes to a model's Python
  need a server restart.
- Keep it stdlib + vanilla JS (no frameworks, no build step).
- A model's `config.toml` may have a `[web]` table with `hidden_examples` / `hidden_params`:
  research-only pieces that stay in the CLI, data and tests but are not shown on the site, and
  `public = false` to keep the whole model off the published site.
- The same page also runs as a **static site** (`build-site` → `dist/`): it uses live mode only when
  `/api/models` answers, otherwise it shows the precomputed result for each example and makes every
  editor read-only. Never fake a model client-side. The build fails if any example can't be computed.

## Dev servers

This machine runs Claude UI at http://127.0.0.1:3131, which keeps a Servers page. The UI
server is registered there as "ballmonitor · model editor" (port 8765), and `ballmonitor preview --rebuild`
as "ballmonitor · public site preview" (port 8790), which the Editor page's "Ball Monitor" site (root
`ballmonitor/web/site`, theme `site.css`, shell blocks shared) uses as its proxy. When you add,
rename or change how a server in this project starts, register it: fetch
http://127.0.0.1:3131/docs/agent-instructions.md and follow it (POST /api/servers/register).

## Typical workflows

**Tweak and test a model:** in the browser UI, pin a baseline, adjust, save as a variant — or
on the CLI: `ballmonitor params X` → try `--set` on `run` → save the tweak as
`variants/<name>.toml` (with a `description`) → `ballmonitor compare X --variant <name> --backtest`
→ if better, promote to `config.toml` (version bump + changelog).

**Add a model:** `ballmonitor new <name>` → fill `config.toml` (params, formulas, assumptions)
→ write `MODEL.md` → implement `predict` → add `examples/default.toml` → write `test_model.py`
→ `pytest` → add backtest data if available.

**Build out a stub:** stubs (status `stub`) have a plan in MODEL.md and draft params. Verify
the draft values, implement `predict`, add examples, flip status to `draft`.

## Current models

| model | status | approach |
|---|---|---|
| `race_time` | calibrated | weighted average of Riegel predictions from all the runner's races (b 1.09 M / 1.06 F) + empirical 50/80/95% bands from 2,560 runners' real errors; old curve method as variant `curve_v04`; see RESEARCH_BANDS.md; the public page's calculator is a tested JS copy (`web/static/apps/race_time.js`) |
| `race_podium` | calibrated | recency/field-weighted prior editions shifted to expected field size + cross-division prior + per-place fitted sigma; walk-forward on 397 editions; see RESEARCH.md |
| `next_pitch` | calibrated | per-pitcher recency-weighted context tree (Aaronson-style) + shared LightGBM correction; see RESEARCH.md |
| `bvp_similarity` | calibrated | regressed log5 platoon baseline + similar-player pool + count micro-sim, empirical-Bayes blend; tuned on 2025, tested on 2026; see RESEARCH.md |
| `mlb_bullpen` | calibrated | Monte Carlo game sim (conditional-logit reliever choice fitted on 2025 calls), recalibrated and blended with a direct per-reliever logistic model, plus expected bullpen runs vs average; trained 2025, tested 2026; see RESEARCH*.md |
| `ncaaf_bowls` | draft | ESPN FPI + full live schedule (`fetch.py`) → season Monte Carlo (each run draws a rating error per team) → 2026 12-team CFP (committee weights fitted to the 2016-2025 final rankings) + 2026-27 bowl tie-ins; game backtest on 6,699 games; see RESEARCH.md |
| `ncaaf_recruiting` | calibrated (football) | Plackett-Luce offer Elo → rank-decayed class scores + projected 4-season SRS (class rank + the program's prior-season SRS); walk-forward vs consensus rankings; negative results in RESEARCH_VARIANTS.md; basketball unvalidated |
| `dad` | calibrated | opponent-adjusted margin strength vs a chosen default team in σ (shrunk) + result-based wins above default (WAD); real ESPN/football-data seasons; see RESEARCH_STRENGTH.md |
| `college_diamond` | calibrated | D-I baseball & softball: run-margin ridge ratings (compressed margins, last-season prior) → rest-of-season + conference-tournament + RPI-committee + NCAA bracket Monte Carlo; see RESEARCH.md |
| `cfb_replay` | draft | ESPN play-by-play + ESPN win probability → 60 s vertical replay: WP chart down the left, ~14 annotated plays (every score + biggest swings) revealed one by one on the right, time axis warped to fit them (variants: `chapters`, `plays_only`); rendered by web/static/replay.js; `ballmonitor export-replay` → MP4 |
| `ranked_choice` | draft | published ranked ballots (AP Top 25 football/men's basketball since 2014, BBWAA MLB awards since 2012, NBA 2014-15–2022-23 and PHWA NHL awards since 2017-18 from PDFs the user downloads with `tools/download.py`) re-counted with 15 methods (official points, Borda, plurality, first past the post, top-two runoff, IRV, Coombs, Baldwin, Bucklin, Copeland, Schulze, ranked pairs, minimax, Kemeny); `fetch.py` adds new AP weeks daily |
| `mltt` | calibrated | Major League Table Tennis: one rally edge per player (logistic fit to every Stage One rally since 2024 from MLTT's results API, `fetch.py`, pulled toward the SPINDEX rating the player had at the time, from dated rating histories) → exact game (to 11, golden point) / Golden Game (race to 21, head start) / match arithmetic → standings plus (expected points from rally shares, luck, 11-10 record, schedule strength), points above average and WPA (even-teams table), season + Final Four Monte Carlo; hindsight-free walk-forward on 204 matches (favourite wins ~60%); see RESEARCH.md |
| `baseball_birthplaces` | draft | maps of where big-leaguers were born per million people, by birth decade 1840s-2000s: Lahman birthplaces geocoded with GeoNames (`geocode.py`), for each 20 km cell the smallest circle holding 10M people (values per 1M, `per_people`) from ISIMIP/HYDE historical population (`fetch.py`, by hand, ~2.6 GB raw, `pip install -e '.[maps]'`), players spread over their birth city's disk; the page's map computes any formula in the browser (`web/static/apps/birthplace_map.js`, tested against the Python model); its per-decade files ship through site.py `files()` (builder `site_files` -> `/data/files/<model>/`) |
| `open_war` | draft | season wins above replacement from Lahman: linear-weight batting runs vs the league-year (outs valued by the league-year's run environment), FanGraphs positional adjustments, RA9-based pitching runs, park factors, runs-per-win formula; replacement levels solved so 2000-2024 average 570/430 WAR per 30 teams (RESEARCH.md); every weight in config.toml; seasons feed Home Turf |
| `lichess_rating` | calibrated | Lichess rating on a future date: chance of playing again (logistic) × change if playing (quantile regression on rating, experience, activity, below-peak, trend, recent form; per-quarter pool drift fitted, typical quarter used); open database 2014-01–2017-08, 1-in-4 players streamed to daily totals (`download.py`, no big files kept), walk-forward from 2016-04; see RESEARCH.md |
| `running_progress` | calibrated | runner's 4-week average pace + weekly km at a date 4–26 weeks ahead, chance still training, Tanda (2011) implied marathon (unvalidated); BMClab 2019–2020 weekly logs (36k runners), walk-forward on 2020; see RESEARCH.md |
| `strength_progress` | calibrated | load on an exercise at a future date from a dated workout log: saturating gain curve in weeks trained + quantile-regression bands (newness, irregular training, gaps); fit20 cohort 2010–2016 (22k members), two walk-forward folds; see RESEARCH.md |
| `weight_loss` | draft | NIH Body Weight Planner equations (Hall et al. 2011 appendix, own code) simulated daily; optional weigh-ins fit the person's effective intake change (adherence); bands from DRAFT adherence/weigh-in assumptions; not backtested (no open weigh-in data) |
| `progress_tracker` | draft | goal tracker for any measure a person logs (chess rating, lifts, pace, body weight, custom): start → goal by a date with a plan shape (even / faster early / faster late, `split_strength`), ahead/behind the plan, next week's goal (plan waypoint when on track; when behind, the normal step + `catch_up_share` of the gap, capped at the waypoint, at least the re-planned value; from max(latest entry, today) + 7 days), and the predicted final result = start + share of planned progress made so far × planned change (shrunk toward the plan by `prior_weight`); motivational, not backtested; RESEARCH.md keeps the walk-forward study showing 8-week trends barely persist on Lichess/fit20/BMClab |

Games: `new27K/` (27K, at `/27k/`), `ballmonitor/games/lineup/` (Lineup daily batting-order puzzle at
`/lineup/`: nine real player-seasons since 1955, graded by exact expected runs (Markov chain,
`rules.toml` baserunning rates) against all 9! orders; after playing: live re-scoring and the exact run
distribution in the browser (`web/chain.js`, tested against chain.py under node), plus the 20 best orders and a
hitter-by-slot grid prebuilt into each puzzle; puzzles prebuilt by `python -m ballmonitor.games.lineup.build`,
needs numpy and the Lahman CSVs from Triple Play; see its README), `web/static/game.html` (Pitch Guesser, local only for now) and
`ballmonitor/games/home_turf/` (Home Turf: 4-manager strategy game, you vs 3 AI (Rookie / Pro / All-Star / Hall of Fame), 9 innings / doubleheader (18) / no limit with save slots, on a 40-territory, 7-region birthplace map with a rotating draft; soldiers are natives called up best-first, battles draw one real Open WAR season (1901 on) each (used up), defender +0.5; at `/hometurf/` (copied by the build like the other games); see its README), `ballmonitor/games/triple_play/` (Triple Play daily Venn puzzle at `/triple/`: baseball Tue-Sun since 2026-11-23 always a team + a position (75% of games) + a stat/honor circle with only clear-cut players, 11 spots (Sunday 14), no spares; Monday "Three Players": the circles are three players and the 8 cards (one per part, no spares) are teams, positions and stats/honors, by the same clear-cut rules (incl. "Always played in the NL/AL"); #1 = 2026-11-23 (older-rules puzzles and the cities & states Mondays removed); all from the
Lahman database; puzzles prebuilt by
`python -m ballmonitor.games.triple_play.build`; see its README).

Retired and non-sports models live in `~/Desktop/projects/modelstuff` (`archived_models/`: ncaab_seeding,
race_elevation, race_time_v0, sp500, polls, …).

See `ROADMAP.md` for more model ideas.
