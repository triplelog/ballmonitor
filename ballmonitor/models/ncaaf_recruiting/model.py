"""College recruiting team strength model (NCAAF, MBB, WBB)."""

from __future__ import annotations

import csv
import difflib
import math
import sys
from functools import lru_cache
from pathlib import Path
from statistics import NormalDist
from typing import Any

from ballmonitor.core import BaseModel, Outcome, Prediction

# Ensure model subpackage can import src
MODEL_DIR = Path(__file__).resolve().parent
if str(MODEL_DIR) not in sys.path:
    sys.path.insert(0, str(MODEL_DIR))

from src.data_loader import DataLoader
from src.elo_engine import EloEngine
from src.mbb_seed import seed_prior
from src.models import RankingMethod
from src.position_model import PositionalRankingEngine
from src.ratings import attach_ratings, fit_rating_line

SPORT_LABELS = {"ncaaf": "NCAAF Football", "mbb": "Men's Basketball", "wbb": "Women's Basketball"}


def available_years(data_dir: Path, sport: str) -> list[int]:
    pattern = "football*done.csv" if sport == "ncaaf" else f"recruits_{sport}_*.csv"
    years = []
    for f in (data_dir / "recruits").glob(pattern):
        digits = f.stem.replace("football", "").replace("done", "").rsplit("_", 1)[-1]
        if digits.isdigit():
            years.append(int(digits))
    return sorted(years)


def class_status(data_dir: Path, sport: str, year: int) -> dict[str, str]:
    """Row of data/recruits/manifest.csv (written by fetch.py) for this file, if any."""
    path = data_dir / "recruits" / "manifest.csv"
    if path.exists():
        with open(path, newline="") as fh:
            for row in csv.DictReader(fh):
                if row["sport"] == sport and row["year"] == str(year):
                    return row
    return {}


@lru_cache(maxsize=4)
def load_srs(data_dir: Path) -> dict[int, dict[str, float]]:
    """data/outcomes/fbs_team_srs.csv (written by research.py): season -> program -> SRS,
    points per game against an average FBS team. Empty if the file is missing."""
    out: dict[int, dict[str, float]] = {}
    path = data_dir / "outcomes" / "fbs_team_srs.csv"
    if path.exists():
        with open(path, newline="") as fh:
            for row in csv.DictReader(fh):
                out.setdefault(int(row["season"]), {})[row["team"]] = float(row["srs"])
    return out


