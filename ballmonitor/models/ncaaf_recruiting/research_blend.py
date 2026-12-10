"""Study: (1) does blending the offer-model class rank into the industry consensus rank
predict later team strength better than the consensus alone?  (2) are some programs or
conferences perpetually ranked higher or lower by the consensus than by the offer model,
and when they disagree, which one turns out right?  Writes RESEARCH_BLEND.md (never
hand-edit it).

    python -m ballmonitor.models.ncaaf_recruiting.research_blend

Same data, target, metric and walk-forward rule as research.py: the target for class Y
is the program's mean SRS over seasons Y..Y+3 (classes 2012-2022); Spearman rho within a
class year; for test class Y anything tuned (offer-model parameters, the blend weight,
forecast coefficients) uses classes <= Y-4 only.

Blend
    x_w = (1 - w) * ln(consensus rank) + w * ln(offer-model rank), ranks national as in
    research.py (programs missing from a ranking get its worst rank + 1). ln(rank) is the
    scale the forecast line already uses, so w is the offer model's share of that input.

Disagreement
    d = ln(consensus rank) - ln(offer rank), both re-ranked among the FBS programs scored
    that year. d > 0: the offer model ranks the class better than the consensus does
    ("the services underrate it, by offers"). Conference = the program's ESPN conference
    in season Y (realignment is followed year by year).

Who was right
    u = target - fit(ln consensus rank + prior-season SRS): how much better the program
    did than a consensus-based forecast expected. If the offer model's disagreements carry
    information, u should rise with d.  The descriptive version fits that line within each
    class year (in-sample); the strict version uses the walk-forward forecast errors of
    research.py's consensus + prior line, and a split-sample test asks whether a program's
    mean d over classes 2012-2016 predicts its u over classes 2017-2022.
"""

from __future__ import annotations

import glob
import json
import math
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

import numpy as np
from scipy.stats import rankdata, spearmanr

MODEL_DIR = Path(__file__).resolve().parent
if str(MODEL_DIR) not in sys.path:
    sys.path.insert(0, str(MODEL_DIR))

import research as R  # noqa: E402
from src.data_loader import normalize_team  # noqa: E402

WEIGHTS = [0.0, 0.1, 0.25, 0.5, 0.75, 1.0]  # offer-model share of the blended ln(rank)
SPLIT = 2016  # split-sample test: disagreement on classes <= SPLIT, outcomes on later classes
MIN_CLASSES = 8
TIER_SETS = {  # prestige tiers (rank within the class year)
    "five tiers": [(1, 10), (11, 25), (26, 50), (51, 80), (81, 999)],
    "top 25 vs the rest": [(1, 25), (26, 999)],
    "top 50 vs the rest": [(1, 50), (51, 999)],
}  # programs listed in the per-program table need this many scored classes
ESPN_CONF = {
    "1": "ACC", "4": "Big 12", "5": "Big Ten", "8": "SEC", "9": "Pac-12", "10": "Big East",
    "12": "C-USA", "15": "MAC", "16": "WAC", "17": "Mountain West", "18": "Independent",
    "37": "Sun Belt", "151": "American",
}
POWER = {"ACC", "Big 12", "Big Ten", "SEC", "Pac-12"}
LOG: list[str] = []


def log(msg: str) -> None:
    line = f"[{time.strftime('%H:%M:%S')}] {msg}"
    LOG.append(line)
    print(line, flush=True)


def conferences() -> dict[int, dict[str, str]]:
    """Modal ESPN conference of each team in each season, from the raw scoreboards."""
    from ballmonitor.models.ncaaf_recruiting.fetch import espn_name  # noqa: PLC0415
    counts: dict[int, dict[str, Counter]] = defaultdict(lambda: defaultdict(Counter))
    for path in glob.glob(str(R.DATA / "raw" / "espn_fbs" / "*.json")):
        season = int(Path(path).name.split("_")[0])
        for ev in json.loads(Path(path).read_text()).get("events", []):
            for comp in ev.get("competitions", [])[:1]:
                for c in comp.get("competitors", []):
                    cid = c["team"].get("conferenceId")
                    if cid:
                        counts[season][espn_name(c["team"]["location"])][cid] += 1
    out = {}
    for s, teams in counts.items():
        out[s] = {}
        for t, c in teams.items():
            cid = c.most_common(1)[0][0]
            out[s][normalize_team(t)] = ESPN_CONF.get(cid, "Other")
    return out


def walk_forward_thetas(years: list[int]) -> dict[int, dict]:
    """research.py's walk-forward choice, from its cached grid (data/research/grid.json)."""
    raw = json.loads((R.DATA / "research" / "grid.json").read_text())
    keys = list(R.GRID)
    grid = {tuple(i["key"]): {int(y): v for y, v in i["rho"].items()} for i in raw}
    out = {}
    for y in years:
        train = [t for t in years if t <= y - R.LAG]
        if len(train) >= R.MIN_TRAIN:
            best = max(grid, key=lambda k: np.mean([grid[k][t] for t in train]))
            out[y] = dict(zip(keys, best))
    return out


def mean_se(v) -> tuple[float, float]:
    v = [x for x in v if not math.isnan(x)]
    return float(np.mean(v)), (float(np.std(v, ddof=1) / math.sqrt(len(v))) if len(v) > 1 else math.nan)


