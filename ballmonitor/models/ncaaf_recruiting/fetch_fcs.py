"""Download FCS recruiting classes and FCS game results (for research_fcs.py).

    python -m ballmonitor.models.ncaaf_recruiting.fetch_fcs            # download what is missing
    python -m ballmonitor.models.ncaaf_recruiting.fetch_fcs --offline  # rebuild from data/raw/ only

The main recruit files (football{year}done.csv) hold few FCS commits: the 2012-2021 scrapes
caught 3-6 per FCS program a class, and the 2022-2027 On3 files hold On3-ranked recruits only
(about one per program). On3 keeps a commit list for every FCS program, ranked or not, so
this script reads them all:

1. ESPN FCS scoreboards (groups=81), seasons 2012-2025 -> data/outcomes/fcs_games.csv.
   ESPN's API has no games of the spring-2021 FCS season (the 2020 season), so 2020 holds
   only the few fall games.
2. The FCS programs = teams with >= 6 games in the FCS scoreboard in a season that are not
   FBS that season (fbs_team_srs.csv). Each is matched to its On3 organization (key and
   name, from the On3 team-targets already cached in data/raw/on3/targets/; CANON maps
   every other spelling to On3's) -> data/reference/fcs_on3_orgs.csv.
3. Each program's On3 commit list (commits/organizations/{key}?year=&sportKey=1) for
   classes 2012-2027: recruits Enrolled, Signed or Committed there (the most final status
   wins, as in fetch.program_commits; "Transferred" lists are ignored).
4. Each of those recruits' team-targets (his other schools = his offers), cached in the same
   data/raw/on3/targets/ as fetch.py's.

Writes data/recruits/football{year}_fcs.csv in the usual row format
(url, year, NAME, position, hometown, stars, committed_school, offer_1, ...), one row per
recruit on an FCS program's list. The school is the one On3 shows him committed to in his
team-targets (normally the same program). These files are NOT read by the model; research_fcs.py
merges them with the main files.
"""

from __future__ import annotations

import csv
import json
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from ballmonitor.models.ncaaf_recruiting import fetch as F
from ballmonitor.models.ncaaf_recruiting.src.data_loader import normalize_team

MODEL_DIR = Path(__file__).resolve().parent
DATA = MODEL_DIR / "data"
RAW = DATA / "raw"
SEASONS = range(2012, 2026)
CLASSES = range(2012, 2028)
ESPN_FCS = F.ESPN.replace("groups=80", "groups=81")
MIN_GAMES = 6

# Every spelling of an FCS program (ESPN's, which changed over the years, and the recruit
# files' Rivals names) -> its On3 organization name, the one name both scripts use (canon()).
CANON = {
    # ESPN
    "Bryant": "Bryant University",
    "Central Connecticut": "Central Connecticut State",
    "Dixie State": "Utah Tech",
    "East Tennessee St.": "East Tennessee State",
    "East Texas A&M": "East Texas A&M Commerce",
    "Texas A&M-Commerce": "East Texas A&M Commerce",
    "Grambling": "Grambling State",
    "Houston Baptist": "Houston Christian",
    "McNeese": "McNeese State",
    "Mercyhurst": "Mercyhurst College",
    "Nicholls": "Nicholls State",
    "Penn": "Pennsylvania",
    "Prairie View": "Prairie View A&M",
    "Presbyterian College": "Presbyterian",
    "SE Louisiana": "Southeastern Louisiana",
    "Saint Francis": "Saint Francis (PA)",
    "St Francis (PA)": "Saint Francis (PA)",
    "St. Francis (PA)": "Saint Francis (PA)",
    "Southern": "Southern University",
    "St. Thomas - Minnesota": "St. Thomas",
    "St. Thomas-Minnesota": "St. Thomas",
    "Stephen F Austin": "Stephen F. Austin",
    "Stonehill": "Stonehill College",
    "Tarleton": "Tarleton State",
    "Tennessee-Martin": "UT Martin",
    "UAlbany": "Albany",
    "UT Rio Grande Valley": "The University of Texas Rio Grande Valley",
    "VMI": "Virginia Military Institute",
    "Virginia Lynchburg": "Virginia University of Lynchburg",
    # recruit files (Rivals scrapes)
    "Virginia Military": "Virginia Military Institute",
    "Citadel": "The Citadel",
    "Tennessee-Chattanooga": "Chattanooga",
    "Dixie State College": "Utah Tech",
}


def canon(name: str) -> str:
    n = normalize_team(name)
    return CANON.get(n, n)


def build_fcs_games(offline: bool) -> list[list]:
    raw = RAW / "espn_fcs"
    rows, seen = [], set()
    for season in SEASONS:
        for st, weeks in ((2, range(1, 18)), (3, range(1, 6))):
            for wk in weeks:
                try:
                    data = F._cached(raw / f"{season}_{st}_{wk}.json",
                                     ESPN_FCS.format(season=season, st=st, wk=wk), offline)
                except Exception as exc:  # ESPN answers 502 now and then; rerun to fill in
                    print(f"  ESPN {season} {st} {wk}: {exc}", file=sys.stderr)
                    continue
                for ev in (data or {}).get("events", []):
                    if not ev.get("competitions"):
                        continue
                    comp = ev["competitions"][0]
                    if not comp["status"]["type"].get("completed") or ev["id"] in seen:
                        continue
                    teams = {c["homeAway"]: c for c in comp["competitors"]}
                    if set(teams) != {"home", "away"}:
                        continue
                    try:
                        hp, ap = int(float(teams["home"]["score"])), int(float(teams["away"]["score"]))
                    except (KeyError, TypeError, ValueError):
                        continue
                    seen.add(ev["id"])
                    rows.append([season, st, wk, ev["id"], ev.get("date", "")[:10],
                                 F.espn_name(teams["home"]["team"]["location"]),
                                 F.espn_name(teams["away"]["team"]["location"]),
                                 hp, ap, int(bool(comp.get("neutralSite")))])
    out = DATA / "outcomes" / "fcs_games.csv"
    with open(out, "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["season", "season_type", "week", "game_id", "date", "home", "away",
                    "home_points", "away_points", "neutral"])
        w.writerows(rows)
    return rows


