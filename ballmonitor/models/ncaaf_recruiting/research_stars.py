"""Study: does mixing the recruiting services' stars or ratings into a recruit's offer score
rank football classes better?  Writes RESEARCH_STARS.md (never hand-edit it).

    python -m ballmonitor.models.ncaaf_recruiting.research_stars

Same data, target, metric and walk-forward rule as research.py: Spearman rank correlation
within a class year between the class score and the program's mean SRS over seasons Y..Y+3,
classes 2012-2022; for test class Y a setting is chosen on classes <= Y-4 only. Program
strengths (the Plackett-Luce fit) and the class sum (rank_decay) are the defaults throughout;
only the recruit's score changes.

Two kinds of information about a recruit beyond his offers:
    stars    the star count in the recruit files (Rivals stars 2012-2021, 1 = unrated; On3
             consensus stars from 2022, when the files hold On3-ranked recruits only)
    rating   On3's industry rating, 0-100 (the average of 247Sports, Rivals, ESPN and On3),
             data/recruits/football_recruit_ratings.csv, matched by src/ratings.py; a recruit
             On3 does not list gets the typical rating of his star count. Classes before 2021
             were compiled by On3 after the fact from the services' final ratings.

Ideas (the first setting of each is the offers-only default):
    star_credit      a recruit with no competing offer scores `credit` x the mean offer score
                     of the class's recruits with his star count (he scores 0 by default)
    star_shrink      every recruit: (n x offer score + k x star mean) / (n + k), n = his
                     competing offers; few offers lean on the stars
    star_power       offer score x (stars / 3) ^ power (from RESEARCH_VARIANTS.md)
    rating_weight    the model's blended score: offer_score^(1-w) x rating_score^w for
                     recruits with a competing offer (formulas rating_score and
                     blended_recruit_score), none for the rest
    rating_credit    at rating_weight 0.5: a recruit with no competing offer scores
                     `credit` x rating_score (param no_offer_rating_credit)
"""

from __future__ import annotations

import math
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np

MODEL_DIR = Path(__file__).resolve().parent
if str(MODEL_DIR) not in sys.path:
    sys.path.insert(0, str(MODEL_DIR))

import research as R  # noqa: E402
import research_variants as RV  # noqa: E402
from src.ratings import attach_ratings, fit_rating_line  # noqa: E402

DATA = MODEL_DIR / "data"
DEFAULTS = R.DEFAULTS
BLEND_WEIGHT = 0.5          # config blend_rating_weight
FAMILIES = {
    "star_credit": [0.0, 0.25, 0.5, 1.0],
    "star_shrink": [0.0, 1.0, 2.0, 4.0],
    "star_power": [0.0, 0.5, 1.0, 2.0],
    "rating_weight": [0.0, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 1.0],
    "rating_credit": [0.0, 0.25, 0.5, 1.0],
}
WHAT = {
    "star_credit": "no competing offer: credit x the class's mean offer score for his stars",
    "star_shrink": "(n x offer score + k x star mean) / (n + k), n = competing offers",
    "star_power": "offer score x (stars / 3) ^ power",
    "rating_weight": "offer_score^(1-w) x rating_score^w (the blended ranking; w = 0.5 in config)",
    "rating_credit": "blended at w = 0.5, and no competing offer: credit x rating_score",
}
CONSENSUS_SHARES = [0.25, 0.5, 0.75]   # team level: share of ln(consensus rank) mixed with ln(blended rank)
LOG: list[str] = []


def log(msg: str) -> None:
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    LOG.append(line)
    print(line, flush=True)


