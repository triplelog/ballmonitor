"""Study: do the recruits with the best offer lists reach the NFL draft as often as the
recruiting services' top recruits?  Writes RESEARCH_DRAFT.md (never hand-edit it).

    python -m ballmonitor.models.ncaaf_recruiting.research_draft            # downloads the picks once
    python -m ballmonitor.models.ncaaf_recruiting.research_draft --offline  # from data/outcomes/ only

Question
    Can offers alone name a "5-star" tier (the class's top 50) and a "4-star" tier (the top
    250) as well as the services do? The team-level study (RESEARCH_STARS.md) cannot tell
    which players are better; the draft can.

Data
    Recruits   the class files, classes 2012-2021, every committed recruit, with his offer score
               (the offers-only model's, default settings) and the services' industry rating
               (football_recruit_ratings.csv; src/ratings.py) and file stars.
    Draft      nflverse draft picks (github.com/nflverse/nflverse-data, release draft_picks;
               CC BY 4.0), drafts 2015-2026 -> data/outcomes/nfl_draft_picks.csv.
    A class-Y recruit can be drafted in drafts Y+3..Y+6 (Y+3 = after his third season). Class
    2021 has three of the four (2024-2026), so its few sixth-year picks are missing; classes
    after 2021 are left out (their drafts are still to come).

Matching (by name; there is no shared id)
    A pick and a recruit match when their names agree (src.ratings.name_key: case, punctuation
    and Jr./III dropped) and the draft falls in the recruit's window. When several recruits
    could be the pick, or several picks the recruit, the one whose committed school is the
    pick's college wins; still tied -> no match (counted in the report). Transfers keep their
    match as long as the name is unique. Undrafted players who made a roster are not counted.

Tiers (within each class)
    offers   rank by offer score: top 50, 51-250, 251-400
    rating   rank by industry rating (recruits with a rating of their own): same cuts
    stars    the class file's stars: 5, 4 (Rivals stars 2012-2021)
    Ties in the offer score at a cut are broken by the file's order (stars, then name), which
    could favour the offers side slightly at the edge; the report counts them.
"""

from __future__ import annotations

import csv
import sys
import time
import urllib.request
from collections import defaultdict
from pathlib import Path

import numpy as np

MODEL_DIR = Path(__file__).resolve().parent
if str(MODEL_DIR) not in sys.path:
    sys.path.insert(0, str(MODEL_DIR))

import research_stars as RS  # noqa: E402
from src.data_loader import normalize_team  # noqa: E402
from src.ratings import name_key  # noqa: E402

DATA = MODEL_DIR / "data"
PICKS = DATA / "outcomes" / "nfl_draft_picks.csv"
RAW = DATA / "raw" / "nflverse" / "draft_picks.csv"
URL = "https://github.com/nflverse/nflverse-data/releases/download/draft_picks/draft_picks.csv"
CLASSES = range(2012, 2022)
WINDOW = (3, 6)                 # drafts Y+3 .. Y+6
DRAFTS = range(CLASSES.start + WINDOW[0], 2027)
CUTS = [("top 50", 0, 50), ("51-250", 50, 250), ("251-400", 250, 400)]
WIDE = [250, 500, 1000, 1500]   # offers top N: which sizes make a useful tier (the page shows 250 and 1,000)
TOP_PICK = 100                  # "early pick" = one of the first 100
BOOT = 2000                     # bootstrap resamples (over classes) for the differences
SEED = 7
# nflverse college names -> the recruit files', where "St." -> "State" is not enough
COLLEGE_ALIASES = {"Boston Col.": "Boston College", "Middle Tenn. St.": "Middle Tennessee State",
                   "S.F. Austin": "Stephen F. Austin", "Southern Miss": "Southern Miss",
                   "Mississippi": "Ole Miss", "Pittsburgh": "Pitt", "Central Florida": "UCF",
                   "Texas-San Antonio": "UTSA", "Louisiana St.": "LSU", "Southern California": "USC",
                   "Brigham Young": "BYU", "Texas Christian": "TCU", "Southern Methodist": "SMU"}


def college(name: str) -> str:
    name = COLLEGE_ALIASES.get(name, name)
    if name.endswith(" St."):
        name = name[:-4] + " State"
    return normalize_team(name)


