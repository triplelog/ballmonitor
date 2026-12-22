"""The data-table CSV builder (ballmonitor/data_tables): passer rating and columns that match tables.toml."""

import pytest

from ballmonitor.data_tables import build
from ballmonitor.web import tables


def test_passer_rating_hand_calculated():
    # 20 of 30, 250 yards, 2 TD, 1 INT: (1.8333 + 1.3333 + 1.3333 + 1.5417) / 6 * 100 = 100.7
    assert build.passer_rating(20, 30, 250, 2, 1) == 100.7
    assert build.passer_rating(10, 10, 200, 4, 0) == 158.3          # every part capped: a perfect game
    assert build.passer_rating(0, 10, 0, 0, 5) == 0.0               # every part floored
    assert build.passer_rating(0, 0, 0, 0, 0) == 0.0


@pytest.mark.parametrize("table_id, columns", [
    ("qb-games", build.NFL_QB_COLUMNS),
])
def test_tables_toml_names_only_columns_the_csv_has(table_id, columns):
    t = next(x for x in tables.load()["table"] if x["id"] == table_id)
    named = set(t["order"]) | set(t.get("columns", {})) | {t["sort"]["column"]}
    assert named <= set(columns), named - set(columns)
    assert t["path"] in ("qb_games/", "nba_games/", "wnba_games/")


def test_no_nba_or_wnba_table_on_the_site():
    # removed 2026-11-10: NBA.com's and ESPN's terms don't allow republishing their statistics as a
    # database; put them back only with permission or an openly licensed source (data_tables/README.md)
    paths = {t["path"] for t in tables.load()["table"]}
    assert not paths & {"nba_games/", "wnba_games/"}


def test_a_season_still_being_played_is_downloaded_again(tmp_path, monkeypatch):
    """The QB table stopped at Week 9 of 2026: a season was downloaded once and never again."""
    import datetime as dt
    import gzip
    import io
    import os

    asked = []

    def urlopen(req, timeout):
        asked.append(req.full_url)
        return io.BytesIO(gzip.compress(b"new"))

    monkeypatch.setattr(build.urllib.request, "urlopen", urlopen)
    dest, url, final = tmp_path / "2026.csv.gz", "https://example.com/2026.csv.gz", dt.date(2027, 3, 1)
    read = lambda: gzip.decompress(dest.read_bytes())  # noqa: E731

    def saved(day: dt.date):
        dest.write_bytes(gzip.compress(b"old"))
        stamp = dt.datetime(day.year, day.month, day.day, 12).timestamp()
        os.utime(dest, (stamp, stamp))

    saved(dt.date(2026, 11, 9))                                   # during the season
    assert build.fetch(url, dest, True, final) == dest and read() == b"old" and not asked   # --offline
    assert build.fetch(url, dest, False, final) == dest and read() == b"new" and len(asked) == 1
    saved(dt.date(2027, 3, 2))                                    # after it: kept
    assert build.fetch(url, dest, False, final) == dest and read() == b"old" and len(asked) == 1