class ClassData:
    """One class: every committed recruit with his offer score, stars, rating and its line."""

    def __init__(self, year: int):
        rs, tid, strength = RV.fit_class(year)
        self.rows = []
        for r in rs:
            lost = sorted((strength[tid[t]] for t in r.all_teams if t != r.committed_team), reverse=True)
            counted = lost[:DEFAULTS["top_offers"]] if DEFAULTS["top_offers"] else lost
            r.score = sum(counted) ** DEFAULTS["quality_power"] if lost else 0.0
            self.rows.append((r, len(lost), r.score))
        self.rated = attach_ratings(DATA, year, rs)
        self.intercept, self.slope, self.fit_n = fit_rating_line(rs)
        by_star = defaultdict(list)
        for r, n, q in self.rows:
            if n > 0:
                by_star[max(r.stars, 1)].append(q)
        self.star_mean = {s: float(np.mean(v)) for s, v in by_star.items()}
        self.star_low = min(self.star_mean.values())

    def scores(self, family: str = "", value: float = 0.0) -> dict[str, float]:
        by_team: dict[str, list[float]] = defaultdict(list)
        for r, n, q in self.rows:
            star = self.star_mean.get(max(r.stars, 1), self.star_low)
            rating_score = math.exp(self.intercept + self.slope * r.rating)
            if family == "star_credit":
                v = q if n > 0 else value * star
            elif family == "star_shrink":
                v = (n * q + value * star) / (n + value) if n + value > 0 else q
            elif family == "star_power":
                v = q * (max(r.stars, 1) / RV.STAR_REFERENCE) ** value
            elif family == "rating_weight":
                v = q ** (1 - value) * rating_score ** value if n > 0 else 0.0
            elif family == "rating_credit":
                v = (q ** (1 - BLEND_WEIGHT) * rating_score ** BLEND_WEIGHT if n > 0
                     else value * rating_score)
            else:
                v = q
            by_team[r.committed_team].append(v)
        return {t: sum(v * DEFAULTS["rank_decay"] ** i for i, v in enumerate(sorted(vs, reverse=True)))
                for t, vs in by_team.items()}


