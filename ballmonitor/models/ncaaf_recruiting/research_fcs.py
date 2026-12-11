"""Study: can the offer model rank FCS recruiting classes, and do those ranks predict how good
an FCS program becomes?  Writes RESEARCH_FCS.md (never hand-edit it).

    python -m ballmonitor.models.ncaaf_recruiting.fetch_fcs      # FCS commit lists + FCS games
    python -m ballmonitor.models.ncaaf_recruiting.research_fcs

Data
    main     the model's own recruit files (football{year}done.csv). Few FCS commits: the
             2012-2021 scrapes hold 3-6 per FCS program a class, the 2022-2027 On3 files
             only On3-ranked recruits (about one per program).
    merged   main + every recruit on an FCS program's On3 commit list
             (football{year}_fcs.csv, fetch_fcs.py), deduplicated by On3 URL and by
             (name, school). Every spelling of a program (ESPN's, Rivals', On3's) is mapped
             to On3's name (fetch_fcs.CANON), so a program is one team in the fit and in
             the game ratings whichever source named it.

What is predicted
    For class Y, an FCS program's mean opponent-adjusted margin (simple SRS, as in
    research.py: margins capped at +-28, home edge fitted) over seasons Y..Y+3. FBS and
    FCS games are rated together, so 0 = an average FBS team. ESPN has no games of the
    spring-2021 FCS season, so season 2020 is left out and windows holding it use 3 seasons.
    Programs: FCS (>= 6 games in ESPN's FCS scoreboard, not FBS) in the class season and
    the prior one, rated in every season of the window. Classes 2013-2022 have targets.

Predictors (all known at signing)
    model    offer-model class score (Plackett-Luce prestige fit on the class's offer
             battles, every recruit, FBS and FCS; config defaults), main or merged data
    commits  how many of the program's commits are in the data (coverage is itself a signal)
    prior    the program's SRS in the last rated season before the class

Scoring
    Spearman rho within each class year vs the target, raw and after removing the part of
    the target a straight line in prior SRS explains. Walk-forward: target ~ a + b*prior
    (+ c*ln(1 + score)) fitted on classes <= Y-4 only, mean absolute error on class Y.
    Test classes 2017-2022; consecutive windows share 3 of 4 seasons, so the 6 test years
    are about 2 independent periods.
"""

from __future__ import annotations

import csv
import math
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy.stats import spearmanr

MODEL_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(MODEL_DIR))

from ballmonitor.models.ncaaf_recruiting import research as R  # noqa: E402
from ballmonitor.models.ncaaf_recruiting.fetch_fcs import canon  # noqa: E402
from src.data_loader import DataLoader  # noqa: E402
from src.elo_engine import EloEngine  # noqa: E402
from src.models import RankingMethod, Recruit  # noqa: E402

DATA = MODEL_DIR / "data"
OUT = MODEL_DIR / "RESEARCH_FCS.md"
SEASONS = [s for s in range(2012, 2026) if s != 2020]
CLASS_YEARS = range(2013, 2023)     # prior season and >= 3 target seasons exist
ALL_CLASSES = range(2012, 2028)
FIRST_TEST = 2017
THETA = {"l2_reg": 0.5, "quality_power": 1.0, "rank_decay": 0.95, "top_offers": 10}  # config.toml defaults
TOP_N = 25

def log(msg: str) -> None:
    print(msg, file=sys.stderr, flush=True)


# ------------------------------------------------------------------------------ outcomes

def load_fcs_games() -> dict[int, list]:
    games: dict[int, list] = defaultdict(list)
    with open(DATA / "outcomes" / "fcs_games.csv", newline="") as fh:
        for r in csv.DictReader(fh):
            games[int(r["season"])].append(
                (canon(r["home"]), canon(r["away"]), int(r["home_points"]), int(r["away_points"]),
                 int(r["neutral"])))
    return dict(games)


def season_ratings():
    fbs_games = {s: [(canon(h), canon(a), hp, ap, n) for h, a, hp, ap, n in gs]
                 for s, gs in R.load_games().items()}
    fbs = R.fbs_sets(fbs_games)
    fcs_games = load_fcs_games()
    ratings, fcs = {}, {}
    for s in SEASONS:
        merged = {}
        for g in fbs_games.get(s, []) + fcs_games.get(s, []):
            merged.setdefault((g[0], g[1], g[2], g[3]), g)   # games in both scoreboards once
        counts = Counter(t for g in fcs_games.get(s, []) for t in g[:2])
        fcs[s] = {t for t, n in counts.items() if n >= 6 and t not in fbs[s]}
        ratings[s] = R.srs(list(merged.values()), fbs[s] | fcs[s])
    return ratings, fcs


