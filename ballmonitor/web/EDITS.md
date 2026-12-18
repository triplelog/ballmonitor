# Site text edits

A running list of the owner's text changes to ballmonitor.com and where each one was put. Claude
adds a line for every change it makes on the owner's behalf (see CLAUDE.md, "Text edits from the
Editor"). Changes the owner types straight into a page's HTML in Claude UI's Editor save themselves
and show up in `git diff`; they're listed here only when Claude carried them somewhere else too.

Where text lives:

| on the page | written in |
|---|---|
| headings, intros, sidebar, footer, Games cards, About/Privacy/Terms | the page file itself, `web/site/<address>/index.html` (edit in place) |
| a forecast page's title, summary, "How this works" (also its home card and menu link) | `web/site/<address>/index.html`, the `data-text` elements |
| a forecast page's headline, table/chart titles, subtitles, notes, dropdown intros | `models/<model>/site.py` (the view's `id` is in `data-src`) |
| a data table's title, summary, "How this works" (also its home card and menu link) | `web/tables.toml`, the `[[table]]` with that `id` |
| a chart's name and intro | `web/charts.toml`, the `[[chart]]` with that `id` |
| the Charts home card and menu link | `web/site/charts/index.html` (its title and summary) |
| buttons and labels like "← Home", "Show all", "What the columns mean" | `web/static/site.js` |

Every piece of text drawn by the script carries `data-src="<file>#<key>"` naming its source.

## Log

