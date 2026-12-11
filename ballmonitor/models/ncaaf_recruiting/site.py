"""Public page: every football program's recruiting class, one class year at a time: overall rank,
rank within its conference, the industry (star-rating) consensus rank, how many commits are among
the class's top 250 and top 1,000 by offers, and offense / defense /
run / pass unit ranks; and a page per FBS program (/ncaaf_recruiting/team/<team>/) with its class
rank in every year.

Football only (basketball is research-only, see config.toml [web]). Built at site-build time
from the committed recruit files; the page only displays these numbers.
"""

from __future__ import annotations

import csv
import datetime as dt
import json

from ballmonitor.core import registry
from ballmonitor.core import views as V

from .model import available_years, class_status, load_srs
from .src.position_model import PositionalRankingEngine

# ESPN team names (ncaaf_bowls/data/teams.json, which holds the 2026 conferences) that the
# recruit files spell differently.
ALIASES = {"Hawaii": "Hawai'i", "Middle Tennessee": "Middle Tennessee State", "Pittsburgh": "Pitt",
           "Sam Houston": "Sam Houston State", "UConn": "Connecticut", "UMass": "Massachusetts"}
# the quick-filter buttons above a class table: these conferences first, then the rest by name
CONF_ORDER = ("SEC", "Big Ten", "Big 12", "ACC")


# sides-table column -> the unit score it ranks (src/position_model.py)
UNIT_KEYS = {"off": "offense_score", "def": "defense_score", "run_o": "run_offense_score",
             "pass_o": "pass_offense_score", "run_d": "run_defense_score", "pass_d": "pass_defense_score"}


def _day(iso: str) -> str:
    d = dt.date.fromisoformat(iso)
    return f"{d:%b} {d.day}, {d.year}"


def conferences() -> dict[str, str]:
    """Program -> its 2026 FBS conference (recruit-file spelling); empty if the bowls data is missing."""
    try:
        teams = json.loads((registry.model_dir("ncaaf_bowls") / "data" / "teams.json").read_text())
    except (KeyError, OSError):
        return {}
    return {ALIASES.get(t["name"], t["name"]): t["conf"] for t in teams}


def consensus(data_dir, year: int) -> dict[str, int]:
    """Program -> On3 industry consensus class rank (built from the services' star ratings)."""
    path = data_dir / "benchmarks" / "consensus_team_rankings.csv"
    if not path.exists():
        return {}
    with path.open(newline="") as fh:
        return {ALIASES.get(r["team"], r["team"]): int(r["rank"])
                for r in csv.DictReader(fh) if r["sport"] == "ncaaf" and int(r["year"]) == year}


def on3_slugs(data_dir) -> dict[str, str]:
    """Program -> On3's team slug (fetch.merge_slugs), for links to its class page there."""
    path = data_dir / "reference" / "on3_team_slugs.csv"
    if not path.exists():
        return {}
    with path.open(newline="") as fh:
        return {ALIASES.get(r["team"], r["team"]): r["slug"] for r in csv.DictReader(fh) if r["sport"] == "ncaaf"}


def on3_class_url(slug: str | None, year: int) -> str | None:
    return f"https://www.on3.com/college/{slug}/football/{year}/industry-comparison-commits/" if slug else None


def _conf_buttons(rows: list[dict]) -> list[str]:
    present = {r["conf"] for r in rows if r["conf"]}
    return [c for c in CONF_ORDER if c in present] + sorted(present - set(CONF_ORDER))


