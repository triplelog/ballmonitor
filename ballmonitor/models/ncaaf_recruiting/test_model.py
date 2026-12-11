"""Model-level tests for ncaaf_recruiting (the ballmonitor predict() contract)."""

import math

import pytest

from ballmonitor.core import registry


def _model(**overrides):
    return registry.load_model("ncaaf_recruiting", overrides=overrides or None)


def test_class_score_is_sum_of_recruit_points():
    # With recruit_points = rating (no decay) the class score is the plain sum of
    # recruit scores, i.e. commits * average recruit score.
    pred = _model(**{"formulas.recruit_points": "rating"}).predict({"year": 2024, "team": "Georgia"})
    e = pred.extras
    assert e["score"] == pytest.approx(e["commits"] * e["avg_score"], abs=0.2)


def test_decay_lowers_class_score():
    base = _model().predict({"year": 2024, "team": "Georgia"}).extras["score"]
    steep = _model(rank_decay=0.8).predict({"year": 2024, "team": "Georgia"}).extras["score"]
    flat = _model(rank_decay=1.0).predict({"year": 2024, "team": "Georgia"}).extras["score"]
    assert steep < base < flat


def test_unit_scores_are_rank_discounted():
    # Hand case: Big signs 4 defenders scoring 1.0, Small 2 defenders scoring 1.8 (+ a QB).
    from ballmonitor.models.ncaaf_recruiting.src.models import RankingResult, Recruit, TeamRating
    from ballmonitor.models.ncaaf_recruiting.src.position_model import PositionalRankingEngine

    def rec(team, pos, score):
        return Recruit(url="", year=2024, name="x", position=pos, hometown="", stars=3,
                       committed_team=team, score=score)
    recs = [rec("Big", "LB", 1.0) for _ in range(4)] + [rec("Small", "CB", 1.8), rec("Small", "S", 1.8),
                                                         rec("Small", "QB", 2.0)]
    res = RankingResult(year=2024, teams=[TeamRating(name="Big"), TeamRating(name="Small")], recruits=recs)
    flat = PositionalRankingEngine(rank_decay=1.0).evaluate(res).by_name
    assert flat["big"].defense_score == pytest.approx(4.0)
    assert flat["big"].defense_rank == 1  # plain sum: four 1.0s beat two 1.8s
    dec = PositionalRankingEngine(rank_decay=0.5).evaluate(res).by_name
    assert dec["big"].defense_score == pytest.approx(1 + 0.5 + 0.25 + 0.125)
    assert dec["small"].defense_score == pytest.approx(1.8 + 0.9)
    assert dec["small"].defense_rank == 1
    # run/pass parts share the side's weights: LB 60/40 run/pass
    assert dec["big"].run_defense_score == pytest.approx(0.6 * 1.875)
    # each side restarts at its own best recruit
    assert dec["small"].offense_score == pytest.approx(2.0)
    # without an explicit decay the result's unit_points (set by the model) is used
    res.unit_points = lambda c, k: c * 0.5 ** (k - 1)
    assert PositionalRankingEngine().evaluate(res).by_name["big"].defense_score == pytest.approx(1.875)


def test_unit_rank_decay_moves_unit_scores():
    g = {"year": 2024, "team": "Georgia"}
    base = _model().predict(g).extras["unit_breakdown"]
    flat = registry.load_model("ncaaf_recruiting", variant="undiscounted_units").predict(g).extras["unit_breakdown"]
    steep = _model(unit_rank_decay=0.8).predict(g).extras["unit_breakdown"]
    for k in ("offense_score", "defense_score"):
        assert steep[k] < base[k] < flat[k]
    # class score untouched by the unit decay
    assert _model(unit_rank_decay=0.8).predict(g).extras["score"] == _model().predict(g).extras["score"]


def test_basketball_uses_basketball_params():
    m = _model(bball_quality_power=0.4)
    a = m.predict({"sport": "mbb", "year": 2025, "team": "Duke"}).extras["score"]
    b = _model().predict({"sport": "mbb", "year": 2025, "team": "Duke"}).extras["score"]
    assert a != b
    # Football params must not leak into basketball runs.
    c = _model(quality_power=0.9).predict({"sport": "mbb", "year": 2025, "team": "Duke"}).extras["score"]
    assert c == b


