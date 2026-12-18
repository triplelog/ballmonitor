"""The map cards on /ncaaf_recruiting/ (web/site/ncaaf_recruiting/index.html): every card opens a
map page that is in static/recruiting-maps/ (written there by the blog's embed build) with the files it
loads, has its picture, words and button, and the maps load nothing from another site."""

import re
from pathlib import Path

from ballmonitor.web import builder, pages

PAGE = pages.SITE_DIR / "ncaaf_recruiting" / "index.html"
MAPS = builder.STATIC_DIR / "recruiting-maps"


def cards() -> list[str]:
    html = PAGE.read_text(encoding="utf-8")
    return re.findall(r'<section class="ss-cell ss-p\d map-card" id="map-[a-z-]+">.*?</section>', html, flags=re.S)


def test_every_map_has_a_card():
    """A card: the map's picture and a button, both links to the map's page (site.js opens it over the
    page), and two or three sentences."""
    opened = set()
    for card in cards():
        links = set(re.findall(r'<a class="(?:ss-btn map-open|map-open map-preview)" href="/static/recruiting-maps/([^"]+)"', card))
        assert len(links) == 1 and card.count("map-open") == 2, card[:80]
        page = links.pop()
        opened.add(page)
        assert (MAPS / page).is_file(), page
        img = re.search(r'<img src="/static/map-previews/([^"]+)" alt="" width="640" height="390" loading="lazy">', card)
        assert img and img.group(1) == Path(page).stem + ".webp", page
        assert (builder.STATIC_DIR / "map-previews" / img.group(1)).stat().st_size > 5000, img.group(1)
        assert "<iframe" not in card   # the map loads when it is opened, not with the page
        words = re.sub(r"<!--.*?-->", "", re.search(r"<p>(.*?)</p>", card, flags=re.S).group(1), flags=re.S).split()
        assert 15 <= len(words) <= 60, (page, len(words))   # very short: how to use it, what it shows
    on_disk = {str(f.relative_to(MAPS)) for f in MAPS.glob("*/*.html")}
    assert opened == on_disk and len(opened) == 8
    assert {f.stem for f in (builder.STATIC_DIR / "map-previews").glob("*.webp")} == {Path(p).stem for p in on_disk}


def test_full_page_layout_fits_the_map_pages():
    """map-full.css (added to a map page opened over the site) and the helpers (lib/hidpi.js, state.js)
    rely on every map page having one .cv-wrap with one canvas directly inside its [data-embed] card,
    the sharpening helper loaded before the map code and the state helper after it."""
    for page in MAPS.glob("*/*.html"):
        text = page.read_text(encoding="utf-8")
        html = re.sub(r"<style>.*?</style>", "", text, flags=re.S)
        shown = re.search(r"<div data-embed .*?(?=\n<div hidden|\n<script)", html, flags=re.S).group(0)
        assert len(re.findall(r'\n  <div class="cv-wrap">', shown)) == 1, page.name
        assert len(re.findall(r'<canvas id="[^"]+" width="\d+" height="\d+"', shown)) == 1, page.name
        scripts = re.findall(r'<script src="([^"]+)"', text)
        assert scripts.index("../lib/hidpi.js") < scripts.index("maps.js") < scripts.index("../lib/state.js"), page.name


def test_map_pages_are_self_contained():
    for page in MAPS.glob("*/*.html"):
        html = page.read_text(encoding="utf-8")
        assert '<meta name="robots" content="noindex">' in html   # the card's page is the one to find
        for src in re.findall(r'<script src="([^"]+)"', html):
            assert not re.match(r"(https?:)?//", src), (page.name, src)
            assert (page.parent / src).resolve().is_file(), (page.name, src)
    for f in MAPS.rglob("*"):
        if f.suffix in (".html", ".js"):
            assert not re.search(r"""(?:src|href)=["']https?://|fetch\(|XMLHttpRequest|@import""", f.read_text(encoding="utf-8")), f.name