# ------------------------------------------------------------------------------ recruits

def _canon_recruit(r: Recruit) -> Recruit:
    committed = canon(r.committed_team) if r.committed_team else ""
    offers = []
    for o in r.offers:
        c = canon(o)
        if c != committed and c not in offers:
            offers.append(c)
    return Recruit(url=r.url, year=r.year, name=r.name, position=r.position, hometown=r.hometown,
                   stars=r.stars, committed_team=committed, offers=offers)


def _read_fcs_file(year: int) -> list[Recruit]:
    path = DATA / "recruits" / f"football{year}_fcs.csv"
    out = []
    with open(path, newline="", encoding="utf-8") as fh:
        for row in csv.reader(fh):
            if len(row) < 7 or not row[6].strip():
                continue
            out.append(Recruit(url=row[0], year=year, name=row[2].strip(), position=row[3],
                               hometown=row[4], stars=int(row[5] or 0), committed_team=row[6].strip(),
                               offers=[o.strip() for o in row[7:] if o.strip()]))
    return out


_CACHE: dict[tuple[int, str], list[Recruit]] = {}


def recruits(year: int, source: str) -> list[Recruit]:
    if (year, source) not in _CACHE:
        main = [_canon_recruit(r) for r in DataLoader(DATA).load_recruits(year)]
        rows = main
        if source == "merged":
            urls = {r.url for r in main}
            names = {(r.name.upper(), r.committed_team) for r in main}
            extra = []
            for r in map(_canon_recruit, _read_fcs_file(year)):
                key = (r.name.upper(), r.committed_team)
                if r.url in urls or key in names:
                    continue
                urls.add(r.url)
                names.add(key)
                extra.append(r)
            rows = main + extra
        _CACHE[(year, source)] = rows
    return _CACHE[(year, source)]


def scores(year: int, source: str) -> tuple[dict[str, float], dict[str, int], dict[str, int]]:
    """(class score, commits in the data, national rank among all programs) per program."""
    engine = EloEngine(method=RankingMethod.PLACKETT_LUCE, **THETA)
    res = engine.run(year, recruits(year, source))
    score = {t.name: t.total_score for t in res.teams if t.commits_count > 0}
    commits = {t.name: t.commits_count for t in res.teams}
    return score, commits, {t.name: t.rank for t in res.teams}


# --------------------------------------------------------------------------------- study

def rho(pred: dict, teams: list[str], target: dict) -> float:
    return float(spearmanr([pred.get(t, 0.0) for t in teams], [target[t] for t in teams]).statistic)


def fit(rows: list, use_score: bool) -> np.ndarray:
    X = np.array([[1.0, r["prior"]] + ([math.log1p(r["score"])] if use_score else []) for r in rows])
    return np.linalg.lstsq(X, np.array([r["target"] for r in rows]), rcond=None)[0]


def predict(b: np.ndarray, r: dict, use_score: bool) -> float:
    return float(b[0] + b[1] * r["prior"] + (b[2] * math.log1p(r["score"]) if use_score else 0.0))