def build_picks(offline: bool) -> list[dict]:
    """data/outcomes/nfl_draft_picks.csv: drafts 2015-2026 from nflverse (columns season,
    round, pick, name, position, college)."""
    if not PICKS.exists() or (RAW.exists() and RAW.stat().st_mtime > PICKS.stat().st_mtime):
        if not RAW.exists():
            if offline:
                raise SystemExit(f"{PICKS} is missing; run without --offline once")
            RAW.parent.mkdir(parents=True, exist_ok=True)
            with urllib.request.urlopen(urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"}),
                                        timeout=120) as res:
                RAW.write_bytes(res.read())
        with open(RAW, newline="", encoding="utf-8") as fh:
            rows = [[r["season"], r["round"], r["pick"], r["pfr_player_name"], r["position"], r["college"]]
                    for r in csv.DictReader(fh) if int(r["season"]) in DRAFTS]
        with open(PICKS, "w", newline="", encoding="utf-8") as fh:
            w = csv.writer(fh)
            w.writerow(["season", "round", "pick", "name", "position", "college"])
            w.writerows(rows)
    with open(PICKS, newline="", encoding="utf-8") as fh:
        return [{**r, "season": int(r["season"]), "round": int(r["round"]), "pick": int(r["pick"])}
                for r in csv.DictReader(fh)]


def match(recruits: dict[int, list], picks: list[dict]) -> tuple[dict[int, dict], dict]:
    """id(recruit) -> pick. See the module docstring for the rules."""
    by_name = defaultdict(list)
    for y, rs in recruits.items():
        for r in rs:
            by_name[name_key(r.name)].append((y, r))
    matched: dict[int, dict] = {}
    stats = {"picks": len(picks), "matched": 0, "no_recruit": 0, "ambiguous": 0}
    claims = defaultdict(list)          # id(recruit) -> picks that chose him
    for p in picks:
        cands = [(y, r) for y, r in by_name.get(name_key(p["name"]), [])
                 if y + WINDOW[0] <= p["season"] <= y + WINDOW[1]]
        if len(cands) > 1:
            same = [(y, r) for y, r in cands if r.committed_team == college(p["college"])]
            cands = same if len(same) == 1 else []
            if not cands:
                stats["ambiguous"] += 1
                continue
        if not cands:
            stats["no_recruit"] += 1
            continue
        claims[id(cands[0][1])].append((p, cands[0][1]))
    for rid, lst in claims.items():
        if len(lst) > 1:                # two picks, one recruit: the one from his school
            lst = [(p, r) for p, r in lst if r.committed_team == college(p["college"])]
            if len(lst) != 1:
                stats["ambiguous"] += len(claims[rid])
                continue
        matched[rid] = lst[0][0]
        stats["matched"] += 1
    return matched, stats