@pytest.mark.parametrize(
    "inputs, match",
    [
        ({"team": "Hogwarts"}, "no committed recruits"),
        ({"sport": "nhl"}, "unknown sport"),
        ({"year": "abc"}, "integer"),
        ({"year": 2011}, "no NCAAF Football recruit data"),
        ({"method": "magic"}, "unknown method"),
        ({"sport": "wbb", "year": 2024, "team": "UCLA"}, "competing offers"),
    ],
)
def test_bad_inputs_raise_value_error(inputs, match):
    with pytest.raises(ValueError, match=match):
        _model().predict(inputs)


def test_sequential_elo_runs_without_positional_breakdown():
    pred = _model().predict({"year": 2024, "team": "Georgia", "method": "sequential_elo"})
    assert pred.extras["unit_breakdown"] is None
    assert pred.extras["rank"] >= 1


def test_projection_matches_formula_and_falls_with_rank():
    m = _model()
    pred = m.predict({"year": 2024, "team": "Georgia"})
    e = pred.extras
    import math
    p = m.params
    # Georgia's 2023 SRS in data/outcomes/fbs_team_srs.csv (the season before the class)
    assert e["projection"]["prior_seasons"] == [2023]
    expected = (float(p.proj_intercept) + float(p.proj_slope) * math.log(e["rank"])
                + float(p.proj_prior_weight) * e["projection"]["prior_srs"])
    assert e["projection"]["estimate"] == pytest.approx(expected, abs=0.06)
    lo, hi = e["projection"]["interval"]
    assert lo < e["projection"]["estimate"] < hi
    assert pred.interval_level == pytest.approx(0.8)
    # a lower-ranked class projects a weaker team
    weak = m.predict({"year": 2024, "team": "Kansas"}).extras
    assert weak["rank"] > e["rank"]
    assert weak["projection"]["estimate"] < e["projection"]["estimate"]


def test_prior_strength_moves_projection():
    inputs = {"year": 2024, "team": "Georgia"}  # a strong program: prior SRS well above 0
    rank = _model().predict(inputs).extras["rank"]
    base = _model().predict(inputs).extras["projection"]
    assert base["prior_srs"] > 10
    more = _model(proj_prior_weight=0.6).predict(inputs).extras["projection"]
    none = _model(proj_prior_weight=0.0).predict(inputs).extras["projection"]
    assert none["estimate"] < base["estimate"] < more["estimate"]
    # hand calculation: intercept + slope * ln(class rank) + weight * prior
    p = _model().params
    assert base["estimate"] == pytest.approx(
        float(p.proj_intercept) + float(p.proj_slope) * math.log(rank)
        + float(p.proj_prior_weight) * base["prior_srs"], abs=0.06)
    # a longer window averages more seasons
    three = _model(proj_prior_seasons=3).predict(inputs).extras["projection"]
    assert three["prior_seasons"] == [2021, 2022, 2023]


def test_prior_strength_edge_cases():
    m = _model()
    # no season before 2012 in the data: no projection, and the steps say why
    old = m.predict({"year": 2012, "team": "Alabama"})
    assert old.extras["projection"] is None and "No projected SRS" in " ".join(old.steps)
    # ... but the rank-only variant still projects
    rank_only = registry.load_model("ncaaf_recruiting", variant="class_rank_only")
    e = rank_only.predict({"year": 2012, "team": "Alabama"}).extras
    assert e["projection"]["estimate"] == pytest.approx(25.62 - 6.56 * math.log(e["rank"]), abs=0.06)
    # the newest class uses the season just played (2026 is in the data since v0.11.0)
    new = m.predict({"year": 2027, "team": "Texas A&M"})
    assert new.extras["projection"]["prior_seasons"] == [2026]
    assert "not in it yet" not in " ".join(new.steps)
    # a program with no FBS season before the class gets proj_prior_default
    jmu = m.predict({"year": 2022, "team": "James Madison"}).extras["projection"]
    assert jmu["prior_seasons"] == [] and jmu["prior_srs"] == pytest.approx(float(m.params.proj_prior_default))


