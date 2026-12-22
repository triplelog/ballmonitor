"""The weekly update of the NFL QB table (data_tables/update_qb.py), against a pretend table server."""

import csv
import plistlib
import sys

import pytest

from ballmonitor.data_tables import build, update_qb


def games(last_season=2026, per_season=10):
    blank = dict.fromkeys(build.NFL_QB_COLUMNS, "0")
    return [{**blank, "season": str(y), "week": str(k + 1), "type": "REG", "game": f"{y}_{k + 1:02}_A_B", "player": f"Passer {k}"}
            for y in range(update_qb.FIRST_SEASON, last_season + 1) for k in range(per_season)]


@pytest.fixture
def world(tmp_path, monkeypatch):
    """`world.new` is what the download gives, `world.live` what the server has; files hold their rows' number."""
    class World:
        new, live, sent, breaks = games(), games()[:-3], [], False

    w = World()

    def download(offline, log):
        path = tmp_path / "games.csv"
        with open(path, "w", newline="") as f:
            out = csv.DictWriter(f, build.NFL_QB_COLUMNS)
            out.writeheader()
            out.writerows(w.new)
        return path

    def make_com(source, dest, rows):
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text("new")

    def upload(file):
        w.sent.append(file.read_text())
        w.live = {"new": w.new[:-1] if w.breaks else w.new, "old": games()[:-3]}[file.read_text()]

    def get(path):
        if path == "columns.json":
            return {"nrows": len(w.live)}
        at = int(path.split("&o=")[1])
        return {"data": [list(r.values()) for r in w.live[at:at + 1]]}

    monkeypatch.setattr(update_qb, "COM", tmp_path / "com")
    (tmp_path / "com").mkdir()
    (tmp_path / "com" / update_qb.NAME).write_text("old")
    monkeypatch.setattr(build, "nfl_qb", download)
    for name, fake in (("make_com", make_com), ("upload", upload), ("get", get)):
        monkeypatch.setattr(update_qb, name, fake)
    monkeypatch.setattr(update_qb.tables, "check", lambda cfg: [("qb-games", True, "")])
    monkeypatch.setattr(update_qb.time, "sleep", lambda s: None)
    return w


def test_new_games_go_up_once(world, tmp_path):
    assert "Updated: 280 rows through 2026 week 10 (before: 277)" in update_qb.update(log=str)
    assert world.sent == ["new"] and len(world.live) == 280
    assert (tmp_path / "com/previous" / update_qb.NAME).read_text() == "old"
    assert "Nothing new" in update_qb.update(log=str) and world.sent == ["new"]
    world.new = [*world.new[:-1], {**world.new[-1], "epa": "1.5"}]      # a stat correction: same rows, another number
    assert "Updated" in update_qb.update(log=str) and world.sent == ["new", "new"]


def test_a_dry_run_uploads_nothing(world):
    assert "Nothing was uploaded" in update_qb.update(dry_run=True, log=str) and world.sent == []


@pytest.mark.parametrize("rows, why", [
    (games()[:200], "only 200 rows"),
    ([r for r in games(per_season=11) if r["season"] != "2010"], "no games from 2010"),
])
def test_a_table_that_looks_wrong_stays_here(world, rows, why):
    world.new = rows
    with pytest.raises(update_qb.Stop, match=why):
        update_qb.update(log=str)
    assert world.sent == []


def test_a_bad_upload_is_undone(world, tmp_path):
    world.breaks = True
    with pytest.raises(update_qb.Stop, match="the one before it was put back"):
        update_qb.update(log=str)
    assert world.sent == ["new", "old"] and len(world.live) == 277
    assert (tmp_path / "com" / update_qb.NAME).read_text() == "old"     # still the one to go back to
    world.breaks = False
    assert "Updated" in update_qb.update(log=str)                       # and the next run tries again


def test_rollback(world):
    update_qb.update(log=str)
    assert "277 rows" in update_qb.rollback() and world.sent == ["new", "old"]
    with pytest.raises(update_qb.Stop, match="no earlier table"):
        update_qb.rollback()


def test_the_weekly_job():
    job = plistlib.loads(plistlib.dumps(update_qb.agent()))
    assert job["StartCalendarInterval"] == {"Weekday": 3, "Hour": 9, "Minute": 0}
    assert job["ProgramArguments"][0] == sys.executable and job["ProgramArguments"][-1] == "--scheduled"
    assert job["EnvironmentVariables"]["SSL_CERT_FILE"] == "/etc/ssl/cert.pem"      # without it no download works in a job
    assert update_qb.live_url().endswith("/" + update_qb.NAME.removesuffix(".com") + "/")   # the page reads what is uploaded