def main() -> None:
    t0 = time.time()
    ratings, fcs = season_ratings()
    log(f"ratings for seasons {SEASONS[0]}-{SEASONS[-1]} (no 2020); FCS programs a season: "
        f"{min(len(v) for v in fcs.values())}-{max(len(v) for v in fcs.values())}")
    fcs_any = set().union(*fcs.values())

    # coverage: FCS commits per class in each source
    coverage = []
    for y in ALL_CLASSES:
        row = {"year": y}
        for src in ("main", "merged"):
            c = Counter(r.committed_team for r in recruits(y, src) if r.committed_team in fcs_any)
            offered = sum(1 for r in recruits(y, src) if r.committed_team in fcs_any and r.offers)
            row[src] = (sum(c.values()), offered, len(c), float(np.median([c.get(t, 0) for t in fcs.get(min(y, 2025), fcs[2025])])))
        coverage.append(row)
        log(f"class {y}: FCS commits main {row['main'][0]}, merged {row['merged'][0]}")

    per_year, rows_by = {}, {}
    for y in CLASS_YEARS:
        py = max(s for s in SEASONS if s < y)
        win = [s for s in range(y, y + 4) if s in ratings]
        teams = sorted(t for t in fcs[py] & fcs.get(y, fcs[py]) if all(t in ratings[s] for s in win))
        target = {t: float(np.mean([ratings[s][t] for s in win])) for t in teams}
        prior = {t: ratings[py][t] for t in teams}
        resid = R.residualise(target, prior, teams)
        out = {"n": len(teams), "prior_season": py, "window": win}
        for src in ("main", "merged"):
            score, commits, _ = scores(y, src)
            out[src] = {
                "covered": sum(1 for t in teams if score.get(t, 0) > 0),
                "median_commits": float(np.median([commits.get(t, 0) for t in teams])),
                "model": rho(score, teams, target), "commits": rho(commits, teams, target),
                "model_resid": rho(score, teams, resid), "commits_resid": rho(commits, teams, resid),
            }
            rows_by[(y, src)] = [{"team": t, "target": target[t], "prior": prior[t],
                                  "score": score.get(t, 0.0)} for t in teams]
        out["prior"] = rho(prior, teams, target)
        per_year[y] = out
        log(f"class {y}: n={len(teams)} rho main {out['main']['model']:.2f} merged {out['merged']['model']:.2f} "
            f"prior {out['prior']:.2f}")

    wf = {}
    for y in CLASS_YEARS:
        if y < FIRST_TEST:
            continue
        res = {}
        for src in ("main", "merged"):
            train = [r for yy in CLASS_YEARS if yy <= y - 4 for r in rows_by[(yy, src)]]
            test = rows_by[(y, src)]
            b0, b1 = fit(train, False), fit(train, True)
            mean = float(np.mean([r["target"] for r in train]))
            res["mean"] = float(np.mean([abs(r["target"] - mean) for r in test]))
            res["prior"] = float(np.mean([abs(r["target"] - predict(b0, r, False)) for r in test]))
            res[src] = float(np.mean([abs(r["target"] - predict(b1, r, True)) for r in test]))
            res[f"{src}_coef"] = b1.tolist()
        wf[y] = res

    # FBS side effect: do the extra FCS recruits move the FBS class ranks?
    fbs_sets = R.fbs_sets(R.load_games())
    fbs_shift = {}
    for y in (2016, 2020, 2024, 2026):
        _, _, rk_main = scores(y, "main")
        _, _, rk_merged = scores(y, "merged")
        fb = fbs_sets.get(min(y, 2025), set())
        teams = [t for t in rk_main if t in fb and t in rk_merged]
        ra = {t: rk_main[t] for t in teams}
        rb = {t: rk_merged[t] for t in teams}
        fbs_shift[y] = (len(teams), float(spearmanr([ra[t] for t in teams], [rb[t] for t in teams]).statistic),
                        float(np.mean([abs(ra[t] - rb[t]) for t in teams])))

    # current classes: top FCS classes, merged data
    current = {}
    for y in (2026, 2027):
        score, commits, _ = scores(y, "merged")
        fcs_now = fcs[2025]
        ranked = sorted((t for t in score if t in fcs_now), key=lambda t: -score[t])
        current[y] = [(i + 1, t, score[t], commits[t]) for i, t in enumerate(ranked[:TOP_N])], len(ranked)

    OUT.write_text(render(coverage, per_year, wf, fbs_shift, current, ratings, fcs))
    log(f"wrote {OUT.name} in {time.time() - t0:.0f}s")


# -------------------------------------------------------------------------------- report

def _m(xs) -> float:
    return float(np.mean(list(xs)))