def test_roster_classes_average_the_class_ranks():
    one = _model().predict({"year": 2024, "team": "Kansas"}).extras
    four = _model(proj_roster_classes=4).predict({"year": 2024, "team": "Kansas"}).extras
    assert one["projection"]["rank"] == one["rank"] == four["rank"]  # the class rank itself is unchanged
    assert four["projection"]["rank_classes"] == [2024, 2023, 2022, 2021]
    assert four["projection"]["rank"] != one["projection"]["rank"]


def test_wider_projection_sd_widens_range():
    a = _model().predict({"year": 2024, "team": "Georgia"}).extras["projection"]["interval"]
    b = _model(projection_sd=10.0).predict({"year": 2024, "team": "Georgia"}).extras["projection"]["interval"]
    assert (b[1] - b[0]) > (a[1] - a[0])


def test_basketball_has_no_projection():
    e = _model().predict({"sport": "mbb", "year": 2025, "team": "Duke"}).extras
    assert e["projection"] is None


def test_backtest_case_and_score():
    m = _model()
    inputs, actual = m.backtest_case({"year": "2021", "team": "Georgia", "future_srs": "20.5"})
    assert inputs == {"sport": "ncaaf", "year": 2021, "team": "Georgia"}
    scores = m.score(m.predict(inputs), actual)
    assert set(scores) == {"abs_error", "bias", "in_interval"}
    assert scores["abs_error"] == pytest.approx(abs(scores["bias"]))


def test_prestige_years_pools_previous_class():
    one = _model().predict({"year": 2024, "team": "Georgia"})
    two = _model(prestige_years=2).predict({"year": 2024, "team": "Georgia"})
    assert one.extras["commits"] == two.extras["commits"]  # only this class is scored
    assert one.extras["elo"] != two.extras["elo"]
    assert "earlier class" in " ".join(two.steps)


def test_in_progress_class_is_flagged():
    pred = _model().predict({"year": 2027, "team": "Texas A&M"})
    assert pred.extras["class_status"] == "in_progress"
    assert "in progress" in pred.steps[0]


def test_mbb_history_class_runs_without_pro_destinations():
    e = _model().predict({"sport": "mbb", "year": 2021, "team": "Duke"}).extras
    assert e["sport_label"] == "Men's Basketball" and e["year"] == 2021
    names = [r["team"] for r in e["rankings"]]
    assert "NBA G League" not in names and "Professional" not in names
    old = _model().predict({"sport": "mbb", "year": 2014, "team": "Duke"}).extras
    assert old["commits"] >= 1 and old["projection"] is None


def test_engine_seed_prior_and_commit_weight():
    from src.elo_engine import EloEngine
    from src.models import Recruit
    # One recruit, one school listed: the original score is 0; a committed-school term
    # gives him credit, and a seed is the strength programs start from.
    r = Recruit(url="u", year=2019, name="A", position="G", hometown="", stars=5,
                committed_team="Duke", offers=[])
    base = EloEngine(l2_reg=1.0).run(2019, [r])
    assert base.recruits[0].score == 0.0
    seeded = EloEngine(l2_reg=1.0, prior_gamma={"Duke": 2.0}, commit_weight=1.0).run(2019, [r])
    # no offer battles, so Duke's strength is its seed (2.0): score = (1 * e^2) ** 0.5 = e
    assert seeded.recruits[0].score == pytest.approx(math.e, rel=1e-6)
    assert seeded.teams[0].elo > base.teams[0].elo  # seed raised Duke's strength


def test_mbb_seed_reorders_toward_strong_programs():
    inputs = {"sport": "mbb", "year": 2019, "team": "Duke"}
    off = _model().predict(inputs).extras["rankings"]
    on = _model(bball_seed_beta=1.0, bball_l2_reg=5.0, bball_commit_weight=3.0,
                bball_aggregate="max").predict(inputs).extras["rankings"]
    blue = {"Duke", "North Carolina", "Kentucky", "Villanova", "Kansas", "Gonzaga"}
    top = lambda rk: sum(1 for t in rk[:5] if t["team"] in blue)  # noqa: E731
    assert top(on) > top(off)


