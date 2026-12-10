import datetime

import pytest

from ballmonitor.core import formula, registry
from ballmonitor.core.config import parse_value
from ballmonitor.core.params import ConfigError
from ballmonitor.core.units import format_time, parse_distance, parse_time


# ── formulas ────────────────────────────────────────────────────────────────

def test_formula_arithmetic_and_functions():
    assert formula.evaluate("t * (D / d) ** k", {"t": 10, "D": 4, "d": 2, "k": 1}) == 20
    assert formula.evaluate("max(a, 3) if a > 0 else -1", {"a": 5}) == 5
    assert formula.evaluate("logistic(0)", {}) == 0.5


@pytest.mark.parametrize("expr", [
    "__import__('os')",
    "x.__class__",
    "open('f')",
    "[1, 2]",
    "'text'",
    "lambda: 1",
])
def test_formula_rejects_unsafe_syntax(expr):
    with pytest.raises(formula.FormulaError):
        formula.check(expr, {"x"})
    with pytest.raises(formula.FormulaError):
        formula.evaluate(expr, {"x": 1})


def test_formula_check_catches_typos():
    with pytest.raises(formula.FormulaError, match="unknown name 'kk'"):
        formula.check("t * kk", {"t", "k"})


# ── config layering ─────────────────────────────────────────────────────────

def test_parse_value_uses_toml_syntax():
    assert parse_value("0.8") == 0.8
    assert parse_value("true") is True
    assert parse_value("[1, 2]") == [1, 2]
    assert parse_value("nearest") == "nearest"


def test_override_marks_param_and_keeps_default():
    cfg = registry.config_for("race_time", overrides={"fit_weight": 0.9})
    spec = cfg.params.specs["fit_weight"]
    assert spec.value == 0.9 and spec.default == 0.6 and spec.overridden


def test_variant_then_override_order():
    cfg = registry.config_for("race_time", "trust_fit", {"fit_weight": 0.7})
    assert cfg.params.fit_weight == 0.7
    assert cfg.variant == "trust_fit"


def test_out_of_range_override_rejected():
    with pytest.raises(ConfigError, match="outside its range"):
        registry.config_for("race_time", overrides={"fit_weight": 1.5})


def test_unknown_param_rejected():
    with pytest.raises(ConfigError, match="unknown parameter"):
        registry.config_for("race_time", overrides={"fit_wieght": 0.5})


def test_wrong_type_rejected():
    with pytest.raises(ConfigError, match="expects float"):
        registry.config_for("race_time", overrides={"fit_weight": "high"})


def test_bad_formula_override_rejected_at_load():
    with pytest.raises(ConfigError, match="unknown name"):
        registry.config_for("race_time", overrides={"formulas.predict": "t * (D / d) ** kk"})


def test_stub_models_refuse_to_run(monkeypatch):
    cfg = registry.config_for("race_time")
    cfg.status = "stub"
    monkeypatch.setattr(registry, "load_config", lambda *a, **kw: cfg)
    with pytest.raises(registry.ModelNotReady):
        registry.load_model("race_time")


def test_fetch_due_follows_config_season(monkeypatch):
    d = datetime.date

    def due(fetch_table, day, name="ncaaf_bowls"):
        cfg = registry.config_for(name)
        cfg.extra["fetch"] = fetch_table
        monkeypatch.setattr(registry, "config_for", lambda *a, **kw: cfg)
        return registry.fetch_due(name, today=d(*day))[0]

    wraps = {"auto": True, "season": ["08-15", "01-25"]}
    assert due(wraps, (2026, 10, 31)) and due(wraps, (2027, 1, 25)) and due(wraps, (2026, 8, 15))
    assert not due(wraps, (2027, 1, 26)) and not due(wraps, (2026, 6, 1))
    spring = {"auto": True, "season": ["03-20", "11-05"]}
    assert due(spring, (2026, 7, 4)) and not due(spring, (2026, 12, 1))
    assert due({"auto": True}, (2026, 6, 1))
    assert not due({}, (2026, 10, 31)) and not due({"auto": False, "season": ["01-01", "12-31"]}, (2026, 6, 1))


def test_fetch_due_hours_are_eastern(monkeypatch):
    cfg = registry.config_for("ncaaf_bowls")
    cfg.extra["fetch"] = {"auto": True, "season": ["08-15", "01-25"], "hours": [8, 22]}
    monkeypatch.setattr(registry, "config_for", lambda *a, **kw: cfg)
    utc = datetime.timezone.utc
    at = lambda h, day=2: registry.fetch_due("ncaaf_bowls", today=datetime.date(2026, 12, day),  # noqa: E731
                                             now=datetime.datetime(2026, 12, day, h, 0, tzinfo=utc))[0]
    # December: Eastern = UTC-5, so 8 AM-10:59 PM Eastern is 13:00-03:59 UTC
    assert at(13) and at(23) and at(3, 3) and not at(12) and not at(4, 3) and not at(7, 3)
    # days: Monday Dec 7, 2026; 02:00 UTC Tuesday Dec 8 is still Monday evening Eastern
    cfg.extra["fetch"] = {"auto": True, "season": ["09-01", "04-30"], "days": ["Mon"]}
    assert at(13, 7) and at(2, 8) and not at(13, 8) and not at(13, 6)


