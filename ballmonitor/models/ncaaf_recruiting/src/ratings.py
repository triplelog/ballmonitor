"""Recruiting-service ratings for football recruits (data/recruits/football_recruit_ratings.csv,
built by fetch.build_ncaaf_ratings): On3's industry rating, the average of 247Sports, Rivals,
ESPN and On3 on one 0-100 scale.

A recruit in a class file is matched to his rating by On3 address (the 2022+ files) or,
for the 2012-2021 Rivals scrapes, by name within the class year: a name shared by two
recruits is settled by hometown state, and left unrated if that does not settle it. A name
with no match is tried once more as "same last name, same state, first names starting with
the same three letters" (Josh / Joshua, Will / William), taken only if exactly one fits.
On3's lists leave out most junior-college transfers, so those stay unrated.
"""

from __future__ import annotations

import csv
import math
import re
import statistics
from functools import lru_cache
from pathlib import Path
from typing import Dict, List, Optional, Tuple

RATINGS_FILE = Path("recruits") / "football_recruit_ratings.csv"
_SUFFIXES = {"JR", "SR", "II", "III", "IV", "V"}


def name_key(name: str) -> str:
    """'D.J. Smith Jr.' and 'DJ SMITH' -> 'DJ SMITH'."""
    words = re.sub(r"[^A-Z ]", "", name.upper().replace("-", " ")).split()
    while words and words[-1] in _SUFFIXES:
        words.pop()
    return " ".join(words)


def _state(hometown: str) -> str:
    return hometown.rsplit(",", 1)[-1].strip().upper() if "," in hometown else ""


def _slug(url: str) -> str:
    return url.rstrip("/").rsplit("/", 1)[-1]


def _loose(key: str, state: str) -> Tuple[str, str, str]:
    words = key.split()
    return (words[-1] if words else "", words[0][:3] if words else "", state)


@lru_cache(maxsize=8)
def _load(data_dir: str):
    by_slug: Dict[Tuple[int, str], float] = {}
    by_name: Dict[Tuple[int, str], List[Tuple[float, str]]] = {}
    by_loose: Dict[Tuple[int, Tuple[str, str, str]], List[float]] = {}
    path = Path(data_dir) / RATINGS_FILE
    if not path.exists():
        return by_slug, by_name, by_loose
    with open(path, newline="", encoding="utf-8") as fh:
        for r in csv.DictReader(fh):
            if not r["industry_rating"]:
                continue
            year, rating = int(r["year"]), float(r["industry_rating"])
            by_slug[(year, _slug(r["url"]))] = rating
            key, state = name_key(r["name"]), _state(r["hometown"])
            by_name.setdefault((year, key), []).append((rating, state))
            if state:
                by_loose.setdefault((year, _loose(key, state)), []).append(rating)
    return by_slug, by_name, by_loose


def rating_for(data_dir: Path, year: int, url: str, name: str, hometown: str) -> Optional[float]:
    """The recruit's industry rating, or None when On3 does not list him (or the name is
    shared and the hometown does not settle which one he is)."""
    by_slug, by_name, by_loose = _load(str(Path(data_dir).resolve()))
    if "on3.com" in url:
        hit = by_slug.get((year, _slug(url)))
        if hit is not None:
            return hit
    found = by_name.get((year, name_key(name)), [])
    if len(found) == 1:
        return found[0][0]
    state = _state(hometown)
    if found:
        same_state = [r for r, st in found if st and st == state]
        return same_state[0] if len(same_state) == 1 else None
    loose = by_loose.get((year, _loose(name_key(name), state)), []) if state else []
    return loose[0] if len(loose) == 1 else None


def attach_ratings(data_dir: Path, year: int, recruits: list) -> int:
    """Set r.rating on every recruit: his industry rating, or when On3 does not list him the
    median rating of the class's rated recruits with his star count (rating_imputed = True;
    a star count nobody rated has gets the lowest of those medians). Returns how many have
    a rating of their own."""
    by_stars: Dict[int, List[float]] = {}
    for r in recruits:
        r.rating = rating_for(data_dir, year, r.url, r.name, r.hometown)
        r.rating_imputed = r.rating is None
        if r.rating is not None:
            by_stars.setdefault(max(r.stars, 1), []).append(r.rating)
    if not by_stars:
        return 0
    typical = {s: statistics.median(v) for s, v in by_stars.items()}
    lowest = min(typical.values())
    for r in recruits:
        if r.rating is None:
            r.rating = typical.get(max(r.stars, 1), lowest)
    return sum(len(v) for v in by_stars.values())


def fit_rating_line(recruits: list) -> Tuple[float, float, int]:
    """Least-squares line ln(offer score) = intercept + slope * rating over the class's
    recruits who have competing offers (score > 0) and a rating of their own: it puts a
    rating on the offer score's scale. Returns (intercept, slope, recruits used)."""
    pts = [(r.rating, math.log(r.score)) for r in recruits
           if r.score > 0 and r.rating is not None and not r.rating_imputed]
    n = len(pts)
    if n < 2:
        return 0.0, 0.0, n
    mx, my = sum(x for x, _ in pts) / n, sum(y for _, y in pts) / n
    sxx = sum((x - mx) ** 2 for x, _ in pts)
    slope = sum((x - mx) * (y - my) for x, y in pts) / sxx if sxx > 0 else 0.0
    return my - slope * mx, slope, n