def main() -> None:
    t0 = time.time()
    games = R.load_games()
    targets, ratings = R.build_targets(games)
    years = sorted(targets)
    consensus = R.load_consensus()
    teams_by_year = {}
    for y in years:
        commits = Counter(r.committed_team for r in R.recruits(y) if r.committed_team)
        teams_by_year[y] = sorted(t for t in targets[y] if commits[t] > 0)
    data = {y: ClassData(y) for y in years}
    log(f"classes {years[0]}-{years[-1]}: offer scores, stars and ratings ready")
    dev = [y for y in years if y <= R.DEV_LAST]
    hold = [y for y in years if y > R.DEV_LAST]
    tests = [y for y in years if len([t for t in years if t <= y - R.LAG]) >= R.MIN_TRAIN]

    def evaluate(scores_of) -> dict:
        rho, resid = {}, {}
        for y in years:
            s, teams = scores_of(y), teams_by_year[y]
            missing = min(s.values()) - 1.0
            rho[y] = R.rho(s, targets[y], teams, missing)
            if ratings.get(y - 1):
                resid[y] = R.rho(s, R.residualise(targets[y], ratings[y - 1], teams), teams, missing)
        return {"rho": rho, "resid": resid}

    base = evaluate(lambda y: data[y].scores())
    blended = evaluate(lambda y: data[y].scores("rating_weight", BLEND_WEIGHT))
    bench = {
        "On3 industry consensus (team ranking)": evaluate(lambda y: {t: -r for t, r in consensus[y].items()}),
        "mean commit stars": evaluate(lambda y: R.star_average(y)),
    }

    def versus(series: dict, ref: dict) -> dict:
        diff = [series[y] - ref[y] for y in tests]
        return {"diff": float(np.mean(diff)), "se": float(np.std(diff, ddof=1) / math.sqrt(len(diff))),
                "better": sum(d > 0 for d in diff)}

    families = {}
    for name, values in FAMILIES.items():
        runs = {v: evaluate(lambda y, v=v: data[y].scores(name, v)) for v in values}
        chosen, wf = {}, {}
        for y in tests:
            train = [t for t in years if t <= y - R.LAG]
            chosen[y] = max(values, key=lambda v: R._m(runs[v]["rho"], train))
            wf[y] = runs[chosen[y]]["rho"][y]
        ref = blended["rho"] if name == "rating_credit" else base["rho"]
        families[name] = {"runs": runs, "chosen": chosen, "wf": wf, **versus(wf, ref)}
        log(f"{name}: walk-forward {R._m(wf, tests):.3f} (reference {R._m(ref, tests):.3f})")

    # team level: the blended class rank mixed with the consensus team rank
    def ranks(scores: dict, teams: list[str]) -> dict[str, int]:
        order = sorted(teams, key=lambda t: -scores.get(t, -1.0))
        return {t: i + 1 for i, t in enumerate(order)}

    def with_consensus(y: int, share: float) -> dict[str, float]:
        teams = teams_by_year[y]
        rk = ranks(data[y].scores("rating_weight", BLEND_WEIGHT), teams)
        worst = max(consensus[y].values()) + 1
        return {t: -((1 - share) * math.log(rk[t]) + share * math.log(consensus[y].get(t, worst))) for t in teams}

    team_mix = {s: evaluate(lambda y, s=s: with_consensus(y, s)) for s in CONSENSUS_SHARES}

    # 4-season forecast: target ~ a + b ln(class rank) + c prior SRS, fitted on classes <= Y-4
    def forecast(scores_of) -> dict[int, float]:
        rows = {}
        for y in years:
            prior = ratings.get(y - 1)
            if not prior:
                continue
            teams = [t for t in teams_by_year[y] if t in prior]
            rk = ranks(scores_of(y), teams)
            rows[y] = [(math.log(rk[t]), prior[t], targets[y][t]) for t in teams]
        out = {}
        for y in rows:
            train = [r for t in rows if t <= y - R.LAG for r in rows[t]]
            if len({t for t in rows if t <= y - R.LAG}) < 1:
                continue
            X = np.array([[1.0, a, b] for a, b, _ in train])
            beta = np.linalg.lstsq(X, np.array([c for _, _, c in train]), rcond=None)[0]
            out[y] = float(np.mean([abs(c - (beta[0] + beta[1] * a + beta[2] * b)) for a, b, c in rows[y]]))
        return out

    mae = {
        "offers only": forecast(lambda y: data[y].scores()),
        "blended (rating weight 0.5)": forecast(lambda y: data[y].scores("rating_weight", BLEND_WEIGHT)),
        "On3 industry consensus": forecast(lambda y: {t: -r for t, r in consensus[y].items()}),
    }
    mae_years = sorted(set.intersection(*(set(v) for v in mae.values())))

    # how much the two rankings differ
    moves = {}
    for y in years:
        teams = teams_by_year[y]
        a, b = ranks(data[y].scores(), teams), ranks(data[y].scores("rating_weight", BLEND_WEIGHT), teams)
        d = [abs(a[t] - b[t]) for t in teams]
        moves[y] = (float(np.mean(d)), max(d))

    log(f"finished in {time.time() - t0:.0f}s")
    (MODEL_DIR / "RESEARCH_STARS.md").write_text(render(
        years, dev, hold, tests, teams_by_year, data, base, blended, bench, families,
        versus(blended["rho"], base["rho"]), team_mix, mae, mae_years, moves))