def _year_views(model, year: int, conf_of: dict[str, str]) -> tuple[list[dict], dict]:
    run = model.rank_class("ncaaf", year)
    res, status = run["result"], run["status"]
    in_progress = status.get("status") == "in_progress"
    units = PositionalRankingEngine().evaluate(res).by_name
    industry = consensus(model.dir / "data", year)
    slugs = on3_slugs(model.dir / "data")

    # Listed: every FBS program with a commit, and other schools (FCS and below, whose commit
    # lists On3 covers only in part) once they have site_min_commits_other commits in the class.
    # Ranks are counted among the listed programs.
    min_other = int(model.params.site_min_commits_other)
    teams = [t for t in res.teams
             if t.commits_count > 0 and (conf_of.get(t.name) or t.commits_count >= min_other)]
    shown_rank = {t.name: i for i, t in enumerate(teams, 1)}
    # how many of each program's commits are among the class's best N by offer score
    # (site_top_tier_small / site_top_tier_large; a recruit with no competing offer never counts)
    tiers = (int(model.params.site_top_tier_small), int(model.params.site_top_tier_large))
    scored = sorted((r for r in res.recruits if r.committed_team and r.score > 0), key=lambda r: -r.score)
    top: list[dict[str, int]] = []
    for n in tiers:
        counts: dict[str, int] = {}
        for r in scored[:n]:
            counts[r.committed_team] = counts.get(r.committed_team, 0) + 1
        top.append(counts)

    # rank within conference by class score (FBS programs only)
    conf_rank: dict[str, int] = {}
    conf_size: dict[str, int] = {}
    for conf in set(conf_of.values()) - {"Independent"}:
        members = [t for t in teams if conf_of.get(t.name) == conf]   # teams is best first
        conf_rank.update({t.name: i for i, t in enumerate(members, 1)})
        conf_size.update({t.name: len(members) for t in members})

    # unit ranks, counted among the listed programs like the overall rank
    unit_rank: dict[str, dict[str, int]] = {}
    for key, attr in UNIT_KEYS.items():
        scored = [(getattr(units[t.name.lower()], attr), t.name) for t in teams if t.name.lower() in units]
        unit_rank[key] = {name: i for i, (_, name) in enumerate(sorted(scored, key=lambda x: -x[0]), 1)}

    overall, sides = [], []
    for t in teams:
        u = units.get(t.name.lower())
        overall.append({
            "rank": shown_rank[t.name],
            "team": t.name,
            "conf": conf_of.get(t.name, ""),          # plain name: the filter buttons and the team pages
            # shown: "SEC (#1/16)" = first of the conference's 16 programs in this class
            "conf_label": (f"{conf_of[t.name]} (#{conf_rank[t.name]}/{conf_size[t.name]})" if t.name in conf_rank
                           else conf_of.get(t.name, "")),
            "conf_rank": conf_rank.get(t.name),
            "industry": industry.get(t.name),
            "industry_url": on3_class_url(slugs.get(t.name), year) if industry.get(t.name) else None,
            "commits": t.commits_count,
            "top_small": top[0].get(t.name, 0),
            "top_large": top[1].get(t.name, 0),
            "score": round(float(t.total_score), 1),
        })
        sides.append({
            "rank": shown_rank[t.name],
            "team": t.name,
            **{key: unit_rank[key].get(t.name) for key in UNIT_KEYS},
        })

    # Projected strength over the class's four seasons (model.projected_strength: class rank +
    # the program's strength the season before), FBS programs, ranked nationally and in conference.
    projected = []
    latest_season = max(load_srs(model.dir / "data"), default=0)
    for t in teams:
        proj = model.projected_strength(year, t.name, t.rank) if conf_of.get(t.name) else None
        if proj:
            prior = proj["prior"]
            if not (prior and prior["seasons"]) and prior and prior["window"][-1] < latest_season:
                continue   # an earlier class of a program that was not in FBS yet: no projection
            rated = bool(prior and prior["seasons"])
            projected.append({"team": t.name, "conf": conf_of[t.name], "proj": round(proj["estimate"], 1),
                              "class_rank": shown_rank[t.name],
                              "prior": round(proj["prior_srs"], 1) if rated else None,
                              # projected next four seasons minus last season, from the rounded numbers shown
                              "change": round(round(proj["estimate"], 1) - round(proj["prior_srs"], 1), 1)
                              if rated else None})
    projected.sort(key=lambda r: -r["proj"])
    in_conf: dict[str, list[dict]] = {}
    for i, r in enumerate(projected, 1):
        r["rank"] = i
        in_conf.setdefault(r["conf"], []).append(r)
    for conf, members in in_conf.items():
        for i, r in enumerate(members, 1):
            r["conf_label"] = conf if conf == "Independent" else f"{conf} (#{i}/{len(members)})"
    effects = model.class_effects(year, {t.name: t.rank for t in res.teams if t.commits_count > 0})
    for r in projected:
        r["effect"] = round(effects[r["team"]]["effect"], 1) if r["team"] in effects else None
    proj_rank = {r["team"]: r["rank"] for r in projected}
    for r in overall:                                      # for the team pages' "Projected rank"
        r["proj_rank"] = proj_rank.get(r["team"])
    window = model.prior_strength(year, teams[0].name)     # the seasons the prior strength comes from
    prior_season = window["window"][-1] if window else None  # (the same for every team of a class)

    label = f"{year} class" + (" (still signing)" if in_progress else "")

    def rank(key: str, name: str) -> dict:
        return V.col(key, name, "int", low_first=True)

    overall_table = V.table(
        f"programs_{year}", f"{year} class rankings",
        [rank("rank", "Rank"), V.col("team", "Team", link="team"), V.col("conf_label", "Conference"),
         V.col("industry", "Industry rank", "int", low_first=True, url="industry_url"),
         V.col("commits", "Commits", "int"), V.col("top_small", f"Top-{tiers[0]:,} commits", "int"),
         V.col("top_large", f"Top-{tiers[1]:,} commits", "int"),
         V.col("score", "Class score", "number", decimals=1, bar=True)],
        overall,
        subtitle=("Commitments so far (this class is still signing). " if in_progress else "")
        + "Our rank is based on scholarship offers; Industry rank is the recruiting services' star-rating consensus. "
          "Filter by conference or click any team to see its year-by-year history.",
        note="The numbers after a conference are the class's rank among that conference's programs, so SEC (#1/16) "
             "is the best of the SEC's 16 classes. "
             "Conferences reflect 2026 FBS alignment (blank for FCS and other schools), even for earlier classes. "
             f"Schools outside FBS are listed once they have {min_other} commits in the class; their commit lists are "
             "less complete than FBS programs'. "
             "Class score totals a school's commits, best first, with each extra commit counting a little less. "
             f"Top-{tiers[0]:,} and top-{tiers[1]:,} commits: how many of the school's commits are among the "
             f"{tiers[0]:,} and {tiers[1]:,} best in the class by their scholarship offers"
             + (" (of the recruits committed so far)." if in_progress else "."),
        search=True, page_size=25, quick_filters=("conf", _conf_buttons(overall), "Conference"),
        show_title=False)   # the class dropdown right above says which year (owner, 2026-11-23)
    sides_table = V.table(
        f"units_{year}", f"{year} class by side of the ball",
        [rank("rank", "Overall"), V.col("team", "Team", link="team"), rank("off", "Offense"), rank("def", "Defense"),
         rank("run_o", "Run offense"), rank("pass_o", "Pass offense"), rank("run_d", "Run defense"),
         rank("pass_d", "Pass defense")],
        sides,
        subtitle="How each class stacks up on offense, defense, and the run and pass games.",
        note="Each recruit contributes to the units tied to his position—quarterbacks and receivers mostly to the "
             "passing game, running backs and linemen to both, and so on—using the same diminishing-weight sum as the overall class score.",
        search=True, page_size=25, show_title=False)   # its tab names it
    projected_table = V.table(
        f"projected_{year}", f"Projected strength, {year}-{year + 3} seasons",
        [rank("rank", "Rank"), V.col("team", "Team", link="team"), V.col("conf_label", "Conference"),
         V.col("proj", "Projected strength", "signed", decimals=1),
         V.col("prior", f"{prior_season} strength", "signed", decimals=1),
         V.col("change", f"Change from {prior_season}", "signed", decimals=1),
         V.col("effect", "Class effect", "signed", decimals=1),
         rank("class_rank", f"{year} class rank")],
        projected,
        subtitle=f"How good each FBS team is expected to be over the {year}-{year + 3} seasons, from this recruiting "
                 f"class and how good the team was in {prior_season}.",
        note="Strength is points per game better (+) or worse (-) than an average FBS team, after adjusting for "
             f"opponents. The projection combines the class rank with the team's {prior_season} strength; the typical "
             f"miss is about {float(model.params.site_projection_miss):g} points per game, so teams a point or two apart "
             f"are a toss-up. Change from {prior_season} is the projection minus the {prior_season} strength: the "
             "best teams usually show a drop and the worst a rise, because teams drift back toward average. "
             "Class effect is the number to judge a class by: how many points per game it adds (+) or costs (-) "
             "compared with the class that teams at the same level usually sign, where a team's level is its "
             "strength over the last four seasons with recent seasons counting most. "
             "The numbers after a conference are the team's projected rank within it. A team with no "
             f"{prior_season} strength shown is new to FBS and starts from a typical newcomer's level."
             + (f" The {prior_season} season counts games through the conference championships."
                if prior_season == model.params.site_live_season else ""),
        search=True, page_size=25, quick_filters=("conf", _conf_buttons(projected), "Conference"),
        show_title=False,   # its tab names it
    ) if projected and prior_season else None

    top = sorted(teams, key=lambda t: t.rank)
    leaders = [t.name for t in top[:3]]
    counts: dict[str, int] = {}
    for t in top[:25]:
        if conf_of.get(t.name) and conf_of[t.name] != "Independent":
            counts[conf_of[t.name]] = counts.get(conf_of[t.name], 0) + 1
    by_conf = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    intro = (f"No. 1: {leaders[0]}, then {leaders[1]} and {leaders[2]}. Top-25 classes: "
             + ", ".join(f"{c} {n}" for c, n in by_conf[:4]) + ".")
    tabbed = [(name, v) for name, v in (("Class rankings", overall_table), ("Projected strength", projected_table),
                                        ("Offense and defense", sides_table)) if v]
    return [v for _, v in tabbed], {"tabs": [name for name, _ in tabbed],"label": label, "status": status, "leaders": leaders,
                                           "in_progress": in_progress, "intro": intro, "rows": overall,
                                           "tiers": tiers}