def main() -> None:
    t0 = time.time()
    games = R.load_games()
    targets, ratings = R.build_targets(games)
    years = sorted(targets)
    consensus = R.load_consensus()
    conf = conferences()
    teams_by_year = {}
    for y in years:
        commits = Counter(r.committed_team for r in R.recruits(y) if r.committed_team)
        teams_by_year[y] = sorted(t for t in targets[y] if commits[t] > 0)
    log(f"targets for classes {years[0]}-{years[-1]}")

    # ---------------------------------------------------------------- ranks per class year
    default_theta = dict(R.DEFAULTS_V030)
    wf_theta = walk_forward_thetas(years)
    tests = sorted(wf_theta)

    def national(year, theta):
        teams = R.model_result(year, theta).teams
        rk = {t.name: t.rank for t in teams}
        return rk, len(teams) + 1

    offer_nat = {y: national(y, default_theta) for y in years}  # (rank map, worst)
    cons_nat = {}
    for y in years:
        c = consensus.get(y, {})
        cons_nat[y] = (c, max(c.values(), default=0) + 1)
    # walk-forward offer ranks: for test class Y, every class scored with theta_Y
    offer_wf: dict[int, dict[int, tuple]] = {}
    for y, th in wf_theta.items():
        offer_wf[y] = {c: national(c, th) for c in years if c <= y}
    log(f"offer-model ranks done ({len(tests)} walk-forward parameter sets)")

    def ln_rank(rankmap, t):
        rk, worst = rankmap
        return math.log(rk.get(t, worst))

    def blend(y, t, w, offer=None):
        o = (offer or offer_nat)[y]
        return (1 - w) * ln_rank(cons_nat[y], t) + w * ln_rank(o, t)

    # -------------------------------------------------------------------- part 1: rho
    rho = {w: {} for w in WEIGHTS}  # offer at defaults (in-sample for <= 2018)
    rho_wf = {w: {} for w in WEIGHTS}  # offer at walk-forward params
    resid_wf = {w: {} for w in WEIGHTS}
    for y in years:
        teams = teams_by_year[y]
        tgt = [targets[y][t] for t in teams]
        prior = ratings.get(y - 1)
        res = R.residualise(targets[y], prior, teams) if prior else None
        for w in WEIGHTS:
            x = [-blend(y, t, w) for t in teams]
            rho[w][y] = float(spearmanr(x, tgt).statistic)
            if y in wf_theta:
                xw = [-blend(y, t, w, offer_wf[y]) for t in teams]
                rho_wf[w][y] = float(spearmanr(xw, tgt).statistic)
                if res:
                    resid_wf[w][y] = float(spearmanr(xw, [res[t] for t in teams]).statistic)
    # blend weight chosen walk-forward: best mean rho on classes <= Y-4 (offer at theta_Y)
    w_chosen, rho_chosen = {}, {}
    for y in tests:
        train = [c for c in years if c <= y - R.LAG]
        score = {}
        for w in WEIGHTS:
            v = []
            for c in train:
                teams = teams_by_year[c]
                v.append(spearmanr([-blend(c, t, w, offer_wf[y]) for t in teams],
                                   [targets[c][t] for t in teams]).statistic)
            score[w] = float(np.mean(v))
        w_chosen[y] = max(WEIGHTS, key=lambda w: (round(score[w], 6), -w))
        rho_chosen[y] = rho_wf[w_chosen[y]][y]
    log(f"rho done; walk-forward weights {w_chosen}")

    # --------------------------------------------------------------- part 1: forecasts
    proj_years = [y for y in years if y - 1 in ratings]
    proj_tests = [y for y in proj_years if len([c for c in proj_years if c <= y - R.LAG]) >= R.MIN_TRAIN]
    newcomer = {}
    for y in proj_tests:
        v = [ratings[s][t] for s in sorted(ratings) if s - 1 in ratings and s <= y - 1
             for t in ratings[s] if t not in ratings[s - 1]]
        newcomer[y] = float(np.mean(v)) if v else 0.0

    def rows(classes, w, default=None):
        X, Z, K = [], [], []
        for y in classes:
            for t in teams_by_year[y]:
                pr = ratings[y - 1].get(t)
                if pr is None:
                    if default is None:
                        continue
                    pr = default
                X.append([1.0, blend(y, t, w), pr])
                Z.append(targets[y][t])
                K.append((y, t))
        return np.array(X), np.array(Z), K

    def wf_errors(w_of_year):
        errs = {}
        for y in proj_tests:
            train = [c for c in proj_years if c <= y - R.LAG]
            w = w_of_year(y)
            X, Z, _ = rows(train, w)
            beta = np.linalg.lstsq(X, Z, rcond=None)[0]
            Xt, Zt, K = rows([y], w, newcomer[y])
            errs.update(dict(zip(K, (Xt @ beta - Zt).tolist())))
        return errs

    def train_mae(y, w):
        X, Z, _ = rows([c for c in proj_years if c <= y - R.LAG], w)
        beta = np.linalg.lstsq(X, Z, rcond=None)[0]
        return float(np.mean(np.abs(X @ beta - Z)))

    fc_err = {w: wf_errors(lambda y, w=w: w) for w in WEIGHTS}
    fc_w = {y: min(WEIGHTS, key=lambda w: (round(train_mae(y, w), 6), w)) for y in proj_tests}
    fc_err["chosen"] = wf_errors(lambda y: fc_w[y])
    fc = {}
    for k, e in fc_err.items():
        a = np.array(list(e.values()))
        fc[k] = {"mae": float(np.mean(np.abs(a))), "rmse": float(np.sqrt(np.mean(a ** 2))),
                 "by_year": {y: float(np.mean([abs(v) for (c, _), v in e.items() if c == y])) for y in proj_tests}}
    boot = {k: boot_diff(fc_err[k], fc_err[0.0]) for k in fc_err if k != 0.0}
    log(f"forecasts done: MAE consensus {fc[0.0]['mae']:.3f}, 25% {fc[0.25]['mae']:.3f}, "
        f"50% {fc[0.5]['mae']:.3f}, offer {fc[1.0]['mae']:.3f}")

    # ------------------------------------------------------------ part 2: disagreement
    rec = []  # one row per program-class
    for y in years:
        teams = teams_by_year[y]
        c_r = rankdata([ln_rank(cons_nat[y], t) for t in teams])
        o_r = rankdata([ln_rank(offer_nat[y], t) for t in teams])
        # offer ranks at the walk-forward parameters in test years (defaults before them)
        o_wf = rankdata([ln_rank(offer_wf[y][y] if y in offer_wf else offer_nat[y], t) for t in teams])
        prior = ratings.get(y - 1)
        # target net of prior-season SRS (linear fit over all FBS programs that class year)
        net = R.residualise(targets[y], prior, teams) if prior else {}
        if prior:
            X = np.array([[1.0, ln_rank(cons_nat[y], t), prior.get(t, min(prior.values()))] for t in teams])
            Xo = np.array([[1.0, ln_rank(offer_nat[y], t), prior.get(t, min(prior.values()))] for t in teams])
            Z = np.array([targets[y][t] for t in teams])
            u = Z - X @ np.linalg.lstsq(X, Z, rcond=None)[0]
            uo = Z - Xo @ np.linalg.lstsq(Xo, Z, rcond=None)[0]
        else:
            u = uo = [math.nan] * len(teams)
        recs = R.recruits(y)
        contested = defaultdict(lambda: [0, 0])
        for r in recs:
            if r.committed_team:
                contested[r.committed_team][1] += 1
                if any(o != r.committed_team for o in r.offers):
                    contested[r.committed_team][0] += 1
        for i, t in enumerate(teams):
            cc = contested[t]
            rec.append({
                "year": y, "team": t, "conf": conf.get(y, {}).get(t, "Other"),
                "cons_rank": int(c_r[i]), "offer_rank": int(o_r[i]), "offer_rank_wf": int(o_wf[i]),
                "target": targets[y][t], "net": net.get(t, math.nan),
                "prior": prior.get(t) if prior else None,
                "d": float(math.log(c_r[i]) - math.log(o_r[i])),
                "u": float(u[i]), "abs_u_cons": abs(float(u[i])), "abs_u_offer": abs(float(uo[i])),
                "contested": cc[0] / cc[1] if cc[1] else math.nan,
                "wf_cons": fc_err[0.0].get((y, t)), "wf_offer": fc_err[1.0].get((y, t)),
                "wf_50": fc_err[0.5].get((y, t)),
            })
    log(f"disagreement rows: {len(rec)}")

    # persistence of d: same program, consecutive classes
    by_prog = defaultdict(dict)
    for r in rec:
        by_prog[r["team"]][r["year"]] = r
    pairs = [(v[y]["d"], v[y + 1]["d"]) for v in by_prog.values() for y in v if y + 1 in v]
    pairs4 = [(v[y]["d"], v[y + 4]["d"]) for v in by_prog.values() for y in v if y + 4 in v]
    persist = {"lag1": float(np.corrcoef(*zip(*pairs))[0, 1]), "n1": len(pairs),
               "lag4": float(np.corrcoef(*zip(*pairs4))[0, 1]), "n4": len(pairs4)}

    # does disagreement predict outcomes beyond the consensus forecast?
    have_u = [r for r in rec if not math.isnan(r["u"])]
    slope_all = ols_slope([r["d"] for r in have_u], [r["u"] for r in have_u])
    wf_rows = [r for r in rec if r["wf_cons"] is not None]
    # walk-forward error is prediction - target, so outperformance = -error
    slope_wf = ols_slope([r["d"] for r in wf_rows], [-r["wf_cons"] for r in wf_rows])
    slope_by_year = {y: ols_slope([r["d"] for r in have_u if r["year"] == y],
                                  [r["u"] for r in have_u if r["year"] == y])[0]
                     for y in sorted({r["year"] for r in have_u})}

    # conferences
    confs = defaultdict(list)
    for r in have_u:
        confs[r["conf"]].append(r)
    conf_tab = {}
    for c, rs in confs.items():
        if len(rs) < 30:
            continue
        conf_tab[c] = {
            "n": len(rs), "programs": len({r["team"] for r in rs}),
            "d": float(np.mean([r["d"] for r in rs])),
            "d_years_pos": sum(1 for y in {r["year"] for r in rs}
                               if np.mean([r["d"] for r in rs if r["year"] == y]) > 0),
            "years": len({r["year"] for r in rs}),
            "u": float(np.mean([r["u"] for r in rs])),
            "mae_cons": float(np.mean([r["abs_u_cons"] for r in rs])),
            "mae_offer": float(np.mean([r["abs_u_offer"] for r in rs])),
            "slope": ols_slope([r["d"] for r in rs], [r["u"] for r in rs])[0],
            "contested": float(np.nanmean([r["contested"] for r in rs])),
        }
    groups = {"Power conferences": lambda r: r["conf"] in POWER,
              "Group of Five + others": lambda r: r["conf"] not in POWER and r["conf"] != "Independent",
              "Independents": lambda r: r["conf"] == "Independent"}
    group_tab = {}
    for g, f in groups.items():
        rs = [r for r in have_u if f(r)]
        ws = [r for r in wf_rows if f(r)]
        group_tab[g] = {"n": len(rs), "d": float(np.mean([r["d"] for r in rs])),
                        "u": float(np.mean([r["u"] for r in rs])),
                        "mae_cons": float(np.mean([r["abs_u_cons"] for r in rs])),
                        "mae_offer": float(np.mean([r["abs_u_offer"] for r in rs])),
                        "slope": ols_slope([r["d"] for r in rs], [r["u"] for r in rs])[0],
                        "wf_n": len(ws),
                        "wf_cons": float(np.mean([abs(r["wf_cons"]) for r in ws])) if ws else math.nan,
                        "wf_offer": float(np.mean([abs(r["wf_offer"]) for r in ws])) if ws else math.nan,
                        "wf_50": float(np.mean([abs(r["wf_50"]) for r in ws])) if ws else math.nan}

    # Power vs the rest: is one ranking better for one tier?  In-sample (within-year fits)
    # on the early classes 2013-2017, and walk-forward with a program-clustered bootstrap.
    tiers = {"Power conferences": lambda r: r["conf"] in POWER,
             "everyone else (G5 + independents)": lambda r: r["conf"] not in POWER}
    tier_tab = {}
    for g, f in tiers.items():
        early = [r for r in have_u if f(r) and r["year"] <= 2017]
        ws = [r for r in wf_rows if f(r)]
        ea = {(r["year"], r["team"]): r["wf_offer"] for r in ws}
        e5 = {(r["year"], r["team"]): r["wf_50"] for r in ws}
        ec = {(r["year"], r["team"]): r["wf_cons"] for r in ws}
        eyrs = sorted({r["year"] for r in early})
        tier_tab[g] = {
            "early_n": len(early),
            "early_cons": float(np.mean([r["abs_u_cons"] for r in early])),
            "early_offer": float(np.mean([r["abs_u_offer"] for r in early])),
            "early_years_better": sum(1 for y in eyrs if np.mean(
                [r["abs_u_offer"] - r["abs_u_cons"] for r in early if r["year"] == y]) < 0),
            "early_years": len(eyrs),
            "wf_n": len(ws), "offer": boot_diff(ea, ec), "half": boot_diff(e5, ec),
            "wf_cons": float(np.mean([abs(v) for v in ec.values()])),
        }
    # How predictive is each ranking WITHIN each conference?  Spearman between the class
    # rank and the 4-season SRS among a conference's programs in one class year (>= 6 programs),
    # averaged over class years; also against the target net of prior SRS; and forecast MAE.
    def conf_rho(rs, key, tgt):
        rs = [r for r in rs if not math.isnan(r[tgt])]
        if len(rs) < 6:
            return math.nan
        return float(spearmanr([-r[key] for r in rs], [r[tgt] for r in rs]).statistic)

    def predictive(rows_):
        out = {}
        for c in sorted({r["conf"] for r in rows_}):
            rs = [r for r in rows_ if r["conf"] == c]
            per = {}
            for y in sorted({r["year"] for r in rs}):
                ry = [r for r in rs if r["year"] == y]
                per[y] = {k: conf_rho(ry, rk, tg) for k, rk, tg in
                          [("c", "cons_rank", "target"), ("o", "offer_rank_wf", "target"),
                           ("cn", "cons_rank", "net"), ("on", "offer_rank_wf", "net")]}
            ys = [y for y, v in per.items() if not math.isnan(v["c"])]
            if len(ys) < 5:
                continue
            ysn = [y for y in ys if not math.isnan(per[y]["cn"])]
            out[c] = {
                "years": len(ys), "n": len(rs), "programs": len({r["team"] for r in rs}),
                "rho_c": float(np.mean([per[y]["c"] for y in ys])),
                "rho_o": float(np.mean([per[y]["o"] for y in ys])),
                "rho_better": sum(per[y]["o"] > per[y]["c"] for y in ys),
                "se_diff": float(np.std([per[y]["o"] - per[y]["c"] for y in ys], ddof=1) / math.sqrt(len(ys))),
                "net_c": float(np.mean([per[y]["cn"] for y in ysn])),
                "net_o": float(np.mean([per[y]["on"] for y in ysn])),
                "net_better": sum(per[y]["on"] > per[y]["cn"] for y in ysn), "net_years": len(ysn),
            }
            ws = [r for r in rs if r["wf_cons"] is not None]
            if ws:
                out[c]["wf_n"] = len(ws)
                out[c]["wf_c"] = float(np.mean([abs(r["wf_cons"]) for r in ws]))
                out[c]["wf_o"] = float(np.mean([abs(r["wf_offer"]) for r in ws]))
        return out

    # Prestige tiers, cut two ways that favour neither ranking: (a) recruiting prestige = rank of
    # the geometric mean of the two class ranks that year; (b) on-field prestige = rank of the
    # prior-season SRS (programs new to FBS go last). Within a tier, each ranking's Spearman with
    # the 4-season SRS (and with the target net of prior SRS), and the forecast errors.
    for y in years:
        ry = [r for r in rec if r["year"] == y]
        avg = rankdata([r["cons_rank"] * r["offer_rank"] for r in ry], method="ordinal")
        pri = rankdata([-(r["prior"] if r["prior"] is not None else -1e9) for r in ry], method="ordinal")
        for r, a, b in zip(ry, avg, pri):
            r["avg_rank"], r["prior_rank"] = int(a), (int(b) if r["prior"] is not None and y - 1 in ratings else None)

    def tier_stats(key, tiers):
        out = []
        for lo, hi in tiers:
            rs = [r for r in rec if r[key] is not None and lo <= r[key] <= hi]
            per, pern = [], []
            for y in sorted({r["year"] for r in rs}):
                ry = [r for r in rs if r["year"] == y]
                c, o = conf_rho(ry, "cons_rank", "target"), conf_rho(ry, "offer_rank_wf", "target")
                if not math.isnan(c):
                    per.append((y, c, o))
                cn, on = conf_rho(ry, "cons_rank", "net"), conf_rho(ry, "offer_rank_wf", "net")
                if not math.isnan(cn):
                    pern.append((y, cn, on))
            ws = [r for r in rs if r["wf_cons"] is not None]
            us = [r for r in rs if not math.isnan(r["u"])]
            d = [o - c for _, c, o in per]
            out.append({
                "tier": f"{lo}–{hi}" if hi < 999 else f"{lo}+", "n": len(rs), "years": len(per),
                "rho_c": float(np.mean([c for _, c, _ in per])), "rho_o": float(np.mean([o for _, _, o in per])),
                "better": sum(x > 0 for x in d), "se": float(np.std(d, ddof=1) / math.sqrt(len(d))),
                "early": (float(np.mean([c for y, c, _ in per if y <= 2016])), float(np.mean([o for y, _, o in per if y <= 2016]))),
                "late": (float(np.mean([c for y, c, _ in per if y >= 2017])), float(np.mean([o for y, _, o in per if y >= 2017]))),
                "net_c": float(np.mean([c for _, c, _ in pern])), "net_o": float(np.mean([o for _, _, o in pern])),
                "net_better": sum(o > c for _, c, o in pern), "net_years": len(pern),
                "mae_c": float(np.mean([r["abs_u_cons"] for r in us])), "mae_o": float(np.mean([r["abs_u_offer"] for r in us])),
                "wf_n": len(ws),
                "wf_c": float(np.mean([abs(r["wf_cons"]) for r in ws])) if ws else math.nan,
                "wf_o": float(np.mean([abs(r["wf_offer"]) for r in ws])) if ws else math.nan,
                "wf_better": sum(1 for y in sorted({r["year"] for r in ws}) if np.mean(
                    [abs(r["wf_offer"]) - abs(r["wf_cons"]) for r in ws if r["year"] == y]) < 0),
                "wf_years": len({r["year"] for r in ws}),
                "boot": boot_diff({(r["year"], r["team"]): r["wf_offer"] for r in ws},
                                  {(r["year"], r["team"]): r["wf_cons"] for r in ws}) if ws else None,
            })
        return out

    prestige = {f"{k}|{name}": tier_stats(k_, tiers) for name, tiers in TIER_SETS.items()
                for k, k_ in [("recruiting", "avg_rank"), ("onfield", "prior_rank")]}
    conf_pred = {"all": predictive(rec),
                 "early": predictive([r for r in rec if r["year"] <= 2016]),
                 "late": predictive([r for r in rec if r["year"] >= 2017])}
    hybrid = [abs(r["wf_offer"] if r["conf"] not in POWER else r["wf_cons"]) for r in wf_rows]
    hybrid_mae = float(np.mean(hybrid))

    # programs
    prog_tab = []
    for t, v in by_prog.items():
        rs = list(v.values())
        if len(rs) < MIN_CLASSES:
            continue
        ds = [r["d"] for r in rs]
        us = [r["u"] for r in rs if not math.isnan(r["u"])]
        prog_tab.append({
            "team": t, "n": len(rs), "conf": Counter(r["conf"] for r in rs).most_common(1)[0][0],
            "d": float(np.mean(ds)), "d_se": float(np.std(ds, ddof=1) / math.sqrt(len(ds))),
            "same_sign": max(sum(x > 0 for x in ds), sum(x < 0 for x in ds)),
            "cons_rank": float(np.median([r["cons_rank"] for r in rs])),
            "offer_rank": float(np.median([r["offer_rank"] for r in rs])),
            "u": float(np.mean(us)) if us else math.nan,
            "contested": float(np.nanmean([r["contested"] for r in rs])),
        })
    prog_tab.sort(key=lambda p: -p["d"])
    pd_ = np.array([p["d"] for p in prog_tab])
    pu_ = np.array([p["u"] for p in prog_tab])
    pc_ = np.array([p["contested"] for p in prog_tab])
    prog_corr = {"d_u": float(spearmanr(pd_, pu_).statistic),
                 "d_contested": float(spearmanr(pd_, pc_).statistic), "n": len(prog_tab)}
    # share of between-program variance in d: how "perpetual" is it?
    all_d = np.array([r["d"] for r in rec])
    prog_means = {t: np.mean([r["d"] for r in v.values()]) for t, v in by_prog.items()}
    between = float(np.var([prog_means[r["team"]] for r in rec]) / np.var(all_d))

    # split sample: mean d on classes <= SPLIT -> mean outperformance on later classes
    split = []
    for t, v in by_prog.items():
        early = [r["d"] for y, r in v.items() if y <= SPLIT]
        late_u = [r["u"] for y, r in v.items() if y > SPLIT and not math.isnan(r["u"])]
        late_wf = [-r["wf_cons"] for y, r in v.items() if r["wf_cons"] is not None]
        late_d = [r["d"] for y, r in v.items() if y > SPLIT]
        if len(early) >= 3 and len(late_u) >= 3:
            split.append((float(np.mean(early)), float(np.mean(late_u)),
                          float(np.mean(late_wf)) if late_wf else math.nan, float(np.mean(late_d))))
    sp = np.array(split)
    terc = np.quantile(sp[:, 0], [1 / 3, 2 / 3])
    split_tab = {
        "n": len(sp),
        "rho_u": float(spearmanr(sp[:, 0], sp[:, 1]).statistic),
        "rho_wf": float(spearmanr(sp[~np.isnan(sp[:, 2]), 0], sp[~np.isnan(sp[:, 2]), 2]).statistic),
        "rho_d": float(spearmanr(sp[:, 0], sp[:, 3]).statistic),
        "terciles": [
            {"label": lab, "n": int(m.sum()), "d_early": float(sp[m, 0].mean()),
             "d_late": float(sp[m, 3].mean()), "u_late": float(sp[m, 1].mean()),
             "wf_late": float(np.nanmean(sp[m, 2]))}
            for lab, m in [("offer model higher (top third of d)", sp[:, 0] > terc[1]),
                           ("about the same (middle third)", (sp[:, 0] > terc[0]) & (sp[:, 0] <= terc[1])),
                           ("consensus higher (bottom third)", sp[:, 0] <= terc[0])]],
    }
    log(f"split sample: rho(early d, late u) = {split_tab['rho_u']:.3f} over {split_tab['n']} programs")

    res = {"years": years, "tests": tests, "proj_tests": proj_tests, "wf_theta": wf_theta,
           "rho": rho, "rho_wf": rho_wf, "resid_wf": resid_wf, "w_chosen": w_chosen,
           "rho_chosen": rho_chosen, "fc": fc, "fc_w": fc_w, "boot": boot,
           "persist": persist, "between": between, "slope_all": slope_all, "slope_wf": slope_wf,
           "slope_by_year": slope_by_year, "conf_tab": conf_tab, "group_tab": group_tab,
           "tier_tab": tier_tab, "hybrid_mae": hybrid_mae, "conf_pred": conf_pred,
           "prestige": prestige,
           "prog_tab": prog_tab, "prog_corr": prog_corr, "split": split_tab,
           "n_rec": len(rec), "n_u": len(have_u), "n_wf": len(wf_rows)}
    out = R.DATA / "research"
    (out / "blend_results.json").write_text(json.dumps(res, indent=1, default=str))
    with open(out / "blend_disagreement.csv", "w") as fh:
        keys = list(rec[0])
        fh.write(",".join(keys) + "\n")
        for r in rec:
            fh.write(",".join("" if r[k] is None else (f"{r[k]:.4f}" if isinstance(r[k], float) else str(r[k]))
                              for k in keys) + "\n")
    log(f"finished in {time.time() - t0:.0f}s")
    (MODEL_DIR / "RESEARCH_BLEND.md").write_text(render(res))


