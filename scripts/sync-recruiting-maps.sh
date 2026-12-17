#!/bin/sh
# Copy the recruiting maps into Ball Monitor: ballmonitor/web/static/recruiting-maps/ (committed, so
# the daily CI build needs nothing outside this repo), shown in the cards on /ncaaf_recruiting/
# (web/site/ncaaf_recruiting/index.html: each card opens one map's page), then redraw the cards'
# pictures from them (scripts/recruiting-map-previews.mjs -> ballmonitor/web/static/map-previews/).
#
# The maps are the embeds of two blog posts (blog.triplelog.com), built into the triplelog site by
# ~/Desktop/portfolio/marketing/bench/embeds/extract.py:
#   <post>/<map>.html    one page per map (each holds all of its post's cards, the others hidden)
#   <post>/data.js, maps.js   the post's data and drawing code, shared by its maps
#   lib/sortable.js, frame.js sortable tables; frame.js reports the page's height to its frame
#   lib/hidpi.js, state.js    maps drawn at twice the size; the visitor's choices kept in the address
#
# The triplelog site is ~/Desktop/portfolio/other/triplelog (TRIPLELOG overrides). extract.py runs this
# each time it rewrites the embeds, so the copies follow them; run it by hand after any other change
# there. triplelog.com only lets its own blog frame these pages, hence the copies.
#
#   sync-recruiting-maps.sh           copy
#   sync-recruiting-maps.sh --check   copy nothing: list the files that differ, exit 1 if any do
#                                     (tests/test_recruiting_maps.py runs this where the site folder is)
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
src=${TRIPLELOG:-$here/../triplelog}/site/embeds
out=$here/ballmonitor/web/static/recruiting-maps
# Only the posts whose maps are still served from triplelog.com are copied. The maps of
# where-college-football-recruits-come-from live here: the embeds' build (extract.py) writes them
# straight into this folder, and the blog post frames them from ballmonitor.com.
posts="college-football-recruiting-geography-maps"
libs="sortable.js frame.js hidpi.js state.js post.js"   # what the map pages load from ../lib/; post.js is for
                                                         # the blog post that frames maps from this site
for p in $posts; do
  [ -f "$src/$p/maps.js" ] || { echo "no maps at $src/$p (set TRIPLELOG)" >&2; exit 1; }
done
if [ "${1:-}" = "--check" ]; then
  bad=0
  for f in $libs; do
    cmp -s "$src/lib/$f" "$out/lib/$f" || { echo "differs: lib/$f"; bad=1; }
  done
  for p in $posts; do
    for f in "$src/$p"/*.html "$src/$p/data.js" "$src/$p/maps.js"; do
      cmp -s "$f" "$out/$p/$(basename "$f")" || { echo "differs: $p/$(basename "$f")"; bad=1; }
    done
    for f in "$out/$p"/*; do
      [ -f "$src/$p/$(basename "$f")" ] || { echo "no longer on triplelog: $p/$(basename "$f")"; bad=1; }
    done
  done
  [ $bad -eq 0 ] && echo "recruiting maps: the copies match $src" || echo "run scripts/sync-recruiting-maps.sh" >&2
  exit $bad
fi
rm -rf "$out/lib"
for p in $posts; do rm -rf "$out/$p"; done
mkdir -p "$out/lib"
for f in $libs; do cp "$src/lib/$f" "$out/lib/"; done
for p in $posts; do
  mkdir -p "$out/$p"
  cp "$src/$p"/*.html "$src/$p/data.js" "$src/$p/maps.js" "$out/$p/"
done
cat > "$out/README.md" <<'TXT'
# Recruiting maps (copied from the triplelog site: scripts/sync-recruiting-maps.sh)

Don't edit these files here: change them where they are made (~/Desktop/portfolio/marketing/bench/embeds,
written to ~/Desktop/portfolio/other/triplelog/site/embeds) and run `scripts/sync-recruiting-maps.sh` again.
Each page is one map of the posts "Mapping College Football Recruiting Territory" and "Where College
Football Recruits Come From" on blog.triplelog.com; /ncaaf_recruiting/ shows them in frames.
TXT
du -sh "$out"
# the cards' pictures (ballmonitor/web/static/map-previews/): each map as it first draws
if command -v node >/dev/null 2>&1 && node "$here/scripts/recruiting-map-previews.mjs" >/dev/null; then
  echo "map pictures redrawn"
else
  echo "the map pictures were NOT redrawn: run node scripts/recruiting-map-previews.mjs (needs node and Chrome)" >&2
fi