def test_models_without_fetch_py_are_never_due():
    assert registry.fetch_due("race_time") == (False, "no fetch.py")


# ── units ───────────────────────────────────────────────────────────────────

def test_time_round_trip():
    assert parse_time("1:32:00") == 5520
    assert format_time(5520) == "1:32:00"
    assert format_time(1200) == "20:00"


def test_distance_parsing():
    assert parse_distance("Half") == 21097.5
    assert parse_distance("10 mi") == pytest.approx(16093.44)
    assert parse_distance("3000m") == 3000
    assert parse_distance(400) == 400


# ── public-site pages (core/views.py) ──────────────────────────────────────────

def test_views_check_accepts_a_well_formed_page():
    from ballmonitor.core import views as V
    t = V.table("t", "Teams", [V.col("team", "Team"), V.col("p", "Chance", "pct", bar=True)],
                [{"team": "A", "p": 0.4}, {"team": "B", "p": None}], search=True, page_size=1, sort="p")
    b = V.bar("b", "Bars", [{"label": "A", "value": 0.4}])
    ln = V.line("l", "Line", [V.series("A", [(0, 1), (1, 2)], band=[(0, 0.5, 1.5)])], x_fmt="time")
    pk = V.picker("p", "Pick", "Team", [V.option("A", [t]), V.option("B", [b])])
    p = V.clean(V.page("Title", "Summary.", "Running", [t, b, ln, pk]))
    assert V.check(p) == []


def test_views_check_reports_problems():
    from ballmonitor.core import views as V
    bad = V.page("T", "S", "Curling", [
        V.table("t", "T", [V.col("a", "A", "percent")], [{"b": 1}], sort="zzz"),
        V.bar("t", "Dup id", [{"label": "x"}]),
        V.line("l", "L", [V.series("s", [])]),
        V.picker("p", "P", "X", []),
    ])
    errs = " | ".join(V.check(bad))
    for expect in ("sport must be", "fmt 'percent'", "missing ['a']", "sort key", "duplicate id",
                   "numeric value", "needs points", "no options"):
        assert expect in errs, expect
    assert any("JSON" in e for e in V.check(V.page("T", "S", "Running", [V.bar("b", "B", [{"label": "x", "value": float("nan")}])])))
    assert V.check(V.clean(V.page("T", "S", "Running", [V.bar("b", "B", [{"label": "x", "value": 1.0}])]))) == []


def test_page_source_text_overrides_page_text(tmp_path):
    from ballmonitor.core import views as V
    from ballmonitor.web import pages
    src = tmp_path / "index.html"
    src.write_text('<h1 class="ss-title" data-text="title">\n  <!-- claude-ui:begin title -->\n  New &amp; title\n'
                   '  <!-- claude-ui:end title -->\n</h1>\n'
                   '<p class="summary" data-text="summary">At <span data-fill="races">85</span>\n<b>races</b>.</p>\n'
                   '<p data-text="how"><!-- claude-ui:begin how --><!-- claude-ui:end how --></p>\n')
    text = pages.read_text(src)
    assert text == {"title": "New & title", "summary": "At {races} races."}  # empty how: keep site.py's
    assert pages.read_text(tmp_path / "missing.html") == {}
    p = V.page("Old", "Old summary", "Running", [V.bar("b", "B", [{"label": "x", "value": 1.0}])], how="Old how",
               fill={"races": 85})
    V.apply_text(p, text)
    assert (p["title"], p["summary"], p["how"]) == ("New & title", "At 85 races.", "Old how")
    assert V.check(p) == []
    p2 = V.apply_text(V.page("T", "S", "Running", p["views"]), {"summary": "At {nope}"})
    assert any("unknown placeholder" in e for e in V.check(p2))