def _team_option(name: str, conf: str, history: list[tuple[int, dict, bool]], tiers: tuple[int, int]) -> dict:
    """One program's classes, newest first: our rank, its rank in the conference, the industry
    rank and how far apart the two are, as a table and a line chart (No. 1 at the top)."""
    rows = []
    for year, r, in_progress in history:
        gap = r["industry"] - r["rank"] if r["industry"] else None
        rows.append({"year": f"{year}" + (" (still signing)" if in_progress else ""), "rank": r["rank"],
                     "conf_rank": r["conf_rank"], "industry": r["industry"], "industry_url": r.get("industry_url"),
                     "gap": gap, "proj_rank": r.get("proj_rank"), "commits": r["commits"],
                     "top_small": r["top_small"], "top_large": r["top_large"]})
    table = V.table(
        f"classes_{V.slug(name)}", "Class rank by year",
        [V.col("year", "Class"), V.col("rank", "Rank", "int", low_first=True),
         V.col("conf_rank", "Rank in conf.", "int", low_first=True),
         V.col("industry", "Industry rank", "int", low_first=True, url="industry_url"),
         V.col("gap", "Ours vs. industry", "signed", decimals=0),
         V.col("proj_rank", "Projected rank", "int", low_first=True), V.col("commits", "Commits", "int"),
         V.col("top_small", f"Top-{tiers[0]:,} commits", "int"),
         V.col("top_large", f"Top-{tiers[1]:,} commits", "int")],
        rows,
        subtitle="Ours vs. industry: how many places higher we rank the class than the star-rating consensus does; "
                 "negative means lower.",
        note="Projected rank: where the team ranks among FBS teams in projected strength over that class's four "
             "seasons (the class plus how good the team was the season before; see the Projected strength table "
             "for the class). Conference ranks use 2026 conference alignment across every year. "
             f"Top-{tiers[0]:,} and top-{tiers[1]:,} commits: how many of the class's commits were among the "
             f"{tiers[0]:,} and {tiers[1]:,} best that year by their scholarship offers.")
    old = sorted(history)   # oldest first, for the chart
    ours = [(y, r["rank"]) for y, r, _ in old]
    industry = [(y, r["industry"]) for y, r, _ in old if r["industry"]]
    worst = max([rk for _, rk in ours] + [rk for _, rk in industry])
    chart = V.line(
        f"trend_{V.slug(name)}", "Class rank over the years",
        [V.series("Our rank", ours)] + ([V.series("Industry rank", industry)] if industry else []),
        x_label="Class", y_label="Rank (No. 1 at the top)", y_fmt="int", y_min=1, y_max=max(worst, 10), y_reverse=True,
        x_ticks=[(y, str(y)) for y, _ in ours if y % 2 == old[-1][0] % 2])
    newest_year, newest, newest_open = history[0]
    best = min(history, key=lambda h: (h[1]["rank"], -h[0]))
    avg = sum(r["rank"] for _, r, _ in history) / len(history)
    intro = (f"{name}{f' ({conf})' if conf else ''}: No. {newest['rank']} in {newest_year}"
             + (" so far" if newest_open else "")
             + f"; best class No. {best[1]['rank']} ({best[0]}); average rank {avg:.0f} over {len(history)} classes.")
    return V.option(name, [chart, table], intro=intro)