| date | page | change | written to |
|---|---|---|---|
| 2026-11-23 | menu, home cards | "Big-league batting/pitching game logs" → "MLB batting/pitching game logs"; "NFL quarterback game logs" → "NFL QB game logs" | `web/tables.toml` (`batting-games`, `pitching-games`, `qb-games` titles) |
| 2026-11-23 | menu | "College football playoff & bowl odds" → "NCAAF playoff & bowl odds"; "College football recruiting rankings" → "NCAAF recruiting rankings" (also the pages' headings and title tags) | `web/site/ncaaf_bowls/index.html`, `web/site/ncaaf_recruiting/index.html` (`data-text="title"`) |
| 2026-12-11 | NCAAF recruiting rankings | "How this works" (hidden): recruit score now "the 10 strongest programs that offered him … and didn't land him" (model v0.13.0); new visible line under the tables linking to the write-up on blog.triplelog.com | `web/site/ncaaf_recruiting/index.html` (`how`, new `writeup` section), `models/ncaaf_recruiting/site.py` (`how`) |
| 2026-12-11 | home, NCAAF recruiting rankings | Home: the "College football" card is now the recruiting rankings' own card (its title is the heading; a sport with one page gets this); summary says the rankings use scholarship offers alone, no star ratings. Recruiting page: no top card (title kept for screen readers and search engines); the write-up link is the first card, with a button | `web/static/site.js` + `web/pages.py` (home), `web/site/ncaaf_recruiting/index.html`, `models/ncaaf_recruiting/site.py` (`summary`), `web/static/site.css` (`.sr-only`, `.writeup`) |
| 2026-12-15 | NCAAF recruiting rankings | second line in the write-up card: "Where each program recruits, on four interactive maps:" with a "See the maps →" button to the recruiting-geography post on blog.triplelog.com | `web/site/ncaaf_recruiting/index.html` (new `writeup_maps` section), `web/static/site.css` (`.writeup p + p`) |
| 2026-12-15 | NCAAF recruiting rankings | under the tables: a "Recruiting maps" card, one card per map (8: the four of the recruiting-geography post and the four of the where-recruits-come-from post) with a title, two or three sentences on how to use it and the map itself, which a button opens on the full page; then the two posts' tables (conference territory; stars vs. offers). The top card's maps button now jumps down to them ("eight interactive maps", "See the maps ↓") | `web/site/ncaaf_recruiting/index.html` (`maps-intro`, `maps-source`, `map-*`, `table-*`, `writeup-maps`, renamed from `writeup_maps`), `web/static/recruiting-maps/` (copies: `scripts/sync-recruiting-maps.sh`), `web/static/site.css` + `site.js` (`.map-frame`) |
| 2026-12-16 | NCAAF recruiting rankings | the map cards sit two to a row on wide screens (from 1180px), and each card is as tall as its whole map, with no scrolling inside the card | `web/site/ncaaf_recruiting/index.html` (`.map-grid`), `web/static/site.css`, `web/static/site.js` |
| 2026-12-16 | NCAAF recruiting rankings | the map cards are now a picture of the map, the description and an "Open the map ⤢" button (side by side, up to three to a row); the map itself opens over the whole page from the picture or the button, and on a wide screen it fills the right side with its buttons, legend and tables in a column on the left. Intro reworded ("Open a map to explore it…") | `web/site/ncaaf_recruiting/index.html` (map cards, `maps-intro`), `web/static/map-previews/`, `web/static/map-full.css`, `web/static/site.css`, `web/static/site.js` (`openMap`) |
| 2026-12-16 | NCAAF recruiting rankings | sharing a map: an open map has its own address (`/ncaaf_recruiting/map/<slug>/`, with the map's picture as its link preview), and its bar has "Save image" (the map as shown, with its title, choices, legend and the site's name) and "Copy link" ("Share" on a phone). These button words are in `site.js` | `web/static/site.js` (`mapLayer`, `mapImageBlob`), `web/pages.py` (`map_pages`), `web/builder.py`, `web/static/map-previews/*-share.jpg` |
| 2026-12-16 | NCAAF recruiting rankings | write-up card's first line: "These rankings use scholarship offers only, with no star ratings, to rank the best classes." then "Read my series of blog posts about [how the rankings are computed…] and [where each program gets its top recruits]. Or skip down to … [interactive maps …]" as links in the sentence (the "Read the write-up →" button removed) | `web/site/ncaaf_recruiting/index.html` (`writeup`) |
| 2026-12-16 | NCAAF recruiting rankings | removed the write-up card's second line ("Where each program recruits … on eight interactive maps:" + "See the maps ↓"); the first line now links to the maps | `web/site/ncaaf_recruiting/index.html` (`writeup-maps` removed) |
| 2026-12-16 | home, NCAAF recruiting rankings, About, sidebar | Home: the recruiting card has two links, "Class rankings" and "Recruiting maps" (to `/ncaaf_recruiting/#maps`), each with a sentence. Recruiting page: summary mentions the eight maps; maps intro says areas are called cells on the maps and mentions saving an image and copying a link; conference table's two same-named columns renamed ("Share of blue-chips living in them / in those"). Sidebar and home description: "recruiting rankings and maps"; About mentions the maps | `web/site/ncaaf_recruiting/index.html` (`summary`, new `home-*` list, `maps-intro`, table headers), `web/site/index.html` (`sidebar-about`, description; synced to every page), `web/site/about/index.html` (`about`) |
| 2026-12-17 | NCAAF recruiting rankings | maps intro: the small line now also links the third post ("the last four in Where Do College Football Recruits Come From?") | `web/site/ncaaf_recruiting/index.html` (`maps-source`) |
| 2026-12-18 | NCAAF recruiting rankings | the conference-territory table is gone; the stars-vs-offers table is now a closed "Star ratings or offers: which ranks classes better?" section at the bottom of the class rankings card; an open map's "Save image" opens an image editor (its words are in `site.js`) | `web/site/ncaaf_recruiting/index.html` (removed `table-conferences*`; `table-stars-offers*` now in a `data-into` section), `web/static/site.js` (`moveExtras`, `openImageEditor`, `composeMapImage`), `web/static/site.css` |
| 2026-12-18 | the recruiting maps (on the blog) | each map ends with a "Make an image of this map ↗" link that opens it on Ball Monitor as the reader left it, with the image editor open | `~/Desktop/portfolio/marketing/bench/embeds/lib/share.js` (copied to `web/static/recruiting-maps/lib/`), `web/static/site.js` (`openMapHere`, `mapReady`), `web/static/map-full.css` |