def test_page_source_slots_spans_and_shell(tmp_path):
    from ballmonitor.web import pages
    master = ('<head><title>Ball Monitor</title><meta name="description" content="d"><link rel="canonical" href="x">'
              '<meta property="og:title" content="t"><meta property="og:description" content="d">'
              '<meta property="og:url" content="u"><!-- shell:head --><link rel="icon" href="/new.ico">'
              '<!-- /shell:head --></head><!-- shell:sidebar -->NEW SIDE<!-- /shell:sidebar -->'
              '<!-- shell:footer -->F<!-- /shell:footer -->')
    page = (master.replace("/new.ico", "/old.ico").replace("NEW SIDE", "old side")
            + '<p>In <span data-fill="year">2000</span></p><div class="slot" data-slot="views"><p>Loading</p></div>')
    out = pages.shell(page, site_url="https://x.com", path="/m/", title="M & co", description="About M",
                      slots={"views": "<table></table>"}, fill={"year": 2027}, master=master)
    assert "<title>M &amp; co · Ball Monitor</title>" in out and 'href="https://x.com/m/"' in out
    assert '<div class="slot" data-slot="views"><table></table></div>' in out and "Loading" not in out
    assert '<span data-fill="year">2027</span>' in out
    assert "NEW SIDE" in out and "/new.ico" in out and "old side" not in out   # index.html's shell wins
    with pytest.raises(ValueError, match="data-slot"):
        pages.shell(page, site_url="", path="/", title="T", description="D", slots={"nope": ""})


def test_views_bracket_quick_filters_and_list_cells():
    from ballmonitor.core import views as V
    from ballmonitor.web import pages
    t = V.table("t", "Games", [V.col("game", "Game", link="team", sep=" "), V.col("conf", "Conf")],
                [{"game": ["A", "at", "B"], "conf": "SEC"}], quick_filters=("conf", ["SEC", "ACC"]))
    assert t["quick_filters"] == {"key": "conf", "values": ["SEC", "ACC"]} and t["columns"][0]["sep"] == " "
    # an option's views as tabs: one distinct name per view
    two = [V.table("a", "A", [V.col("x", "X")], [{"x": "1"}]), V.table("b", "B", [V.col("x", "X")], [{"x": "2"}])]
    tabbed = V.picker("p", "P", "Pick", [V.option("One", two, tabs=["First", "Second"])])
    assert tabbed["options"][0]["tabs"] == ["First", "Second"]
    assert V.check(V.page("P", "A summary sentence.", "Running", [tabbed])) == []
    uneven = V.picker("p", "P", "Pick", [V.option("One", two, tabs=["Only"])])
    assert any("tabs must be" in e for e in V.check(V.page("P", "A summary sentence.", "Running", [uneven])))
    # the filter may use a row field that is not a column, when it is given a label
    hidden_key = V.table("g2", "Games", [V.col("game", "Game", sep=" ")], [{"game": ["A", "at", "B"], "conf": "SEC"}],
                         quick_filters=("conf", ["SEC"], "Conference"))
    assert hidden_key["quick_filters"]["label"] == "Conference"
    assert V.check(V.page("P", "A summary sentence.", "Running", [hidden_key])) == []
    bk = V.bracket("bk", "Bracket", [
        V.round_("Semifinals", [V.match(V.team("A", 1, 0.7), V.team("B", 4, 0.3), where="bowl", winner=0),
                                V.match(V.team("C", 2, 0.4), V.team("D", 3, 0.6), winner=1)]),
        V.round_("Final", [V.match(V.team("A", 1, 0.55), V.team("D", 3, 0.45), winner=0)])], link="team", champion="A")
    pk = V.picker("team", "Teams", "Team", [V.option(x, [V.bar(f"b{x}", "B", [{"label": "x", "value": 1.0}])]) for x in "ABC"])
    ln = V.line("l", "Rank", [V.series("A", [(2020, 3), (2021, 1)])], y_reverse=True)
    assert ln["y_reverse"] is True and "y_reverse" not in V.line("l2", "L", [V.series("A", [(0, 1)])])
    p = V.clean(V.page("T", "S", "Running", [t, bk, ln, pk]))
    assert V.check(p) == []
    # problems are reported
    bad = V.page("T", "S", "Running", [
        V.table("t", "T", [V.col("a", "A")], [{"a": ["x", 1]}], quick_filters=("zzz", ["x"])),
        V.bracket("bk", "B", [V.round_("R", [V.match(V.team("A", p=1.5))]), V.round_("S", [V.match(V.team("A"), winner=1)])],
                  link="nope"),
        V.bracket("bk2", "B", [])])
    errs = " | ".join(V.check(bad))
    for expect in ("list cell", "quick_filters key", "between 0 and 1", "winner must be", "not a top-level picker", "no rounds"):
        assert expect in errs, expect
    # the pre-written HTML: every team linked only when its option exists (D has none), the champion last
    html = pages.bracket_html(p["views"][1], "m", {"team": {"a", "b", "c"}}, "m")
    assert '<a href="/m/team/a/">A</a>' in html and ">D<" in html and "/m/team/d/" not in html
    assert html.count('class="bk-round"') == 2 and '<p class="bk-champ"><span>Champion</span>' in html
    assert 'data-src="ballmonitor/models/m/site.py#bk.rounds"' in html and '<li class="bk-team won">' in html