class NcaafRecruitingModel(BaseModel):
    def backtest_case(self, row: dict[str, str]) -> tuple[dict[str, Any], Any]:
        """data/backtest.csv (research.py): one FBS program-class per row; actual is the
        program's mean SRS over the class's four seasons (season year .. year+3)."""
        inputs = {"sport": "ncaaf", "year": int(row["year"]), "team": row["team"]}
        return inputs, float(row["future_srs"])

    def backtest_group(self, row: dict[str, str]) -> str | None:
        return row.get("year")

    def score(self, prediction: Prediction, actual: Any) -> dict[str, float]:
        """Scores the projected 4-season SRS (not the class score, which has no units)."""
        proj = prediction.extras.get("projection")
        if not proj:
            raise ValueError("no projection for this prediction (football, plackett_luce only)")
        err = proj["estimate"] - float(actual)
        lo, hi = proj["interval"]
        return {"abs_error": abs(err), "bias": err, "in_interval": float(lo <= actual <= hi)}

    def rank_class(self, sport: str, year: int, method: RankingMethod = RankingMethod.PLACKETT_LUCE,
                   blended: bool = False) -> dict[str, Any]:
        """Rank every program for one sport-year (used by predict() and the public page).

        `blended` (football, Plackett-Luce): the second ranking, in which each recruit's offer
        score is mixed with the recruiting services' rating (formulas rating_score and
        blended_recruit_score) before the class sums. Program strengths are the same fit.

        Returns the engine result (all teams and scored recruits) plus the settings used."""
        p = self.params
        is_bball = sport in ("mbb", "wbb")
        decay = float(p.rotation_decay) if is_bball else float(p.rank_decay)
        q_power = float(p.bball_quality_power) if is_bball else float(p.quality_power)
        l2_reg = float(p.bball_l2_reg) if is_bball else float(p.l2_reg)
        c_weight = float(p.cornerstone_weight) if is_bball else 0.0

        data_dir = MODEL_DIR / "data"
        loader = DataLoader(data_dir)
        try:
            recruits = loader.load_recruits(year, geolocate=False, sport=sport)
        except FileNotFoundError:
            raise ValueError(
                f"no {SPORT_LABELS[sport]} recruit data for {year}; available years: "
                f"{', '.join(str(y) for y in available_years(data_dir, sport)) or 'none'}"
            ) from None

        # The method needs competing offers; a file without them (e.g. the ESPN
        # WBB 2024 scrape, commits only) cannot produce meaningful scores.
        committed = [r for r in recruits if r.committed_team]
        coverage = (
            sum(1 for r in committed if any(t != r.committed_team for t in r.offers)) / len(committed)
            if committed else 0.0
        )
        if coverage < float(p.min_offer_coverage):
            raise ValueError(
                f"{SPORT_LABELS[sport]} {year} data has competing offers for only {coverage:.0%} of "
                f"committed recruits (min_offer_coverage = {float(p.min_offer_coverage):.0%}); "
                "offer-based rankings are not meaningful for this file"
            )

        # Optionally fit program prestige on earlier classes' offer battles too (they are
        # known when this class signs); only this class is scored.
        history: list = []
        prestige_years = int(p.prestige_years) if sport == "ncaaf" else 1
        for back in range(1, prestige_years):
            try:
                history.extend(loader.load_recruits(year - back, geolocate=False, sport=sport))
            except FileNotFoundError:
                break
        fit_recruits = recruits + history if history else None
        status = class_status(data_dir, sport, year)

        def points(rating: float, rank: int) -> float:
            return float(p.formula("recruit_points", rating=rating, rank=rank, decay=decay))

        blend_info: dict[str, Any] = {}

        def blend(scored: list) -> None:
            """Offer score -> blended score, in place (see MODEL.md, "Blended ranking")."""
            rated = attach_ratings(data_dir, year, scored)
            intercept, slope, used = fit_rating_line(scored)
            if used < int(p.blend_min_rated):
                raise ValueError(
                    f"{SPORT_LABELS[sport]} {year}: only {used} recruits have both competing offers and a "
                    f"service rating (blend_min_rated = {int(p.blend_min_rated)}); no blended ranking")
            credit = float(p.no_offer_rating_credit)
            for r in scored:
                rating_score = float(p.formula("rating_score", rating=r.rating, fit_intercept=intercept,
                                               fit_slope=slope))
                if r.score > 0:
                    r.score = float(p.formula("blended_recruit_score", offer_score=r.score,
                                              rating_score=rating_score))
                else:   # no competing offer on record: nothing to blend with
                    r.score = credit * rating_score
            blend_info.update(rated=rated, recruits=len(scored), fit_intercept=intercept, fit_slope=slope,
                              fit_recruits=used)

        if blended and (sport != "ncaaf" or method is not RankingMethod.PLACKETT_LUCE):
            raise ValueError("the blended ranking is football-only and needs method plackett_luce")
        seed_beta = float(p.bball_seed_beta) if sport == "mbb" else 0.0
        prior = seed_prior(data_dir, year, {t for r in recruits for t in r.all_teams}, seed_beta)
        engine = EloEngine(
            method=method,
            prior_gamma=prior,
            commit_weight=float(p.bball_commit_weight) if is_bball else 0.0,
            aggregate=str(p.bball_aggregate) if is_bball else "sum",
            l2_reg=l2_reg,
            quality_power=q_power,
            top_offers=0 if is_bball else int(p.top_offers),
            rank_decay=decay,
            volume_discount=float(p.volume_discount),
            cornerstone_weight=c_weight,
            base_elo=float(p.base_elo),
            points_fn=points,
            adjust_scores=blend if blended else None,
        )
        result = engine.run(year, recruits, fit_recruits=fit_recruits)
        if sport == "ncaaf":
            unit_decay = float(p.unit_rank_decay)
            result.unit_points = lambda contrib, rank: float(
                p.formula("recruit_points", rating=contrib, rank=rank, decay=unit_decay))
        return {"recruits": recruits, "coverage": coverage, "history": history,
                "prestige_years": prestige_years, "status": status, "result": result,
                "decay": decay, "q_power": q_power, "l2_reg": l2_reg, "c_weight": c_weight,
                "blend": blend_info}

    def roster_rank(self, year: int, team: str, rank: int, classes: int) -> tuple[float, list[int]]:
        """Geometric mean of the program's national class rank over this class and the
        `classes - 1` before it (those with a recruit file); a class in which the program
        signed nobody counts as one place below last. Returns (rank, class years used)."""
        if not hasattr(self, "_class_ranks"):
            self._class_ranks: dict[int, tuple[dict[str, int], int]] = {}
        logs, used = [math.log(rank)], [year]
        for back in range(1, classes):
            y = year - back
            if y not in self._class_ranks:
                try:
                    teams = self.rank_class("ncaaf", y)["result"].teams
                except ValueError:
                    teams = []
                self._class_ranks[y] = ({t.name.lower(): t.rank for t in teams}, len(teams))
            ranks, n = self._class_ranks[y]
            if n:
                logs.append(math.log(ranks.get(team.lower(), n + 1)))
                used.append(y)
        return math.exp(sum(logs) / len(logs)), used

    def prior_strength(self, year: int, team: str) -> dict[str, Any] | None:
        """The program's mean SRS over the last `proj_prior_seasons` seasons in the data
        before the class year (normally ending with season year - 1, which is over when
        the class signs; an older season when the data stops earlier). None when the data
        has no earlier season; a program without a rating in them (new to FBS) gets
        `proj_prior_default`."""
        p = self.params
        srs = load_srs(MODEL_DIR / "data")
        window = sorted(s for s in srs if s < year)[-int(p.proj_prior_seasons):]
        if not window:
            return None
        values = [srs[s][team] for s in window if team in srs[s]]
        if not values:
            return {"value": float(p.proj_prior_default), "seasons": [], "window": window}
        return {"value": sum(values) / len(values),
                "seasons": [s for s in window if team in srs[s]], "window": window}

    def class_effects(self, year: int, ranks: dict[str, int]) -> dict[str, dict[str, float]]:
        """Football: how much better or worse each program's class is than programs of its
        strength usually sign, in points per game of projected strength.

        Strength = the program's SRS over the seasons before the class, weighted by
        class_effect_season_weights (most recent first; seasons it has no rating for are left
        out). Across the programs rated in the latest of those seasons and holding a class rank
        in `ranks` (program -> national class rank), a least-squares line of ln(rank) on
        strength gives the rank expected at each strength (formula expected_class_rank);
        formula class_effect turns actual vs expected into points. Returns program ->
        {effect, expected_rank, strength}; empty when the data has no earlier season."""
        p = self.params
        srs = load_srs(MODEL_DIR / "data")
        weights = [float(w) for w in p.class_effect_season_weights]
        seasons = sorted((s for s in srs if s < year), reverse=True)[:len(weights)]
        if not seasons:
            return {}
        strength = {}
        for team in srs[seasons[0]]:
            if team in ranks:
                pairs = [(w, srs[s][team]) for w, s in zip(weights, seasons) if team in srs[s]]
                strength[team] = sum(w * v for w, v in pairs) / sum(w for w, _ in pairs)
        n = len(strength)
        if n < 3:
            return {}
        mx = sum(strength.values()) / n
        my = sum(math.log(ranks[t]) for t in strength) / n
        sxx = sum((x - mx) ** 2 for x in strength.values())
        slope = sum((strength[t] - mx) * (math.log(ranks[t]) - my) for t in strength) / sxx if sxx > 0 else 0.0
        intercept = my - slope * mx
        out = {}
        for team, x in strength.items():
            expected = float(p.formula("expected_class_rank", strength=x, fit_intercept=intercept, fit_slope=slope))
            out[team] = {"effect": float(p.formula("class_effect", rank=ranks[team], expected_rank=expected)),
                         "expected_rank": expected, "strength": x, "seasons": seasons,
                         "fit_intercept": intercept, "fit_slope": slope}
        return out

    def projected_strength(self, year: int, team: str, rank: int) -> dict[str, Any] | None:
        """Football: the program's expected mean SRS over the class's four seasons (formula
        projected_srs) from its national class rank and prior strength, with the half-width
        of the projection_level range. None when the projection needs a prior strength and
        the data has no season before the class. Used by predict() and the public page."""
        p = self.params
        prior = self.prior_strength(year, team)
        uses_prior = float(p.proj_prior_weight) != 0.0
        if prior is None and uses_prior:
            return None
        proj_rank, rank_years = self.roster_rank(year, team, rank, int(p.proj_roster_classes))
        prior_srs = prior["value"] if prior else 0.0
        est = float(p.formula("projected_srs", rank=proj_rank, prior_srs=prior_srs))
        half = NormalDist().inv_cdf(0.5 + float(p.projection_level) / 2) * float(p.projection_sd)
        return {"estimate": est, "half": half, "rank": proj_rank, "rank_years": rank_years,
                "prior": prior, "prior_srs": prior_srs, "uses_prior": uses_prior}

    def predict(self, inputs: dict[str, Any]) -> Prediction:
        p = self.params
        sport = str(inputs.get("sport", "ncaaf")).strip().lower()
        if sport not in SPORT_LABELS:
            raise ValueError(f"unknown sport {sport!r}; use one of {', '.join(SPORT_LABELS)}")
        try:
            year = int(inputs.get("year", 2024))
        except (TypeError, ValueError):
            raise ValueError(f"year must be an integer class year, got {inputs.get('year')!r}") from None
        team_input = str(inputs.get("team", "Georgia")).strip()
        method_str = str(inputs.get("method", "plackett_luce")).strip().lower()
        methods = {m.value: m for m in RankingMethod}
        if method_str not in methods:
            raise ValueError(f"unknown method {method_str!r}; use one of {', '.join(methods)}")
        method = methods[method_str]

        run = self.rank_class(sport, year, method)
        recruits, coverage, history = run["recruits"], run["coverage"], run["history"]
        prestige_years, status, result = run["prestige_years"], run["status"], run["result"]
        decay, q_power, l2_reg, c_weight = run["decay"], run["q_power"], run["l2_reg"], run["c_weight"]
        is_bball = sport in ("mbb", "wbb")
        if not result.teams:
            raise ValueError(f"no rankable programs in {SPORT_LABELS[sport]} {year} data")

        key = team_input.lower()
        target = next((t for t in result.teams if t.name.lower() == key), None)
        if target is None:
            names = [t.name for t in result.teams]
            close = difflib.get_close_matches(team_input, names, n=3, cutoff=0.6)
            hint = f" Did you mean: {', '.join(close)}?" if close else ""
            raise ValueError(
                f"team {team_input!r} has no committed recruits in {SPORT_LABELS[sport]} {year} data.{hint}"
            )

        t_name = target.name
        sport_label = SPORT_LABELS[sport]

        # Gather top committed recruits for the selected team
        team_commits = [
            r for r in result.recruits if r.committed_team.lower() == t_name.lower()
        ]
        team_commits.sort(key=lambda r: r.score, reverse=True)

        outcomes = [
            Outcome(
                label=f"{t_name} Class Score",
                estimate=round(float(target.total_score), 1),
                fmt="number",
                group="Class Summary",
                note=f"National rank #{target.rank} of {len(result.teams)}",
            ),
            Outcome(
                label="Total Commits",
                estimate=float(target.commits_count),
                fmt="int",
                group="Class Summary",
                note="Commits so far" if status.get("status") == "in_progress" else "Signed recruits",
            ),
            Outcome(
                label="Program Offer Elo",
                estimate=round(float(target.elo), 0),
                fmt="number",
                group="Class Summary",
                note="Offer-win prestige",
            ),
            Outcome(
                label="Average Recruit Caliber",
                estimate=round(float(target.avg_recruit_score), 2),
                fmt="number",
                group="Class Summary",
                note="Mean recruit score",
            ),
        ]

        # Football: turn the national class rank and the program's own recent strength
        # into an expected team strength (mean SRS over the class's four seasons); the
        # line is fitted in research.py.
        projection = None
        proj_note = ""
        if sport == "ncaaf" and method is RankingMethod.PLACKETT_LUCE:
            proj = self.projected_strength(year, t_name, target.rank)
            if proj is None:
                proj_note = (f"No projected SRS: the data has no season before {year}, so the program's "
                             "prior strength is unknown (variant class_rank_only projects from the rank alone)")
            else:
                prior, uses_prior, prior_srs = proj["prior"], proj["uses_prior"], proj["prior_srs"]
                proj_rank, rank_years, est, half = proj["rank"], proj["rank_years"], proj["estimate"], proj["half"]
                projection = {"estimate": round(est, 1), "interval": [round(est - half, 1), round(est + half, 1)],
                              "rank": round(proj_rank, 2), "rank_classes": rank_years,
                              "prior_srs": round(prior_srs, 2) if prior else None,
                              "prior_seasons": prior["seasons"] if prior else []}
                rank_text = (f"rank {target.rank}" if len(rank_years) == 1 else
                             f"rank {proj_rank:.1f} (geometric mean of the class ranks {rank_years[-1]}-{rank_years[0]})")
                if not uses_prior:
                    prior_text = "prior strength not used (proj_prior_weight = 0)"
                elif prior["seasons"]:
                    stale = prior["window"][-1] < year - 1
                    prior_text = (f"prior SRS {prior_srs:+.1f} (mean of season"
                                  + ("s " if len(prior["seasons"]) > 1 else " ")
                                  + ", ".join(str(s_) for s_ in prior["seasons"])
                                  + (f", the latest in the data; season {year - 1} is not in it yet" if stale else "")
                                  + ")")
                else:
                    prior_text = (f"prior SRS {prior_srs:+.1f} (no rated FBS season in "
                                  + "-".join(str(s_) for s_ in sorted({prior["window"][0], prior["window"][-1]}))
                                  + ": proj_prior_default)")
                proj_note = (f"Projected SRS = {p.expr('projected_srs')} at {rank_text}, {prior_text} = "
                             f"{est:+.1f}; {float(p.projection_level):.0%} range +/- {half:.1f} "
                             f"(projection_sd = {float(p.projection_sd):g})")
                outcomes.insert(1, Outcome(
                    label="Projected 4-season SRS",
                    estimate=round(est, 1),
                    interval=(round(est - half, 1), round(est + half, 1)),
                    fmt="number",
                    group="Class Summary",
                    note="pts/game vs avg FBS, seasons Y..Y+3",
                ))

        # Football: the class against what programs of this strength usually sign.
        class_effect = None
        effect_note = ""
        if sport == "ncaaf" and method is RankingMethod.PLACKETT_LUCE:
            eff = self.class_effects(year, {t.name: t.rank for t in result.teams if t.commits_count > 0}).get(t_name)
            if eff:
                class_effect = {"effect": round(eff["effect"], 1), "expected_rank": round(eff["expected_rank"], 1),
                                "strength": round(eff["strength"], 2), "seasons": eff["seasons"]}
                effect_note = (
                    f"Class effect = {p.expr('class_effect')}, expected_rank = {p.expr('expected_class_rank')} "
                    f"(this class's line over rated FBS programs: intercept {eff['fit_intercept']:.2f}, slope "
                    f"{eff['fit_slope']:.4f}) at strength {eff['strength']:+.1f} (SRS of seasons "
                    f"{', '.join(str(s_) for s_ in eff['seasons'])}, weights "
                    f"{', '.join(f'{float(w):g}' for w in p.class_effect_season_weights)}): expected rank "
                    f"{eff['expected_rank']:.0f}, actual {target.rank}, effect {eff['effect']:+.1f} points/game")
                outcomes.append(Outcome(
                    label="Class Effect",
                    estimate=round(eff["effect"], 1),
                    fmt="number",
                    group="Class Summary",
                    note=f"pts/game vs the class a program this strong usually signs (rank {eff['expected_rank']:.0f})",
                ))

        # Football: the second, blended ranking (offers mixed with the services' ratings).
        blended = None
        blend_note = ""
        if sport == "ncaaf" and method is RankingMethod.PLACKETT_LUCE and float(p.blend_rating_weight) > 0:
            try:
                b_run = self.rank_class(sport, year, method, blended=True)
            except ValueError as exc:
                blend_note = f"No blended rank: {exc}"
            else:
                b_team = b_run["result"].by_name.get(t_name.lower())
                info = b_run["blend"]
                if b_team:
                    blended = {"rank": b_team.rank, "score": round(float(b_team.total_score), 1),
                               "rating_weight": float(p.blend_rating_weight),
                               "rated_share": round(info["rated"] / info["recruits"], 3),
                               "fit_intercept": round(info["fit_intercept"], 4),
                               "fit_slope": round(info["fit_slope"], 5),
                               "rankings": [{"rank": t.rank, "team": t.name, "score": round(float(t.total_score), 1)}
                                            for t in b_run["result"].teams[:25]]}
                    blend_note = (
                        f"Blended rank: recruit score = {p.expr('blended_recruit_score')} with rating_score = "
                        f"{p.expr('rating_score')} (this class's line: intercept {info['fit_intercept']:.2f}, slope "
                        f"{info['fit_slope']:.4f}, fitted on {info['fit_recruits']} recruits); "
                        f"{info['rated'] / info['recruits']:.0%} of commits have a rating of their own, the rest "
                        f"the typical rating for their stars; a recruit with no competing offer gets "
                        f"no_offer_rating_credit = {float(p.no_offer_rating_credit):g} x rating_score. "
                        f"{t_name}: #{b_team.rank} (offers only: #{target.rank})")
                    outcomes.insert(1, Outcome(
                        label="Blended Class Rank",
                        estimate=float(b_team.rank),
                        fmt="int",
                        group="Class Summary",
                        note=f"offers + service ratings ({float(p.blend_rating_weight):.0%} rating); offers only #{target.rank}",
                    ))

        # Positional unit breakdown for NCAAF (needs per-recruit Plackett-Luce scores)
        unit_breakdown = None
        if sport == "ncaaf" and method is RankingMethod.PLACKETT_LUCE:
            pos_engine = PositionalRankingEngine()
            pos_res = pos_engine.evaluate(result)
            pos_team = pos_res.by_name.get(t_name.lower())
            if pos_team:
                unit_breakdown = {
                    "offense_score": round(pos_team.offense_score, 1),
                    "defense_score": round(pos_team.defense_score, 1),
                    "run_offense_score": round(pos_team.run_offense_score, 1),
                    "pass_offense_score": round(pos_team.pass_offense_score, 1),
                    "run_defense_score": round(pos_team.run_defense_score, 1),
                    "pass_defense_score": round(pos_team.pass_defense_score, 1),
                }
                outcomes.append(
                    Outcome(
                        label="Offense Class Score",
                        estimate=round(float(pos_team.offense_score), 1),
                        fmt="number",
                        group="Positional breakdown",
                        note=f"pass {pos_team.pass_offense_score:.1f}, run {pos_team.run_offense_score:.1f}",
                    )
                )
                outcomes.append(
                    Outcome(
                        label="Defense Class Score",
                        estimate=round(float(pos_team.defense_score), 1),
                        fmt="number",
                        group="Positional breakdown",
                        note=f"pass {pos_team.pass_defense_score:.1f}, run {pos_team.run_defense_score:.1f}",
                    )
                )

        # Top 10 national class rankings
        for t in result.teams[:10]:
            outcomes.append(
                Outcome(
                    label=f"#{t.rank} {t.name}",
                    estimate=round(float(t.total_score), 1),
                    fmt="number",
                    group="National Class Standings",
                    note=f"Elo {t.elo:.0f}, {t.commits_count} commits",
                )
            )

        in_progress = status.get("status") == "in_progress"
        if method is RankingMethod.PLACKETT_LUCE:
            steps = [
                f"Loaded {len(recruits)} committed {sport_label} recruits for {year} "
                f"({coverage:.0%} with competing offers)"
                + (f"; class still in progress (fetched {status.get('fetched') or '?'})" if in_progress else ""),
                f"Fitted Plackett-Luce prestige for {len(result.teams)} programs by MAP (L2 = {l2_reg:g}) on "
                + (f"{len(history)} recruits from {prestige_years - 1} earlier class(es) plus this class; "
                   if history else "this class's offers; ")
                + f"Elo = {p.base_elo:g} + 400/ln(10) * gamma",
                "Recruit score = "
                + ("sum of exp(gamma) over " if q_power == 1 else "(sum of exp(gamma) over ")
                + ("losing offers" if is_bball or not int(p.top_offers)
                   else f"his {int(p.top_offers)} strongest losing offers")
                + ("" if q_power == 1 else f") ^ {q_power:g}"),
                f"Class score = sum over commits of {p.expr('recruit_points')} (decay = {decay:g})"
                + (f", times (top-2 avg / median recruit) ^ {c_weight:g}" if c_weight > 0 else ""),
                f"{t_name}: #{target.rank} of {len(result.teams)}, {target.total_score:.1f} points "
                f"from {target.commits_count} commits",
            ]
            if blend_note:
                steps.append(blend_note)
            if proj_note:
                steps.append(proj_note)
            if effect_note:
                steps.append(effect_note)
            if unit_breakdown:
                steps.append(
                    f"Unit scores: each recruit's score split by position into offense / defense and run / "
                    f"pass shares; each side sorted best first and summed with {p.expr('recruit_points')} "
                    f"(decay = unit_rank_decay {float(p.unit_rank_decay):g}): offense "
                    f"{unit_breakdown['offense_score']:.1f}, defense {unit_breakdown['defense_score']:.1f}")
        else:
            steps = [
                f"Loaded {len(recruits)} committed {sport_label} recruits for {year}",
                "Ran the legacy sequential Elo ranking (k-factor updates in offer-count order, "
                "benchmark-tier points); rank_decay, quality_power and recruit_points are not used",
                f"{t_name}: #{target.rank} of {len(result.teams)}, {target.total_score:.1f} points",
            ]

        extras = {
            "sport": sport,
            "sport_label": sport_label,
            "year": year,
            "team": t_name,
            "rank": target.rank,
            "score": round(float(target.total_score), 1),
            "elo": round(float(target.elo), 0),
            "commits": target.commits_count,
            "avg_score": round(float(target.avg_recruit_score), 2),
            "unit_breakdown": unit_breakdown,
            "projection": projection,
            "blended": blended,
            "class_effect": class_effect,
            "class_status": status.get("status", "complete"),
            "team_commits": [
                {
                    "rank": idx,
                    "name": r.name,
                    "position": r.position,
                    "stars": r.stars,
                    "hometown": r.hometown,
                    "offers_count": r.total_offers,
                    "score": round(float(r.score), 2),
                }
                for idx, r in enumerate(team_commits[:12], 1)
            ],
            "rankings": [
                {
                    "rank": t.rank,
                    "team": t.name,
                    "score": round(float(t.total_score), 1),
                    "elo": round(float(t.elo), 0),
                    "commits": t.commits_count,
                    "offers": t.offers_count,
                    "avg_score": round(float(t.avg_recruit_score), 2),
                }
                for t in result.teams[:25]
            ],
        }

        display_inputs = {
            "Sport": sport_label,
            "Year": str(year),
            "Team": t_name,
            "Method": method.value,
            "Rank decay": f"{decay:.2f}" + (" (rotation_decay)" if is_bball else " (rank_decay)"),
        }

        return self.prediction(
            inputs=display_inputs,
            outcomes=outcomes,
            steps=steps,
            interval_level=float(p.projection_level) if projection else None,
            extras=extras,
        )