def render(coverage, per_year, wf, fbs_shift, current, ratings, fcs) -> str:
    ys = sorted(per_year)
    L = ["# FCS recruiting classes: coverage and predictive value",
         "",
         "Generated by `research_fcs.py` (data from `fetch_fcs.py`). Do not hand-edit.",
         "",
         "## Data",
         "",
         "FCS commits per class: the model's own recruit files (*main*) and with every recruit on an",
         "FCS program's On3 commit list added (*merged*). \"with offers\" = commits whose other",
         "schools are known (the offer model learns only from those). Median = commits per FCS",
         "program.",
         "",
         "| class | main commits | with offers | programs | median | merged commits | with offers | programs | median |",
         "|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for row in coverage:
        a, b = row["main"], row["merged"]
        L.append(f"| {row['year']} | {a[0]} | {a[1]} | {a[2]} | {a[3]:.0f} | {b[0]} | {b[1]} | {b[2]} | {b[3]:.0f} |")
    n_prog = sorted(len(fcs[s]) for s in fcs)
    L += ["",
          f"FCS programs a season: {n_prog[0]}-{n_prog[-1]}. A real FCS class is roughly 20-25 signees, so",
          "even the merged data sees only part of each class.",
          "",
          "## Rank agreement with the next four seasons",
          "",
          "Spearman rho within each class year between the predictor and the program's mean SRS",
          "over seasons Y..Y+3 (\"resid\" = after removing what the prior-season SRS explains).",
          "",
          "| class | programs | prior SRS | model, main | model, merged | commits, merged | model resid, main | model resid, merged | commits resid, merged |",
          "|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for y in ys:
        o = per_year[y]
        L.append(f"| {y} | {o['n']} | {o['prior']:.2f} | {o['main']['model']:.2f} | {o['merged']['model']:.2f} | "
                 f"{o['merged']['commits']:.2f} | {o['main']['model_resid']:.2f} | {o['merged']['model_resid']:.2f} | "
                 f"{o['merged']['commits_resid']:.2f} |")
    t = [y for y in ys if y <= 2021]
    L.append(f"| **mean 2013-2021** | | {_m(per_year[y]['prior'] for y in t):.2f} | "
             f"{_m(per_year[y]['main']['model'] for y in t):.2f} | {_m(per_year[y]['merged']['model'] for y in t):.2f} | "
             f"{_m(per_year[y]['merged']['commits'] for y in t):.2f} | {_m(per_year[y]['main']['model_resid'] for y in t):.2f} | "
             f"{_m(per_year[y]['merged']['model_resid'] for y in t):.2f} | {_m(per_year[y]['merged']['commits_resid'] for y in t):.2f} |")
    better = sum(per_year[y]["merged"]["model_resid"] > per_year[y]["merged"]["commits_resid"] for y in ys)
    L += ["",
          f"Model beats the plain commit count after removing prior strength in {better} of {len(ys)} classes",
          f"(merged data). Programs with commits in the data, 2022 class: main "
          f"{per_year[2022]['main']['covered']}, merged {per_year[2022]['merged']['covered']} of {per_year[2022]['n']}.",
          "",
          "## Walk-forward error",
          "",
          "Mean absolute error (points per game) of the program's 4-season SRS; coefficients fitted",
          "on classes <= Y-4 only.",
          "",
          "| class | everyone average | prior SRS | prior + class score, main | prior + class score, merged |",
          "|---|---:|---:|---:|---:|"]
    for y in sorted(wf):
        r = wf[y]
        L.append(f"| {y} | {r['mean']:.2f} | {r['prior']:.2f} | {r['main']:.2f} | {r['merged']:.2f} |")
    w = sorted(wf)
    L.append(f"| **mean** | {_m(wf[y]['mean'] for y in w):.2f} | {_m(wf[y]['prior'] for y in w):.2f} | "
             f"{_m(wf[y]['main'] for y in w):.2f} | {_m(wf[y]['merged'] for y in w):.2f} |")
    wins_main = sum(wf[y]["main"] < wf[y]["prior"] for y in w)
    wins_merged = sum(wf[y]["merged"] < wf[y]["prior"] for y in w)
    c = wf[w[-1]]["merged_coef"]
    L += ["",
          f"Class score beats prior SRS alone in {wins_main} of {len(w)} test classes (main) and {wins_merged} of "
          f"{len(w)} (merged). Test classes {w[0]}-{w[-1]}; their 4-season windows overlap, so about",
          "2 independent periods. Fitted line for the last test class (merged): "
          f"SRS = {c[0]:.2f} + {c[1]:.2f} x prior + {c[2]:.2f} x ln(1 + score).",
          "",
          "## Effect on the FBS rankings",
          "",
          "Adding the FCS recruits also changes the prestige fit every program shares. FBS class",
          "ranks, main vs merged data:",
          "",
          "| class | FBS programs | rank correlation | mean rank change |",
          "|---|---:|---:|---:|"]
    for y, (n, r, d) in sorted(fbs_shift.items()):
        L.append(f"| {y} | {n} | {r:.3f} | {d:.1f} |")
    for y, (top, n) in sorted(current.items()):
        L += ["",
              f"## Top {TOP_N} FCS classes, {y} (merged data{', in progress' if y == 2027 else ''})",
              "",
              f"{n} FCS programs (2025 membership) with commits in the data.",
              "",
              "| rank | program | class score | commits in data |",
              "|---:|---|---:|---:|"]
        for rk, team, s, n_c in top:
            L.append(f"| {rk} | {team} | {s:.1f} | {n_c} |")
    L += ["",
          "## Caveats",
          "",
          "- Coverage is partial and uneven: On3 lists only the recruits it tracks, so a program",
          "  with more listed commits may simply be better covered. The commit count is a",
          "  benchmark for exactly that reason.",
          "- Ivy League programs give no athletic scholarships; HBCU recruiting is thinly covered.",
          "- Season 2020 is missing (ESPN has no spring-2021 FCS games), so classes 2017-2020 are",
          "  judged on 3 seasons.",
          "- Programs that moved to FBS during a window (James Madison, Sam Houston, Jacksonville",
          "  State, Kennesaw State...) keep their FBS-season ratings on the same scale.",
          "- Model parameters are the football defaults, not tuned for FCS.",
          ""]
    return "\n".join(L)


if __name__ == "__main__":
    main()
