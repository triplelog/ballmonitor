"""Rules every model must follow. New models are picked up automatically.

These enforce the project's promises: everything documented, every output in the
same shape, every example runnable.
"""

import datetime
import json

import pytest

from ballmonitor.core import registry
from ballmonitor.core.prediction import FORMATS
from ballmonitor.core.render import render

ALL = registry.model_names()
RUNNABLE = [n for n in ALL if registry.config_for(n).status != "stub"]
EXAMPLES = [(n, e) for n in RUNNABLE for e in registry.example_names(n)]


@pytest.mark.parametrize("name", ALL)
def test_model_is_documented(name):
    cfg = registry.config_for(name)
    directory = registry.model_dir(name)
    assert (directory / "MODEL.md").exists(), "every model needs MODEL.md"
    assert (directory / "model.py").exists()
    assert cfg.question, "meta.question is required"
    assert cfg.assumptions, "meta.assumptions must list at least one assumption"
    for spec in cfg.params.specs.values():
        assert spec.description, f"param '{spec.name}' needs a description"
    for f in cfg.params.formulas.values():
        assert f.description, f"formula '{f.name}' needs a description"


@pytest.mark.parametrize("name", ALL)
def test_fetch_policy_is_well_formed(name):
    policy = registry.config_for(name).extra.get("fetch")
    if policy is None:
        return
    assert (registry.model_dir(name) / "fetch.py").exists(), "[fetch] needs a fetch.py"
    # `scheduled`: options of the model's own light scheduled update (read by its fetch.py)
    known = {"auto", "season", "hours", "days", "scheduled"}
    assert set(policy) <= known, f"unknown [fetch] keys: {set(policy) - known}"
    assert isinstance(policy.get("scheduled", {}), dict)
    assert isinstance(policy.get("auto", False), bool)
    if "season" in policy:
        season = policy["season"]
        assert len(season) == 2, 'season = ["MM-DD", "MM-DD"]'
        for s in season:
            datetime.date(2000, *(int(x) for x in s.split("-")))  # valid month-day (2000: leap year)
    if "hours" in policy:   # [first, last] hour of the day, US Eastern, inclusive
        first, last = policy["hours"]
        assert 0 <= first <= last <= 23, "hours = [first, last], 0-23"
    if "days" in policy:    # days of the week, US Eastern
        assert policy["days"] and set(policy["days"]) <= {"Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"}
    registry.fetch_due(name)


@pytest.mark.parametrize("name", ALL)
def test_site_page_has_a_source_file(name):
    """A one-page model's words (title, summary, how) are in web/site/<name>/index.html (multi-page
    models: one file per address, checked by the static build)."""
    import importlib

    from ballmonitor.web import pages
    directory = registry.model_dir(name)
    if not (directory / "site.py").exists():
        return
    module = importlib.import_module(f"ballmonitor.models.{name}.site")
    if hasattr(module, "pages"):
        return
    source = pages.address_file(name)
    assert source.is_file(), f"add web/site/{name}/index.html (copy another page's file)"
    text = pages.read_text(source)
    assert text.get("title") and text.get("summary"), f"{source}: needs data-text title and summary"
    assert 'data-slot="views"' in source.read_text(encoding="utf-8"), f"{source}: needs a data-slot=\"views\""


@pytest.mark.parametrize("name", RUNNABLE)
def test_runnable_model_has_default_example(name):
    assert "default" in registry.example_names(name), "add examples/default.toml"


@pytest.mark.parametrize("name", RUNNABLE)
def test_variants_load(name):
    for variant in registry.variant_names(name):
        registry.load_model(name, variant)


def _local_data_missing(name):
    """A model computed from local, uncommitted data ([local] requires = [paths]) can't run where
    that data isn't (a fresh clone, CI)."""
    from ballmonitor.core.model import REPO_ROOT
    need = registry.config_for(name).extra.get("local", {}).get("requires", [])
    return [p for p in need if not (REPO_ROOT / p).exists()]


@pytest.mark.parametrize("name,example", EXAMPLES)
def test_example_produces_standard_prediction(name, example):
    missing = _local_data_missing(name)
    if missing:
        pytest.skip(f"needs local data: {missing}")
    pred = registry.load_model(name).predict(registry.load_example(name, example))
    assert pred.outcomes, "a prediction needs at least one outcome"
    assert pred.steps, "record calculation steps so the output shows its work"
    for o in pred.outcomes:
        assert o.fmt in FORMATS
        assert o.estimate is not None or o.probability is not None
        if o.probability is not None:
            assert 0.0 <= o.probability <= 1.0
        if o.interval is not None:
            assert pred.interval_level is not None, "set interval_level when reporting ranges"
            assert o.interval[0] <= o.interval[1]

    text = render(pred, "text")
    for heading in ("INPUTS", "RESULT", "HOW IT WAS COMPUTED", "PARAMETERS", "KEY ASSUMPTIONS"):
        assert heading in text
    too_wide = [line for line in text.splitlines() if len(line) > 78]
    assert not too_wide, f"text report must fit 78 columns: {too_wide[0]!r}"
    json.loads(render(pred, "json"))
    assert "### Result" in render(pred, "md")