def test_site_page_is_valid_and_ranks_programs():
    from ballmonitor.core import views
    from ballmonitor.models.ncaaf_recruiting import site

    model = _model()
    p = views.clean(site.page(model))
    assert views.check(p) == []
    options = p["views"][0]["options"]
    assert options[0]["label"].startswith("2027")  # newest class first
    rows = options[1]["views"][0]["rows"]  # 2026, every program with a commit
    assert len(rows) > 130 and all(r["commits"] > 0 for r in rows)
    assert [r["rank"] for r in rows] == sorted(r["rank"] for r in rows)
    top = model.predict({"sport": "ncaaf", "year": 2026, "team": rows[0]["team"]})
    assert top.extras["rank"] == 1 and top.extras["score"] == rows[0]["score"]
    # conference ranks run 1..n within each conference, in overall order; independents have none
    by_conf: dict = {}
    for r in rows:
        if r["conf"] and r["conf"] != "Independent":
            by_conf.setdefault(r["conf"], []).append(r["conf_rank"])
        else:
            assert r["conf_rank"] is None
    assert len(by_conf) >= 9 and all(v == list(range(1, len(v) + 1)) for v in by_conf.values())
    assert all(r["industry"] for r in rows[:50])  # the industry consensus covers every top program
    units = next(v for v in options[1]["views"] if v["id"].startswith("units_"))["rows"]
    assert len(units) == len(rows) and units[0]["team"] == rows[0]["team"]
    for k in ("off", "def", "run_o", "pass_o", "run_d", "pass_d"):
        ranks = sorted(u[k] for u in units if u[k] is not None)
        assert ranks[0] == 1 and len(ranks) > 100, k


def test_blended_rank_mixes_ratings_into_offer_scores():
    """Hand check of the blended score for one recruit, and the offers-only ranking is untouched."""
    import math

    from src.ratings import attach_ratings, fit_rating_line

    model = _model()
    base = model.rank_class("ncaaf", 2024)
    run = model.rank_class("ncaaf", 2024, blended=True)
    info = run["blend"]
    # (the unranked commits from the programs' lists have no rating of their own)
    assert info["rated"] / info["recruits"] > 0.6 and info["fit_slope"] > 0
    offer = {r.url: r.score for r in base["result"].recruits}
    # the line is the least-squares fit on the offers-only scores
    scored = [r for r in base["result"].recruits if r.committed_team]
    attach_ratings(model.dir / "data", 2024, scored)
    a, b, n = fit_rating_line(scored)
    assert (a, b, n) == pytest.approx((info["fit_intercept"], info["fit_slope"], info["fit_recruits"]))
    r = next(r for r in run["result"].recruits if offer.get(r.url, 0) > 5)
    assert r.score == pytest.approx(math.sqrt(offer[r.url] * math.exp(a + b * r.rating)))
    # a recruit with no competing offer still adds nothing
    lone = [r for r in run["result"].recruits if r.committed_team and not r.offers]
    assert lone and all(r.score == 0 for r in lone)
    assert [t.name for t in base["result"].teams[:10]] == [
        t.name for t in model.rank_class("ncaaf", 2024)["result"].teams[:10]]

    pred = model.predict({"sport": "ncaaf", "year": 2024, "team": "Georgia"})
    assert pred.outcomes[0].label == "Georgia Class Score"          # offers only stays primary
    blended = pred.extras["blended"]
    assert blended["rank"] == run["result"].by_name["georgia"].rank
    assert any(o.label == "Blended Class Rank" for o in pred.outcomes)


def test_blend_overrides_move_the_blended_ranking():
    def ranks(**overrides):
        model = _model(**overrides)
        return {t.name: t.total_score for t in model.rank_class("ncaaf", 2022, blended=True)["result"].teams}

    half, offers_only = ranks(), ranks(blend_rating_weight=0.0)
    base = {t.name: t.total_score for t in _model().rank_class("ncaaf", 2022)["result"].teams}
    assert offers_only == pytest.approx(base)                      # weight 0 = the offers-only scores
    assert half != pytest.approx(base)
    credited = ranks(no_offer_rating_credit=1.0)
    assert all(credited[t] >= half[t] - 1e-9 for t in half) and sum(credited.values()) > sum(half.values())
    off = _model(blend_rating_weight=0.0).predict(
        {"sport": "ncaaf", "year": 2022, "team": "Georgia"})
    assert off.extras["blended"] is None
    with pytest.raises(ValueError, match="football-only"):
        _model().rank_class("mbb", 2025, blended=True)


