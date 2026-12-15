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