def ols_slope(x, y) -> tuple[float, float]:
    """Slope of y on x and its standard error (plain OLS; rows are not independent, so the
    se is optimistic -- the per-year slopes in the report are the honest check)."""
    x, y = np.asarray(x, float), np.asarray(y, float)
    X = np.column_stack([np.ones_like(x), x])
    beta, *_ = np.linalg.lstsq(X, y, rcond=None)
    e = y - X @ beta
    s2 = e @ e / (len(y) - 2)
    se = math.sqrt(s2 * np.linalg.inv(X.T @ X)[1, 1])
    return float(beta[1]), float(se)


def boot_diff(ea: dict, eb: dict) -> dict:
    """Mean |error| a - b, program-clustered bootstrap 95% interval (as research.py)."""
    keys = sorted(set(ea) & set(eb))
    progs = sorted({t for _, t in keys})
    d = {t: [abs(ea[k]) - abs(eb[k]) for k in keys if k[1] == t] for t in progs}
    rng = np.random.default_rng(R.BOOT_SEED)
    means = []
    for _ in range(R.BOOT_N):
        pick = rng.integers(0, len(progs), len(progs))
        means.append(np.mean([v for i in pick for v in d[progs[i]]]))
    yrs = sorted({c for c, _ in keys})
    return {"diff": float(np.mean([abs(ea[k]) - abs(eb[k]) for k in keys])),
            "lo": float(np.percentile(means, 2.5)), "hi": float(np.percentile(means, 97.5)),
            "years_better": sum(1 for y in yrs if np.mean([abs(ea[k]) - abs(eb[k]) for k in keys if k[0] == y]) < 0),
            "years": len(yrs)}


