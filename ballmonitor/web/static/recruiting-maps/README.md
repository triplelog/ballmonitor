# Recruiting maps

The interactive maps of two blog posts on blog.triplelog.com ("Mapping College Football Recruiting Territory" and
"Where Do College Football Recruits Come From?"), one page per map, with their helper scripts in `lib/`.

Don't edit these files here. They are written by the blog's embed build
(`~/Desktop/portfolio/marketing/bench/embeds/extract.py`, from the posts' sources there), which also redraws the cards'
pictures (`scripts/recruiting-map-previews.mjs` -> `../map-previews/`). Commit and deploy what it changes.

This is their only home: /ncaaf_recruiting/ opens them from its cards, and the blog posts frame
`https://ballmonitor.com/static/recruiting-maps/<post>/<map>.html` and load `lib/post.js`, so these addresses must keep
working.