def main(offline: bool = False) -> None:
    t0 = time.time()
    picks = build_picks(offline)
    data = {y: RS.ClassData(y) for y in CLASSES}
    recruits = {y: [r for r, _, _ in data[y].rows] for y in CLASSES}
    matched, stats = match(recruits, picks)
    print(f"picks {stats['picks']}, matched {stats['matched']}, no recruit {stats['no_recruit']}, "
          f"ambiguous {stats['ambiguous']}", flush=True)

    def outcome(r) -> tuple[int, int, int]:
        p = matched.get(id(r))
        return (1, int(p["pick"] <= TOP_PICK), int(p["round"] == 1)) if p else (0, 0, 0)

    # tiers per class: name -> list of recruits
    tiers: dict[int, dict[str, list]] = {}
    ties = {}
    for y in CLASSES:
        rows = data[y].rows
        by_offer = [r for r, _, _ in sorted(rows, key=lambda x: -x[2])]
        by_rating = sorted((r for r, _, _ in rows if not r.rating_imputed), key=lambda r: -r.rating)
        score = {id(r): q for r, _, q in rows}
        t = {}
        for label, lo, hi in CUTS:
            t[f"offers {label}"] = by_offer[lo:hi]
            t[f"rating {label}"] = by_rating[lo:hi]
        t["5 stars"] = [r for r, _, _ in rows if r.stars == 5]
        t["4 stars"] = [r for r, _, _ in rows if r.stars == 4]
        t["3 stars"] = [r for r, _, _ in rows if r.stars == 3]
        t["everyone else in the class"] = by_offer[400:]
        for n in (50, 250):
            a, b = {id(r) for r in by_offer[:n]}, {id(r) for r in by_rating[:n]}
            t[f"both top {n}"] = [r for r in by_offer[:n] if id(r) in b]
            t[f"offers top {n} only"] = [r for r in by_offer[:n] if id(r) not in b]
            t[f"rating top {n} only"] = [r for r in by_rating[:n] if id(r) not in a]
            edge = score[id(by_offer[n - 1])]
            ties[(y, n)] = sum(1 for r in by_offer if score[id(r)] == edge)
        tiers[y] = t

    names = list(tiers[CLASSES.start])
    summary = {}
    for name in names:
        per_class = {y: np.array([outcome(r) for r in tiers[y][name]] or [(0, 0, 0)]) for y in CLASSES}
        pooled = np.concatenate([per_class[y] for y in CLASSES if tiers[y][name]])
        summary[name] = {"n": sum(len(tiers[y][name]) for y in CLASSES), "rates": pooled.mean(axis=0),
                         "by_class": {y: per_class[y].mean(axis=0) if tiers[y][name] else None for y in CLASSES}}

    # differences with a bootstrap over classes (the classes are the independent units)
    rng = np.random.default_rng(SEED)
    years = list(CLASSES)

    def diff(a: str, b: str) -> dict:
        def rate(name: str, ys) -> np.ndarray:
            return np.concatenate([np.array([outcome(r) for r in tiers[y][name]]) for y in ys
                                   if tiers[y][name]]).mean(axis=0)
        point = rate(a, years) - rate(b, years)
        boots = np.array([rate(a, ys) - rate(b, ys)
                          for ys in (rng.choice(years, len(years)) for _ in range(BOOT))])
        wins = sum(1 for y in years if summary[a]["by_class"][y] is not None
                   and summary[b]["by_class"][y] is not None
                   and summary[a]["by_class"][y][0] > summary[b]["by_class"][y][0])
        return {"point": point, "lo": np.percentile(boots, 2.5, axis=0), "hi": np.percentile(boots, 97.5, axis=0),
                "wins": wins}

    pairs = [("offers top 50", "rating top 50"), ("offers top 50", "5 stars"),
             ("offers 51-250", "rating 51-250"), ("offers 251-400", "rating 251-400"),
             ("offers top 50 only", "rating top 50 only"), ("offers top 250 only", "rating top 250 only")]
    diffs = {p: diff(*p) for p in pairs}

    # by position group: does the offers top 250 miss some positions?
    pos = defaultdict(lambda: defaultdict(list))
    for y in CLASSES:
        for name in ("offers top 50", "rating top 50", "offers 51-250", "rating 51-250"):
            for r in tiers[y][name]:
                pos[group(r.position)][name].append(outcome(r)[0])

    # wider tiers: drafted rate inside / outside the offers top N, and how well a program's
    # count of top-N commits ranks its next four seasons (research.py's target, classes 2012-2022)
    import research as R
    from collections import Counter
    from scipy.stats import spearmanr
    targets, _ = R.build_targets(R.load_games())
    extra = {y: RS.ClassData(y) for y in targets if y not in data}
    wide = {}
    for n in WIDE:
        inside, outside, rho = [], [], {}
        for y in sorted(targets):
            rows = sorted((data.get(y) or extra[y]).rows, key=lambda x: -x[2])
            in_top = Counter(r.committed_team for r, _, q in rows[:n] if q > 0)
            teams = sorted({r.committed_team for r, _, _ in rows} & set(targets[y]))
            rho[y] = float(spearmanr([in_top.get(t, 0) for t in teams], [targets[y][t] for t in teams]).statistic)
            if y in CLASSES:
                inside += [outcome(r)[0] for r, _, _ in rows[:n]]
                outside += [outcome(r)[0] for r, _, _ in rows[n:]]
        tests = [y for y in sorted(targets) if y >= 2017]
        wide[n] = {"inside": float(np.mean(inside)), "outside": float(np.mean(outside)),
                   "rho_all": float(np.mean(list(rho.values()))), "rho_test": float(np.mean([rho[y] for y in tests])),
                   "with_offers": min(sum(1 for _, _, q in (data.get(y) or extra[y]).rows if q > 0) for y in targets)}

    print(f"finished in {time.time() - t0:.0f}s", flush=True)
    (MODEL_DIR / "RESEARCH_DRAFT.md").write_text(render(stats, summary, diffs, ties, pos, tiers, wide))