def test_rating_matching_by_address_and_name():
    from src.ratings import name_key, rating_for

    data = _model().dir / "data"
    assert name_key("D.J. Smith Jr.") == name_key("DJ SMITH") == "DJ SMITH"
    by_url = rating_for(data, 2023, "https://www.on3.com/db/arch-manning-7353/", "ARCH MANNING", "New Orleans, LA")
    by_name = rating_for(data, 2023, "https://n.rivals.com/x", "Arch Manning", "New Orleans, LA")
    assert by_url == by_name and by_url > 98
    assert rating_for(data, 2023, "", "NO SUCH RECRUIT", "Nowhere, ZZ") is None


def test_unranked_commits_from_program_lists_are_added_once():
    """football{year}_extra.csv rows join the class; a recruit already in the class file is not doubled."""
    import csv

    from src.data_loader import DataLoader

    data = _model().dir / "data"
    recruits = DataLoader(data).load_recruits(2024)
    with open(data / "recruits" / "football2024done.csv", newline="", encoding="utf-8") as fh:
        main = [r for r in csv.reader(fh) if len(r) >= 7 and r[6].strip()]
    with open(data / "recruits" / "football2024_extra.csv", newline="", encoding="utf-8") as fh:
        extra = [r for r in csv.reader(fh) if len(r) >= 7 and r[6].strip()]
    assert len(main) < len(recruits) <= len(main) + len(extra) and len(extra) > 500
    urls = [r.url for r in recruits]
    assert len(urls) == len(set(urls))
    navy = [r for r in recruits if r.committed_team == "Navy"]
    assert len(navy) >= 20          # the class file has one or two On3-ranked Navy commits
    assert not (data / "recruits" / "football2019_extra.csv").exists()   # the Rivals-era files are whole


def test_page_lists_other_schools_only_with_enough_commits():
    from . import site

    model = _model()
    conf = site.conferences()
    _, info = site._year_views(model, 2027, conf)
    rows = info["rows"]
    assert [r["rank"] for r in rows] == list(range(1, len(rows) + 1))       # counted among the listed
    other = [r for r in rows if not r["conf"]]
    assert other and all(r["commits"] >= int(model.params.site_min_commits_other) for r in other)
    _, strict = site._year_views(_model(site_min_commits_other=40), 2027, conf)
    assert all(r["conf"] for r in strict["rows"])


def test_page_projected_strength_table_ranks_fbs_programs():
    from . import site

    model = _model()
    conf = site.conferences()
    views, _ = site._year_views(model, 2027, conf)
    table = next(v for v in views if v["id"] == "projected_2027")
    rows = table["rows"]
    assert [r["rank"] for r in rows] == list(range(1, len(rows) + 1)) and len(rows) > 120
    assert all(a["proj"] >= b["proj"] for a, b in zip(rows, rows[1:]))
    assert all(conf.get(r["team"]) for r in rows)                      # FBS only
    georgia = next(r for r in rows if r["team"] == "Georgia")
    pred = model.predict({"sport": "ncaaf", "year": 2027, "team": "Georgia"})
    assert georgia["proj"] == pytest.approx(pred.extras["projection"]["estimate"], abs=0.051)
    assert pred.extras["projection"]["prior_seasons"] == [2026]        # last season, not 2025
    sec = [r for r in rows if r["conf"] == "SEC"]
    assert [r["conf_label"] for r in sec] == [f"SEC (#{i}/{len(sec)})" for i in range(1, len(sec) + 1)]
    # 2012 has no earlier season, so no projection table; an old class leaves out later FBS newcomers
    assert not any(v["id"].startswith("projected") for v in site._year_views(model, 2012, conf)[0])
    old = next(v for v in site._year_views(model, 2013, conf)[0] if v["id"] == "projected_2013")
    assert all(r["prior"] is not None for r in old["rows"])


def test_team_pages_show_the_projected_rank():
    from . import site

    page = site.page(_model())
    team = next(v for v in page["views"] if v["id"] == "team")
    georgia = next(o for o in team["options"] if o["label"] == "Georgia")
    table = next(v for v in georgia["views"] if v["kind"] == "table")
    assert any(c["key"] == "proj_rank" and c["label"] == "Projected rank" for c in table["columns"])
    by_class = {r["year"][:4]: r["proj_rank"] for r in table["rows"]}
    assert by_class["2012"] is None and all(isinstance(by_class[str(y)], int) for y in range(2013, 2028))
    year = next(v for v in page["views"] if v["id"] == "by_year")["options"][0]      # newest class
    projected = next(v for v in year["views"] if v["id"].startswith("projected_"))
    assert by_class["2027"] == next(r["rank"] for r in projected["rows"] if r["team"] == "Georgia")