def test_each_map_has_an_address_with_its_own_link_preview():
    """/ncaaf_recruiting/map/<slug>/ is the page with that map open (site.js); a link to it shows the
    card's title and words and the map's picture."""
    made = pages.map_pages("ncaaf_recruiting", "NCAAF recruiting rankings")
    assert len(made) == 8 and "/ncaaf_recruiting/map/head-to-head/" in made
    master = pages.address_file("").read_text(encoding="utf-8")
    for path, (title, description, image) in made.items():
        assert title.endswith(": NCAAF recruiting rankings") and len(description.split()) >= 15
        picture = builder.STATIC_DIR / image[0].removeprefix("/static/")
        assert picture.suffix == ".jpg" and picture.stat().st_size > 20000, image   # 1200x630, scripts/recruiting-map-previews.mjs
        html = pages.shell(PAGE.read_text(encoding="utf-8"), site_url="https://ballmonitor.com", path=path, title=title,
                           description=description, slots={"headline": "", "views": ""}, master=master, image=image)
        assert f'<meta property="og:image" content="https://ballmonitor.com{image[0]}">' in html
        assert f'<meta property="og:url" content="https://ballmonitor.com{path}">' in html
        # search engines are pointed at the page itself (and the build leaves these out of the sitemap)
        both = pages.shell(PAGE.read_text(encoding="utf-8"), site_url="https://ballmonitor.com", path=path, title=title,
                           description=description, slots={"headline": "", "views": ""}, master=master, image=image,
                           canonical="/ncaaf_recruiting/")
        assert '<link rel="canonical" href="https://ballmonitor.com/ncaaf_recruiting/">' in both
        assert f'<meta property="og:url" content="https://ballmonitor.com{path}">' in both
        assert "static/share.png" not in html and html.count("map-card") == 8   # the whole page is there under the map


def test_home_card_links_to_the_rankings_and_the_maps():
    """The page's own home-card links (its <ul data-home-links>): the rankings and the maps, each with
    a name, a sentence and where its words are for the Editor (data-src keys)."""
    links = pages.home_links("ncaaf_recruiting")
    assert [k["href"] for k in links] == ["/ncaaf_recruiting/", "/ncaaf_recruiting/#maps"]
    assert all(k["title"] and len(k["text"].split()) >= 8 and all(k["keys"]) for k in links)
    assert 'id="maps"' in PAGE.read_text(encoding="utf-8")
    site = {"models": [{"name": "ncaaf_recruiting", "title": "NCAAF recruiting rankings", "summary": "x", "sport": "College football",
                        "updated": "", "order": 1, "links": links}]}
    card = pages.home_page(site)["models"]
    assert card.count('class="model-link"') == 2 and 'href="/ncaaf_recruiting/#maps"' in card and "Recruiting maps" in card
    assert pages.home_links("mltt") == []   # a page without the list keeps its one-link card


def test_image_links_point_at_real_cards():
    """Every map page ends with lib/share.js ("Make an image of this map"), loaded after state.js, and its
    list of map pages -> cards on this page covers every map page and only cards that exist."""
    share = (MAPS / "lib" / "share.js").read_text(encoding="utf-8")
    cards_js = dict(re.findall(r'"([a-z-]+)": "([a-z-]+)"', re.search(r"var CARDS = \{(.*?)\};", share, re.S).group(1)))
    slugs = {re.search(r'id="map-([a-z0-9-]+)"', c).group(1) for c in cards()}
    pages_ = {p.stem for p in MAPS.glob("*/*.html")}
    assert set(cards_js) == pages_ and set(cards_js.values()) == slugs
    for page in MAPS.glob("*/*.html"):
        scripts = re.findall(r'<script src="([^"]+)"', page.read_text(encoding="utf-8"))
        assert scripts.index("../lib/state.js") < scripts.index("../lib/share.js"), page.name
    assert ".bm-image-row" in (builder.STATIC_DIR / "map-full.css").read_text(encoding="utf-8")