def group(position: str) -> str:
    p = position.upper()
    if p in ("QB", "PRO", "DUAL"):
        return "QB"
    if p in ("OL", "OT", "OG", "OC", "IOL", "C", "G", "T"):
        return "Offensive line"
    if p in ("DE", "DT", "DL", "EDGE", "SDE", "WDE"):
        return "Defensive line"
    if p in ("LB", "ILB", "OLB"):
        return "Linebacker"
    if p in ("CB", "S", "DB"):
        return "Defensive back"
    if p in ("WR", "TE", "RB", "APB", "FB"):
        return "Receiver / back / tight end"
    return "Athlete / other"


def render(stats, summary, diffs, ties, pos, tiers, wide) -> str:
    def pct(x: float) -> str:
        return f"{100 * x:.1f}%"

    def row(name: str) -> str:
        s = summary[name]
        return f"| {name} | {s['n']} | {pct(s['rates'][0])} | {pct(s['rates'][1])} | {pct(s['rates'][2])} |"

    head = ["| group | recruits | drafted | first 100 picks | first round |", "|---|---:|---:|---:|---:|"]
    L = [
        "# RESEARCH — offer tiers against the NFL draft (football)",
        "",
        "_Generated by `python -m ballmonitor.models.ncaaf_recruiting.research_draft`; do not edit by hand._",
        "",
        "**Question.** Can offers alone name a 5-star tier (a class's top 50) and a 4-star tier (its top",
        "250) as well as the recruiting services? Measured by who was drafted.",
        "",
        f"**Data.** Classes {CLASSES.start}–{CLASSES.stop - 1} ({len(CLASSES)} classes), every committed recruit in the class files; NFL",
        f"drafts {DRAFTS.start}–{DRAFTS.stop - 1} from nflverse. A class-Y recruit counts as drafted if picked in drafts",
        f"Y+{WINDOW[0]}..Y+{WINDOW[1]}. Of {stats['picks']} picks, {stats['matched']} ({stats['matched'] / stats['picks']:.0%}) were matched to a recruit by name, "
        f"{stats['no_recruit']} have no recruit of that name in the window (mostly players from classes before {CLASSES.start} or",
        f"after {CLASSES.stop - 1} in the first and last drafts; in drafts 2017–2024 about four picks in five match; the rest",
        f"are walk-ons, small-school and foreign players and different spellings) and {stats['ambiguous']} were left out as",
        "ambiguous. Unmatched picks lower every group's rate a little.",
        "",
        "## Draft rates by tier",
        "",
        *head,
        *(row(n) for n in ("offers top 50", "rating top 50", "5 stars")),
        *(row(n) for n in ("offers 51-250", "rating 51-250", "4 stars")),
        *(row(n) for n in ("offers 251-400", "rating 251-400", "3 stars", "everyone else in the class")),
        "",
        "\"rating\" = the services' industry rating (recruits with a rating of their own); stars are the",
        "class file's (Rivals). \"Everyone else\" = recruits outside the offers top 400.",
        "",
        "## Offers minus services",
        "",
        f"Difference in rate, percentage points, with a 95% interval from a bootstrap over the {len(CLASSES)} classes",
        "(the classes are the independent units). \"Classes ahead\" = classes in which the first group's",
        "drafted rate is higher.",
        "",
        "| comparison | drafted | first 100 picks | first round | classes ahead |",
        "|---|---:|---:|---:|---:|",
    ]
    for (a, b), d in diffs.items():
        cells = " | ".join(f"{100 * d['point'][i]:+.1f} ({100 * d['lo'][i]:+.1f} to {100 * d['hi'][i]:+.1f})" for i in range(3))
        L.append(f"| {a} − {b} | {cells} | {d['wins']}/{len(CLASSES)} |")
    L += [
        "",
        "## Where the two lists disagree",
        "",
        *head,
        *(row(n) for n in ("both top 50", "offers top 50 only", "rating top 50 only",
                           "both top 250", "offers top 250 only", "rating top 250 only")),
        "",
        "## By class: drafted rate",
        "",
        "| class | offers top 50 | rating top 50 | 5 stars | offers 51-250 | rating 51-250 | 4 stars | tied at offer cut 50 / 250 |",
        "|---|---:|---:|---:|---:|---:|---:|---|",
    ]
    for y in CLASSES:
        cells = []
        for n in ("offers top 50", "rating top 50", "5 stars", "offers 51-250", "rating 51-250", "4 stars"):
            v = summary[n]["by_class"][y]
            cells.append("–" if v is None else pct(v[0]))
        L.append(f"| {y} | " + " | ".join(cells) + f" | {ties[(y, 50)]} / {ties[(y, 250)]} |")
    L += [
        "",
        "## By position: drafted rate",
        "",
        "| position | offers top 50 (n) | rating top 50 (n) | offers 51-250 (n) | rating 51-250 (n) |",
        "|---|---:|---:|---:|---:|",
    ]
    for g in sorted(pos, key=lambda g: -len(pos[g]["rating 51-250"])):
        cells = []
        for n in ("offers top 50", "rating top 50", "offers 51-250", "rating 51-250"):
            v = pos[g][n]
            cells.append(f"{pct(float(np.mean(v)))} ({len(v)})" if v else "–")
        L.append(f"| {g} | " + " | ".join(cells) + " |")
    def top(names: tuple) -> float:
        n = sum(summary[k]["n"] for k in names)
        return sum(summary[k]["n"] * summary[k]["rates"][0] for k in names) / n

    t50, r50 = summary["offers top 50"]["rates"], summary["rating top 50"]["rates"]
    t250, r250 = summary["offers 51-250"]["rates"], summary["rating 51-250"]["rates"]
    o_only, r_only = summary["offers top 50 only"]["rates"], summary["rating top 50 only"]["rates"]
    L += [
        "",
        "## Wider offer tiers",
        "",
        "For the page's counts of top commits (`site_top_tier_small`, `site_top_tier_large`). Drafted rate of",
        f"recruits inside and outside the offers top N (classes {CLASSES.start}–{CLASSES.stop - 1}), and the Spearman ρ within a",
        "class year between a program's number of top-N commits and its mean SRS over the next four seasons",
        "(research.py's target; all classes 2012–2022 and test classes 2017–2022).",
        "",
        "| offers top N | drafted inside | drafted outside | count vs 4-season SRS, all classes | test classes |",
        "|---:|---:|---:|---:|---:|",
        *(f"| {n:,} | {pct(w['inside'])} | {pct(w['outside'])} | {w['rho_all']:.3f} | {w['rho_test']:.3f} |"
          for n, w in wide.items()),
        "",
        f"The smallest class file has {min(w['with_offers'] for w in wide.values()):,} recruits with a competing offer, so a top 1,500 would",
        "be nearly all of them there.",
        "",
        "## Reading",
        "",
        f"- **Top 50.** {pct(t50[0])} of the offers top 50 were drafted and {pct(t50[2])} went in the first round; the "
        f"services' top 50: {pct(r50[0])} and {pct(r50[2])}. Where the lists disagree, the services' picks were drafted "
        f"{pct(r_only[0])} of the time ({pct(r_only[2])} first round) and the offers' picks {pct(o_only[0])} ({pct(o_only[2])}).",
        f"- **51–250.** Offers {pct(t250[0])} drafted, services {pct(r250[0])}; first 100 picks {pct(t250[1])} vs {pct(r250[1])}.",
        f"- **Whole top 250.** Offers {pct(top(('offers top 50', 'offers 51-250')))} drafted, services {pct(top(('rating top 50', 'rating 51-250')))}; "
        f"the 4- and 5-star recruits together ({(summary['5 stars']['n'] + summary['4 stars']['n']) // len(CLASSES)} a class) {pct(top(('5 stars', '4 stars')))}. "
        f"A recruit only the offers put in the top 250 was drafted {pct(summary['offers top 250 only']['rates'][0])} of the time, "
        f"one only the services put there {pct(summary['rating top 250 only']['rates'][0])}.",
        "- **So:** offers alone do not find the 5-star tier (the offers top 50 is drafted about as often as the "
        "services' 51–250), and an offers top 250 is roughly a 4-star-level group on average but a clearly "
        "weaker pick than the services' own top 250. Other offers-only scores tried (only the strongest 3 or 5 "
        "offers, number of offers from the 10 or 25 strongest programs, adding the school he chose) moved the "
        "top-50 drafted rate by at most 3 points.",
        "",
        "## Caveats",
        "",
        "- Name matching: a recruit who changed the spelling of his name, or shares it with another recruit",
        "  in the window at another school, is missed.",
        "- The draft measures NFL value, not college value, and positions are drafted at different rates.",
        f"- Class {CLASSES.stop - 1} lacks its fourth draft year ({CLASSES.stop - 1 + WINDOW[1]}).",
        "- Offer lists were scraped after signing; a recruit's list reflects his whole recruitment.",
        "- Ratings for classes before 2021 were compiled by On3 after the fact from the services' final",
        "  ratings.",
        "",
    ]
    return "\n".join(L)


if __name__ == "__main__":
    main(offline="--offline" in sys.argv)