def test_class_effect_matches_formula_and_weights_move_it():
    from .model import load_srs

    m = _model()
    ranks = {t.name: t.rank for t in m.rank_class("ncaaf", 2027)["result"].teams if t.commits_count > 0}
    eff = m.class_effects(2027, ranks)
    srs = load_srs(m.dir / "data")
    g = eff["Georgia"]
    hand = sum(w * srs[s]["Georgia"] for w, s in zip((8, 4, 2, 1), (2026, 2025, 2024, 2023))) / 15
    assert g["strength"] == pytest.approx(hand) and g["seasons"] == [2026, 2025, 2024, 2023]
    assert g["expected_rank"] == pytest.approx(math.exp(g["fit_intercept"] + g["fit_slope"] * hand))
    assert g["effect"] == pytest.approx(float(m.params.proj_slope) * (math.log(ranks["Georgia"]) - math.log(g["expected_rank"])))
    assert g["fit_slope"] < 0                                    # stronger programs sign better classes
    # a class better than expected is a positive effect, and the effects balance out across programs
    assert all((v["effect"] > 0) == (ranks[t] < v["expected_rank"]) for t, v in eff.items())
    assert abs(sum(v["effect"] for v in eff.values()) / len(eff)) < 1e-6
    one = _model(class_effect_season_weights=[1]).class_effects(2027, ranks)["Georgia"]
    assert one["strength"] == pytest.approx(srs[2026]["Georgia"]) and one["effect"] != pytest.approx(g["effect"])
    assert m.class_effects(2012, ranks) == {}                    # no earlier season
    pred = m.predict({"sport": "ncaaf", "year": 2027, "team": "Georgia"})
    assert pred.extras["class_effect"]["effect"] == pytest.approx(g["effect"], abs=0.051)
    assert pred.outcomes[0].label == "Georgia Class Score"
    # the page shows it in the projected-strength table
    from . import site
    table = next(v for v in site._year_views(m, 2027, site.conferences())[0] if v["id"] == "projected_2027")
    row = next(r for r in table["rows"] if r["team"] == "Georgia")
    assert row["effect"] == pytest.approx(g["effect"], abs=0.051) and row["change"] == pytest.approx(row["proj"] - row["prior"], abs=0.051)


def test_top_offers_counts_only_the_strongest_offers():
    """Engine: with top_offers = N a recruit's score is the summed strength of his N strongest other
    offers, so a longer list of weaker offers adds nothing; 0 counts them all."""
    from src.elo_engine import EloEngine
    from src.models import RankingMethod, Recruit

    def rec(i, team, offers):
        return Recruit(url=str(i), year=2030, name=f"r{i}", position="QB", hometown="", stars=3,
                       committed_team=team, offers=offers)
    recruits = [rec(1, "A", ["A", "B", "C", "D"]), rec(2, "B", ["B", "C"]), rec(3, "C", ["C", "D"]),
                rec(4, "A", ["A", "B"]), rec(5, "D", ["D", "A", "B", "C"])]
    kw = dict(method=RankingMethod.PLACKETT_LUCE, quality_power=1.0)
    all_ = {r.url: r.score for r in EloEngine(top_offers=0, **kw).run(2030, recruits).recruits}
    one = {r.url: r.score for r in EloEngine(top_offers=1, **kw).run(2030, recruits).recruits}
    two = {r.url: r.score for r in EloEngine(top_offers=2, **kw).run(2030, recruits).recruits}
    assert one["1"] < two["1"] < all_["1"]          # three other offers: each cap drops the weakest
    assert one["2"] == pytest.approx(all_["2"])     # one other offer: the cap changes nothing
    teams = {t.name: t.elo for t in EloEngine(top_offers=0, **kw).run(2030, recruits).teams}
    strongest = max(("B", "C", "D"), key=lambda t: teams[t])
    gamma = (teams[strongest] - 1500) * math.log(10) / 400
    assert one["1"] == pytest.approx(math.exp(gamma), rel=1e-6)   # only his strongest other offer