def render(years, dev, hold, tests, teams_by_year, data, base, blended, bench, families, fixed,
           team_mix, mae, mae_years, moves) -> str:
    m = R._m
    n_rows = sum(len(teams_by_year[y]) for y in tests)

    def row(label: str, e: dict) -> str:
        return (f"| {label} | {m(e['rho'], dev):.3f} | {m(e['rho'], hold):.3f} | {m(e['rho'], tests):.3f} | "
                f"{m(e['resid'], tests):.3f} |")

    L = [
        "# RESEARCH — stars and service ratings in the recruit score (football)",
        "",
        "_Generated by `python -m ballmonitor.models.ncaaf_recruiting.research_stars`; do not edit by hand._",
        "",
        "**Question.** The offers-only ranking gives a recruit with no competing offer on record a score",
        "of 0 and ignores the recruiting services. Does using their stars or ratings — above all for",
        "recruits with one offer — rank classes better?",
        "",
        "**Method.** As in RESEARCH.md: Spearman ρ within a class year between the class score and the",
        f"program's mean SRS over seasons Y..Y+3, classes {years[0]}–{years[-1]}; for test class Y a setting is",
        f"chosen on classes ≤ Y−{R.LAG} only. Test classes {tests[0]}–{tests[-1]}: **{len(tests)} class years** ({n_rows} program-classes;",
        f"overlapping four-season targets, about {len(tests) / R.WINDOW:.1f} non-overlapping periods). \"After prior\" is ρ with the",
        "part of the target a line on the previous season's SRS does not explain.",
        "",
        "## Result",
        "",
        f"| ranking | dev {dev[0]}–{dev[-1]} | holdout {hold[0]}–{hold[-1]} | test {tests[0]}–{tests[-1]} | after prior (test) |",
        "|---|---:|---:|---:|---:|",
        row("**offers only (the model's ranking)**", base),
        row(f"**blended: rating weight {BLEND_WEIGHT:g}, no credit without offers**", blended),
        *(row(k, v) for k, v in bench.items()),
        "",
        f"Blended minus offers only over the test classes: **{fixed['diff']:+.3f}** ± {fixed['se']:.3f} "
        f"(better in {fixed['better']} of {len(tests)} years). The weight {BLEND_WEIGHT:g} is an even split, not a tuned value; "
        f"the walk-forward choice of the weight is in the table below.",
        "",
        "| class | programs | offers only | blended | On3 consensus | mean rank change | largest |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    cons = bench["On3 industry consensus (team ranking)"]
    for y in years:
        L.append(f"| {y}{' (test)' if y in tests else ''} | {len(teams_by_year[y])} | {base['rho'][y]:.3f} | "
                 f"{blended['rho'][y]:.3f} | {cons['rho'][y]:.3f} | {moves[y][0]:.1f} | {moves[y][1]} |")
    L += [
        "",
        "## Walk-forward result per idea",
        "",
        "Difference = the idea, its setting chosen on earlier classes, minus the offers-only ranking",
        "(`rating_credit`: minus the blended ranking), mean over the test years ± one standard error.",
        "",
        "| idea | what | walk-forward ρ | difference | ± se | years better | settings chosen |",
        "|---|---|---:|---:|---:|---:|---|",
    ]
    for name, f in families.items():
        L.append(f"| `{name}` | {WHAT[name]} | {m(f['wf'], tests):.3f} | {f['diff']:+.3f} | {f['se']:.3f} | "
                 f"{f['better']}/{len(tests)} | {', '.join(f'{f['chosen'][y]:g}' for y in tests)} |")
    for name, f in families.items():
        L += ["", f"### `{name}`", "", WHAT[name] + ".", "",
              f"| setting | dev | holdout | test | after prior (test) | " + " | ".join(str(y) for y in tests) + " |",
              "|---:|---:|---:|---:|---:|" + "---:|" * len(tests)]
        for v, e in f["runs"].items():
            L.append(f"| {v:g} | {m(e['rho'], dev):.3f} | {m(e['rho'], hold):.3f} | {m(e['rho'], tests):.3f} | "
                     f"{m(e['resid'], tests):.3f} | " + " | ".join(f"{e['rho'][y]:.3f}" for y in tests) + " |")
    L += [
        "",
        "## Blended rank mixed with the consensus team rank",
        "",
        "`x = (1 − s) · ln(blended rank) + s · ln(On3 consensus rank)`, ranks among the scored FBS programs.",
        "",
        "| consensus share s | dev | holdout | test | after prior (test) |",
        "|---:|---:|---:|---:|---:|",
        "| 0 (blended) | " + row("", blended).split("|", 2)[2].strip(),
        *(f"| {s:g} | " + row("", e).split("|", 2)[2].strip() for s, e in team_mix.items()),
        "| 1 (consensus) | " + row("", cons).split("|", 2)[2].strip(),
        "",
        "## 4-season forecast with prior SRS",
        "",
        f"`SRS ≈ a + b · ln(class rank) + c · prior-season SRS`, coefficients fitted on classes ≤ Y−{R.LAG}; mean",
        f"absolute error in points per game, classes {mae_years[0]}–{mae_years[-1]}.",
        "",
        "| class rank from | MAE | " + " | ".join(str(y) for y in mae_years) + " |",
        "|---|---:|" + "---:|" * len(mae_years),
        *(f"| {k} | {m(v, mae_years):.3f} | " + " | ".join(f"{v[y]:.2f}" for y in mae_years) + " |"
          for k, v in mae.items()),
        "",
        "## Ratings coverage",
        "",
        "| class | committed recruits | with a rating of their own | rating line: ln(offer score) = | fitted on |",
        "|---|---:|---:|---|---:|",
        *(f"| {y} | {len(data[y].rows)} | {data[y].rated / len(data[y].rows):.0%} | "
          f"{data[y].intercept:.2f} + {data[y].slope:.4f} × rating | {data[y].fit_n} |" for y in years),
        "",
        "## Reading",
        "",
    ]
    sc, rc, rw = families["star_credit"], families["rating_credit"], families["rating_weight"]
    one = lambda f, v: m(f["runs"][v]["rho"], tests)  # noqa: E731
    L += [
        f"- **Credit for recruits without a competing offer lowers accuracy**, by stars ({one(sc, 0.0):.3f} → "
        f"{one(sc, 1.0):.3f} at full credit) and by rating ({one(rc, 0.0):.3f} → {one(rc, 1.0):.3f}), and partial credit "
        "sits in between. A commit nobody else is on record as offering is a weaker recruit than his stars "
        "say, and programs whose commits lack listed offers are weaker programs. `no_offer_rating_credit` "
        "stays 0.",
        f"- **Stars alone add little**: the class files' star counts are coarse (from 2022 nearly every recruit "
        f"is a 3-star), best case {max(one(families['star_power'], v) for v in FAMILIES['star_power']):.3f} vs {m(base['rho'], tests):.3f}.",
        f"- **The finer rating helps a little when mixed into recruits who have offers**: {m(base['rho'], tests):.3f} → "
        f"{m(blended['rho'], tests):.3f} at an even split, better in {fixed['better']} of {len(tests)} test years, and about the same from "
        f"weight 0.4 to 0.7. The rating alone (weight 1) is the best setting in the early classes and the "
        f"worst in the later ones, so the walk-forward pick ({', '.join(f'{rw['chosen'][y]:g}' for y in tests)}) "
        f"scores {m(rw['wf'], tests):.3f}: the gain depends on not leaning fully on either source, and its size "
        f"({fixed['diff']:+.3f}) is under research.py's {R.ADOPT_MARGIN} adoption margin. That is why the blended ranking "
        "is a second ranking and the offers-only ranking stays the model's own.",
        f"- **The services' own team ranking still orders classes best** ({m(cons['rho'], tests):.3f}); mixing it with the "
        "blended rank reproduces it and does not beat it.",
        f"- **As a forecast next to prior strength the three are close**: MAE {m(mae['offers only'], mae_years):.2f} (offers only), "
        f"{m(mae['blended (rating weight 0.5)'], mae_years):.2f} (blended), {m(mae['On3 industry consensus'], mae_years):.2f} (consensus) points per game; "
        f"blended is at or below offers only in {sum(mae['blended (rating weight 0.5)'][y] <= mae['offers only'][y] for y in mae_years)} "
        f"of {len(mae_years)} classes. Differences of this size are within noise.",
        "",
        "## Caveats",
        "",
        f"- {len(tests)} test class years with overlapping targets: differences of a few thousandths of ρ are noise.",
        "- Ratings for classes before 2021 were compiled by On3 after the fact (final ratings of the",
        "  services); a mild hindsight risk shared with the consensus team ranking.",
        "- 2012–2021 recruits are matched to ratings by name (about three in four FBS commits; On3's lists",
        "  leave out most junior-college transfers); the rest use the typical rating of their Rivals stars.",
        "- Program strengths are the default fit in every variant.",
        "",
        "## Run log",
        "",
        "```",
        *LOG,
        "```",
        "",
    ]
    return "\n".join(L)


if __name__ == "__main__":
    main()