def page(model) -> dict:
    data = model.dir / "data"
    years = sorted(available_years(data, "ncaaf"), reverse=True)
    conf_of = conferences()
    options, fetched, infos = [], "", {}
    history: dict[str, list[tuple[int, dict, bool]]] = {}   # FBS program -> its classes, newest first
    for year in years:
        group, info = _year_views(model, year, conf_of)
        infos[year] = info
        for r in info["rows"]:
            if r["conf"]:
                history.setdefault(r["team"], []).append((year, r, info["in_progress"]))
        options.append(V.option(info["label"], group, intro=info["intro"], tabs=info["tabs"]))
        if info["status"].get("status") == "in_progress" and info["status"].get("fetched"):
            fetched = fetched or info["status"]["fetched"]

    newest = years[0]
    status = class_status(data, "ncaaf", newest)
    if status.get("status") == "in_progress" and fetched:
        updated = f"{newest} class as of {_day(fetched)}"   # short: it's a chip on the home card
    else:
        updated = f"Classes {years[-1]}-{newest}, final"

    lead = infos[newest]["leaders"]
    headline = (f"{lead[0]} has the No. 1 {newest} class"
                + (" so far" if infos[newest]["in_progress"] else "")
                + f"; {lead[1]} and {lead[2]} are next.")

    by_year = V.picker(
        "by_year", "Recruiting classes by year", "Class", options, find=False,
        subtitle="Choose a class year to see overall, conference, and industry rankings, plus offense and defense breakdowns."
                 + (f" The {newest} class is still signing; {years[1]} and earlier are final."
                    if status.get("status") == "in_progress" else ""))

    team_picker = V.picker(
        "team", "Team by team", "Team",
        [_team_option(name, conf_of.get(name, ""), h, infos[newest]["tiers"])
         for name, h in sorted(history.items())],
        subtitle="See how one FBS program's classes have ranked over time compared to the industry consensus.",
        # starts on site_default_team (South Carolina), else the newest class's leader
        default=sorted(history).index(model.params.site_default_team) if model.params.site_default_team in history
        else sorted(history).index(lead[0]) if lead[0] in history else 0)

    return V.page(
        title="College football recruiting rankings",
        summary=f"Every college football recruiting class from {years[-1]} to {newest}, ranked from scholarship offers "
                "alone, with no star ratings: overall, by conference, and by offense and defense.",
        fill={"first_year": years[-1], "last_year": newest},
        sport="College football",
        order=1,
        updated=updated,
        headline=headline,
        how=("Instead of relying on star ratings, we look at which coaches wanted each player. A recruit's score "
             "adds up the strength of the 10 strongest programs that offered him a scholarship and didn't land him, "
             "so a longer list of weaker offers adds nothing. Program strength is solved across every recruiting "
             "battle in the class at the same time. Offer lists come from On3 (and can be incomplete for lower-rated "
             "players). We show On3's consensus industry rank alongside ours for comparison. These cover high school "
             "recruiting classes only, not transfer portal additions."),
        views=[by_year, team_picker],
    )