def fcs_programs(games: list[list]) -> dict[int, set[str]]:
    """Season -> FCS programs (ESPN names): >= MIN_GAMES FCS-scoreboard games, not FBS."""
    fbs: dict[int, set[str]] = {}
    with open(DATA / "outcomes" / "fbs_team_srs.csv", newline="") as fh:
        for r in csv.DictReader(fh):
            fbs.setdefault(int(r["season"]), set()).add(normalize_team(r["team"]))
    counts: dict[int, Counter] = {}
    for g in games:
        c = counts.setdefault(int(g[0]), Counter())
        c[canon(g[5])] += 1
        c[canon(g[6])] += 1
    return {s: {t for t, n in c.items() if n >= MIN_GAMES and t not in fbs.get(s, set())}
            for s, c in counts.items()}


def on3_orgs() -> dict[str, int]:
    """On3 organization name -> key, from every cached team-targets file."""
    orgs: dict[str, int] = {}
    for path in (RAW / "on3" / "targets").glob("*.json"):
        for it in json.loads(path.read_text()).get("list", []):
            team = it.get("team") or {}
            if team.get("key"):
                orgs.setdefault(F._on3_team(team), team["key"])
    return orgs


def commit_list(key: int, year: int, offline: bool) -> dict[int, tuple[int, dict]]:
    """Recruit key -> (status rank, player record) on this program's list for the class."""
    data = F._cached(RAW / "on3_fcs" / "commits" / f"{key}_{year}.json",
                     f"{F.ON3}/commits/organizations/{key}?year={year}&sportKey=1", offline)
    out: dict[int, tuple[int, dict]] = {}
    for group in (data or {}).get("commits") or []:
        if group.get("type") not in F.COMMIT_STATUSES:
            continue
        rank = F.COMMIT_STATUSES.index(group["type"])
        for p in group.get("players") or []:
            if p.get("key") is not None and (p["key"] not in out or rank < out[p["key"]][0]):
                out[p["key"]] = (rank, p)
    return out


def main(offline: bool = False) -> None:
    games = build_fcs_games(offline)
    print(f"FCS games: {len(games)} -> data/outcomes/fcs_games.csv", flush=True)
    programs = fcs_programs(games)
    every = sorted(set().union(*programs.values()))
    orgs = on3_orgs()
    matched, missing = {}, []
    for t in every:
        (matched.__setitem__(t, (t, orgs[t])) if t in orgs else missing.append(t))
    if missing:
        print(f"no On3 organization for {len(missing)} programs: {', '.join(missing)}", flush=True)
    seasons_fcs = {t: [s for s in sorted(programs) if t in programs[s]] for t in matched}
    with open(DATA / "reference" / "fcs_on3_orgs.csv", "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["program", "on3_key", "fcs_seasons"])
        for t, (_, key) in sorted(matched.items()):
            w.writerow([t, key, " ".join(map(str, seasons_fcs[t]))])
    print(f"{len(matched)} FCS programs matched to On3 -> data/reference/fcs_on3_orgs.csv", flush=True)

    for year in CLASSES:
        jobs = [(key, year) for _, key in matched.values()]
        with ThreadPoolExecutor(F.WORKERS) as pool:
            lists = list(pool.map(lambda j: commit_list(j[0], j[1], offline), jobs))
        found: dict[int, tuple[int, dict, str]] = {}
        for (name, _), lst in zip(matched.values(), lists):
            for k, (rank, p) in lst.items():
                if k not in found or rank < found[k][0]:
                    found[k] = (rank, p, name)
        keys = sorted(found)
        with ThreadPoolExecutor(F.WORKERS) as pool:
            targets = dict(zip(keys, pool.map(lambda k: F._targets(RAW / "on3", k, offline), keys)))
        rows, with_offers = [], 0
        for k in keys:
            _, p, program = found[k]
            committed, _, offers = F._commit_and_offers(targets.get(k) or [])
            committed = committed or program
            offers = [o for o in offers if o != committed]
            with_offers += bool(offers)
            rows.append([f"https://www.on3.com/db/{p.get('slug', '')}/", year,
                         str(p.get("name", "")).strip().upper(),
                         p.get("positionAbbreviation") or "",
                         (p.get("homeTownName") or "").strip("()"),
                         int((p.get("rating") or {}).get("stars") or 0), committed, *offers])
        rows.sort(key=lambda r: (r[6], r[2]))
        with open(DATA / "recruits" / f"football{year}_fcs.csv", "w", newline="", encoding="utf-8") as fh:
            csv.writer(fh).writerows(rows)
        print(f"class {year}: {len(rows)} recruits on FCS commit lists, {with_offers} with other "
              f"schools -> data/recruits/football{year}_fcs.csv", flush=True)


if __name__ == "__main__":
    main(offline="--offline" in sys.argv)