# ------------------------------------------------------------------------------ report

def wlab(w) -> str:
    if w == "chosen":
        return "weight chosen walk-forward"
    if w == 0.0:
        return "consensus only (w = 0)"
    if w == 1.0:
        return "offer model only (w = 1)"
    return f"{int(round((1 - w) * 100))}% consensus / {int(round(w * 100))}% offer"


def render(r: dict) -> str:
    years, tests, pt = r["years"], r["tests"], r["proj_tests"]
    dev = [y for y in years if y <= R.DEV_LAST]
    hold = [y for y in years if y > R.DEV_LAST]
    L = [
        "# RESEARCH_BLEND — consensus + offer-model blends, and who each ranking misjudges",
        "",
        "_Generated by `python -m ballmonitor.models.ncaaf_recruiting.research_blend`; do not edit by hand._",
        "",
        "Same target, metric and walk-forward rule as RESEARCH.md: mean SRS over seasons Y..Y+3 for",
        f"class Y (classes {years[0]}–{years[-1]}), Spearman ρ within a class year, and for test class Y",
        "everything tuned is chosen on classes ≤ Y−4.",
        "",
        "**Blend.** `x = (1−w)·ln(consensus rank) + w·ln(offer rank)`; w is the offer model's share.",
        "",
        "## 1. Does adding the offer model to the consensus help?",
        "",
        f"### Rank correlation (walk-forward test classes {tests[0]}–{tests[-1]})",
        "",
        "Offer ranks use the walk-forward parameters of RESEARCH.md for each test year. The",
        "holdout column uses the v0.3.0 defaults (chosen on 2012–2018).",
        "",
        "| blend | mean ρ | ± se | beats consensus (years) | ρ after prior SRS | dev 2012–18 ρ (in-sample) | holdout 2019–22 ρ |",
        "|---|---:|---:|---:|---:|---:|---:|",
    ]
    rw, rr, rd = r["rho_wf"], r["resid_wf"], r["rho"]
    for w in WEIGHTS:
        m, se = mean_se([rw[w][y] for y in tests])
        beats = sum(1 for y in tests if rw[w][y] > rw[0.0][y] + 1e-9) if w else "–"
        L.append(f"| {wlab(w)} | {m:.3f} | {se:.3f} | {beats if w else '–'}{'/' + str(len(tests)) if w else ''} | "
                 f"{mean_se([rr[w][y] for y in tests])[0]:.3f} | {mean_se([rd[w][y] for y in dev])[0]:.3f} | "
                 f"{mean_se([rd[w][y] for y in hold])[0]:.3f} |")
    m, se = mean_se(list(r["rho_chosen"].values()))
    L.append(f"| {wlab('chosen')} | {m:.3f} | {se:.3f} | "
             f"{sum(1 for y in tests if r['rho_chosen'][y] > rw[0.0][y] + 1e-9)}/{len(tests)} | | | |")
    L += ["", "Per test class:", "",
          "| class | " + " | ".join(wlab(w).replace(" (w = 0)", "").replace(" (w = 1)", "") for w in WEIGHTS) + " | w chosen |",
          "|---|" + "---:|" * (len(WEIGHTS) + 1)]
    for y in tests:
        L.append(f"| {y} | " + " | ".join(f"{rw[w][y]:.3f}" for w in WEIGHTS) + f" | {r['w_chosen'][y]} |")
    L += ["", f"### 4-season forecast with prior SRS (walk-forward classes {pt[0]}–{pt[-1]})", "",
          "`target ≈ a + b·x + c·prior SRS`, coefficients fitted on classes ≤ Y−4 (as RESEARCH.md's",
          "consensus + prior line; offer ranks at the v0.3.0 defaults, as there). Difference = MAE minus",
          "the consensus-only MAE, with a program-clustered bootstrap 95% interval.", "",
          "| blend | MAE | RMSE | Δ MAE vs consensus | 95% interval | better in | " + " | ".join(str(y) for y in pt) + " |",
          "|---|---:|---:|---:|---|---:|" + "---:|" * len(pt)]
    for w in WEIGHTS + ["chosen"]:
        f = r["fc"][w]
        b = r["boot"].get(w)
        delta = f"{b['diff']:+.3f}" if b else "–"
        ci = f"{b['lo']:+.2f} to {b['hi']:+.2f}" if b else ""
        yb = f"{b['years_better']}/{b['years']}" if b else ""
        L.append(f"| {wlab(w)} | {f['mae']:.3f} | {f['rmse']:.3f} | {delta} | {ci} | {yb} | "
                 + " | ".join(f"{f['by_year'][y]:.2f}" for y in pt) + " |")
    L += ["", f"Weight chosen on the training classes each year (lowest in-sample MAE): "
          + ", ".join(f"{y}: {w}" for y, w in r["fc_w"].items()) + ".", ""]

    # part 2
    p = r["persist"]
    sa, sw = r["slope_all"], r["slope_wf"]
    L += ["## 2. Who does each ranking misjudge?", "",
          "`d = ln(consensus rank) − ln(offer rank)`, both re-ranked among the FBS programs scored that year;",
          "**d > 0: the offer model ranks the class higher than the consensus.** (d = +0.69 is a factor of 2",
          "in rank, e.g. consensus 40th vs offer 20th.) `u` = 4-season SRS minus a within-year fit on",
          "ln(consensus rank) + prior-season SRS: how much better the program did than a consensus-based",
          "forecast expected (points/game). Classes 2013–2022 have u (2012 has no prior season).", "",
          "### Is the disagreement persistent?", "",
          f"- Correlation of a program's d with its d the next class: **{p['lag1']:.2f}** ({p['n1']} pairs); "
          f"four classes later: **{p['lag4']:.2f}** ({p['n4']} pairs).",
          f"- Share of the variance of d that is between programs (program means): **{r['between']:.0%}**.",
          f"- Across programs with ≥ {MIN_CLASSES} classes, mean d vs share of commits with a competing offer on",
          f"  record: Spearman {r['prog_corr']['d_contested']:+.2f}. Part of the disagreement is data coverage, not taste.",
          "",
          "### When they disagree, who is right?", "",
          f"- Slope of u on d, all program-classes 2013–2022 (in-sample fit): **{sa[0]:+.2f}** points/game per unit d "
          f"(se {sa[1]:.2f}, optimistic: rows are not independent; n = {r['n_u']}).",
          f"- Same with the strict walk-forward consensus + prior errors, classes {pt[0]}–{pt[-1]}: "
          f"**{sw[0]:+.2f}** (se {sw[1]:.2f}, n = {r['n_wf']}).",
          "- Per class year (in-sample): " + ", ".join(f"{y} {v:+.2f}" for y, v in r["slope_by_year"].items()) + ".",
          "",
          "A positive slope means programs the offer model liked more than the consensus did beat the",
          "consensus forecast, i.e. the offer model's disagreement carried information.", ""]
    s = r["split"]
    L += [f"### Split-sample test: does a program's disagreement up to {SPLIT} predict its later outcomes?", "",
          f"{s['n']} programs with ≥ 3 classes in each half. Spearman of early mean d with later mean d: "
          f"**{s['rho_d']:.2f}**; with later mean u: **{s['rho_u']:+.2f}**; with later walk-forward "
          f"outperformance (−error of consensus + prior): **{s['rho_wf']:+.2f}**.", "",
          f"| programs by mean d, classes ≤ {SPLIT} | n | mean d (early) | mean d (later) | later u | later walk-forward outperformance |",
          "|---|---:|---:|---:|---:|---:|"]
    for g in s["terciles"]:
        L.append(f"| {g['label']} | {g['n']} | {g['d_early']:+.2f} | {g['d_late']:+.2f} | {g['u_late']:+.2f} | {g['wf_late']:+.2f} |")
    L += ["", "### By conference (conference in the class's first season)", "",
          "MAE columns: within-year in-sample fits of `ln(rank) + prior SRS` for each ranking (same",
          "number of fitted coefficients), mean |error| in the group. Slope: u on d within the group.", "",
          "| conference | program-classes | programs | mean d | years d > 0 | mean u | MAE consensus | MAE offer | slope u~d | contested commits |",
          "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for c, v in sorted(r["conf_tab"].items(), key=lambda kv: -kv[1]["d"]):
        L.append(f"| {c} | {v['n']} | {v['programs']} | {v['d']:+.2f} | {v['d_years_pos']}/{v['years']} | {v['u']:+.2f} | "
                 f"{v['mae_cons']:.2f} | {v['mae_offer']:.2f} | {v['slope']:+.2f} | {v['contested']:.0%} |")
    L += ["", "| group | program-classes | mean d | mean u | MAE consensus | MAE offer | slope u~d | "
          f"walk-forward MAE {pt[0]}–{pt[-1]}: consensus / 50-50 / offer |",
          "|---|---:|---:|---:|---:|---:|---:|---|"]
    for g, v in r["group_tab"].items():
        L.append(f"| {g} | {v['n']} | {v['d']:+.2f} | {v['u']:+.2f} | {v['mae_cons']:.2f} | {v['mae_offer']:.2f} | "
                 f"{v['slope']:+.2f} | {v['wf_cons']:.2f} / {v['wf_50']:.2f} / {v['wf_offer']:.2f} (n {v['wf_n']}) |")
    cp = r["conf_pred"]
    L += ["", "### How predictive is each ranking within each conference?", "",
          "Spearman ρ between class rank and 4-season SRS among one conference's programs in one class",
          "year (conference-years with ≥ 6 programs), averaged over class years. Offer ranks use the",
          "walk-forward parameters in 2017–2022 and the v0.3.0 defaults before. \"Net\" = against the target",
          "minus a fit on prior-season SRS (what the ranking adds beyond program inertia). Within a",
          "conference the spread of talent is narrower, so ρ is lower than in the national tables.", "",
          "| conference | class years | consensus ρ | offer ρ | offer better (years) | ± se of diff | net: consensus | net: offer | offer better (net) | 2012–16: consensus / offer | 2017–22: consensus / offer | walk-forward MAE 2018–22: consensus / offer |",
          "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---|"]
    order = sorted(cp["all"], key=lambda c: (c not in POWER, -(cp["all"][c]["rho_o"] - cp["all"][c]["rho_c"])))
    for c in order:
        v = cp["all"][c]
        e, l_ = cp["early"].get(c), cp["late"].get(c)
        L.append(f"| {c} | {v['years']} | {v['rho_c']:.2f} | {v['rho_o']:.2f} | {v['rho_better']}/{v['years']} | {v['se_diff']:.2f} | "
                 f"{v['net_c']:.2f} | {v['net_o']:.2f} | {v['net_better']}/{v['net_years']} | "
                 + (f"{e['rho_c']:.2f} / {e['rho_o']:.2f}" if e else "–") + " | "
                 + (f"{l_['rho_c']:.2f} / {l_['rho_o']:.2f}" if l_ else "–") + " | "
                 + (f"{v['wf_c']:.2f} / {v['wf_o']:.2f} (n {v['wf_n']})" if "wf_c" in v else "–") + " |")
    L += ["", "### By prestige tier", "",
          "Tiers are cut two ways that favour neither ranking: **recruiting prestige** = rank of the geometric",
          "mean of the consensus and offer class ranks that year; **on-field prestige** = rank of the prior-season",
          "SRS (classes 2013–2022). Within a tier: each ranking's Spearman ρ with the 4-season SRS per class year",
          "(averaged; ± se of the offer − consensus difference), the same against the target net of prior SRS,",
          "the in-sample forecast MAE (within-year `ln(rank) + prior SRS` fits, all classes), and the strict",
          "walk-forward MAE 2018–2022 with Δ = offer − consensus and a program-clustered 95% interval.",
          "Within a tier the spread of talent is narrow, so ρ is much lower than nationally.", ""]
    for key, label in [(f"{k}|{name}", f"{lab}: {name}") for name in TIER_SETS
                       for k, lab in [("recruiting", "Recruiting prestige"), ("onfield", "On-field prestige (prior-season SRS rank)")]]:
        L += [f"**{label}**", "",
              "| tier | program-classes | consensus ρ | offer ρ | offer better (years) | ± se | 2012–16 cons / offer | 2017–22 cons / offer | net ρ cons / offer | MAE cons / offer (in-sample) | walk-forward MAE cons / offer | Δ (95% interval) | offer better (test years) |",
              "|---|---:|---:|---:|---:|---:|---|---|---|---|---|---|---:|"]
        for v in r["prestige"][key]:
            b = v["boot"]
            L.append(f"| {v['tier']} | {v['n']} | {v['rho_c']:.2f} | {v['rho_o']:.2f} | {v['better']}/{v['years']} | {v['se']:.2f} | "
                     f"{v['early'][0]:.2f} / {v['early'][1]:.2f} | {v['late'][0]:.2f} / {v['late'][1]:.2f} | "
                     f"{v['net_c']:.2f} / {v['net_o']:.2f} | {v['mae_c']:.2f} / {v['mae_o']:.2f} | "
                     f"{v['wf_c']:.2f} / {v['wf_o']:.2f} | {b['diff']:+.2f} ({b['lo']:+.2f} to {b['hi']:+.2f}) | {v['wf_better']}/{v['wf_years']} |")
        L.append("")
    L += ["", "### Power conferences vs everyone else", "",
          "Offer-only vs consensus-only forecast (`ln(rank) + prior SRS`). Early classes: within-year",
          f"in-sample fits. Walk-forward {pt[0]}–{pt[-1]}: Δ = MAE minus consensus MAE, program-clustered 95% interval.",
          "This split was looked for after seeing the walk-forward groups above, so the early-class",
          "columns are the check that it is not a hindsight split.", "",
          "| tier | early 2013–17 MAE consensus / offer | offer better (early years) | walk-forward consensus MAE | Δ offer only | Δ 50/50 blend | offer better (test years) |",
          "|---|---|---:|---:|---|---|---:|"]
    for g, v in r["tier_tab"].items():
        o, h = v["offer"], v["half"]
        L.append(f"| {g} | {v['early_cons']:.2f} / {v['early_offer']:.2f} | {v['early_years_better']}/{v['early_years']} | "
                 f"{v['wf_cons']:.2f} | {o['diff']:+.3f} ({o['lo']:+.2f} to {o['hi']:+.2f}) | "
                 f"{h['diff']:+.3f} ({h['lo']:+.2f} to {h['hi']:+.2f}) | {o['years_better']}/{o['years']} |")
    L += ["", f"Hybrid (consensus for Power programs, offer model for the rest), walk-forward: MAE "
          f"{r['hybrid_mae']:.3f} vs {r['fc'][0.0]['mae']:.3f} for the consensus. Not adopted: the non-Power edge "
          "is absent in the early classes, so it fails the development-classes rule.", ""]
    pc = r["prog_corr"]
    L += ["", f"### Programs (≥ {MIN_CLASSES} scored classes), sorted by mean d", "",
          f"Across these {pc['n']} programs, Spearman of mean d with mean u: **{pc['d_u']:+.2f}**.",
          "`same sign` = classes in which d had the program's majority sign.", "",
          "| program | conf | classes | median consensus rank | median offer rank | mean d | ± se | same sign | mean u | contested commits |",
          "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|"]
    pt_ = r["prog_tab"]
    show = pt_[:15] + [None] + pt_[-15:]
    for q in show:
        if q is None:
            L.append("| … | | | | | | | | | |")
            continue
        L.append(f"| {q['team']} | {q['conf']} | {q['n']} | {q['cons_rank']:.0f} | {q['offer_rank']:.0f} | {q['d']:+.2f} | "
                 f"{q['d_se']:.2f} | {q['same_sign']}/{q['n']} | {q['u']:+.2f} | {q['contested']:.0%} |")
    L += ["", "Full per program-class data: `data/research/blend_disagreement.csv`.", "",
          "## Caveats", "",
          "- Same as RESEARCH.md: 6 walk-forward test years with overlapping 4-season targets; differences",
          "  of a few hundredths of ρ or a few hundredths of a point of MAE are noise.",
          "- The in-sample u fits a 3-coefficient line within each class year on the outcome itself; it is",
          "  descriptive. The walk-forward and split-sample rows are the out-of-sample checks.",
          "- d mixes taste with coverage: programs whose commits often have no competing offer on record",
          "  score low in the offer model regardless of talent (see the contested-commits column).",
          "- Conference is ESPN's for the class's first season; mean u by conference is partly",
          "  regression to the mean of conference strength, which the prior-SRS term only partly removes.",
          "", "## Run log", "", "```", *LOG, "```", ""]
    return "\n".join(L)


if __name__ == "__main__":
    main()
