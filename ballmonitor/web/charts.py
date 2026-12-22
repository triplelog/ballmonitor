"""The baseball charts page's list (charts.toml): each chart is one of pyslots' templates
(ballmonitor/charts, copied by scripts/sync-charts.sh) with a name, an intro and starting formulas.
`public()` is what site.js shows (written into data/site.json by the build); `validate()` checks
every template is there and every formula fills one of its slots.

Each chart also has a ready-made picture, static/chart-previews/<id>.webp (and <id>-share.jpg for
link previews), so a visitor sees it before Python has loaded. `node scripts/chart-previews.mjs`
draws them all and records what each was drawn from (`picture_keys`); a picture whose template,
data or formulas have changed since is left out of the site until it is drawn again."""

from __future__ import annotations

import hashlib
import json
import re
import tomllib
from pathlib import Path

CHARTS_FILE = Path(__file__).parent / "charts.toml"
TEMPLATES = Path(__file__).resolve().parent.parent / "charts" / "examples"
PREVIEWS = Path(__file__).parent / "static" / "chart-previews"
REQUIRED = ("id", "title", "intro", "template", "group")


def slots(template: str) -> list[str]:
    """A template's slot names (its `# mathzetta: name(...) = ...` lines)."""
    text = (TEMPLATES / template).read_text(encoding="utf-8")
    return re.findall(r"^# mathzetta: (\w+)\(", text, re.M)


def validate(cfg: dict) -> list[str]:
    errs, ids = [], set()
    listed = {c["file"] for c in json.loads((TEMPLATES / "index.json").read_text(encoding="utf-8"))}
    for i, c in enumerate(cfg.get("chart", [])):
        at = c.get("id", f"chart {i + 1}")
        errs += [f"{at}: needs {k}" for k in REQUIRED if not c.get(k)]
        if not re.fullmatch(r"[a-z0-9-]+", c.get("id", "")):
            errs.append(f"{at}: id must be lowercase letters, digits and dashes (it is the address)")
        if c.get("id") in ids:
            errs.append(f"{at}: id used twice")
        ids.add(c.get("id"))
        if c.get("template") not in listed:
            errs.append(f"{at}: template {c.get('template')!r} is not in charts/examples/index.json")
            continue
        unknown = set(c.get("formulas", {})) - set(slots(c["template"]))
        if unknown:
            errs.append(f"{at}: {', '.join(sorted(unknown))} not a slot of {c['template']}")
    return errs


def load(path: Path = CHARTS_FILE) -> dict:
    cfg = tomllib.loads(path.read_text(encoding="utf-8"))
    problems = validate(cfg)
    if problems:
        raise ValueError(f"{path.name}: " + "; ".join(problems))
    return cfg


def picture_keys(cfg: dict | None = None) -> dict[str, str]:
    """Chart id -> a hash of everything its picture shows: the template, the data and its formulas."""
    data = {f.name: f.read_bytes() for f in sorted((TEMPLATES / "data").glob("*.csv"))}
    out = {}
    for c in (cfg or load()).get("chart", []):
        code = (TEMPLATES / c["template"]).read_text(encoding="utf-8")
        h = hashlib.sha1(code.encode("utf-8"))
        for name, blob in data.items():
            if name in code:
                h.update(blob)
        h.update(json.dumps(c.get("formulas", {}), sort_keys=True).encode("utf-8"))
        out[c["id"]] = h.hexdigest()[:12]
    return out


def pictures(cfg: dict | None = None) -> set[str]:
    """Ids of the charts whose picture is there and up to date."""
    index = PREVIEWS / "index.json"
    drawn = json.loads(index.read_text(encoding="utf-8")) if index.is_file() else {}
    return {i for i, key in picture_keys(cfg).items()
            if drawn.get(i) == key and all((PREVIEWS / f"{i}{end}").is_file() for end in (".webp", "-share.jpg"))}


def public(cfg: dict | None = None) -> list[dict]:
    if not TEMPLATES.is_dir():
        return []
    cfg = cfg or load()
    drawn, keys = pictures(cfg), picture_keys(cfg)
    return [{k: c[k] for k in ("id", "group", "title", "intro", "template")} | {"formulas": c.get("formulas", {})}
            | ({"preview": f"/static/chart-previews/{c['id']}.webp?v={keys[c['id']]}"} if c["id"] in drawn else {})
            for c in cfg.get("chart", [])]


if __name__ == "__main__":   # for scripts/chart-previews.mjs
    keys = picture_keys()
    print(json.dumps([{**c, "key": keys[c["id"]]} for c in public()]))
