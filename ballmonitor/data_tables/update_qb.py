"""The NFL QB table on ballmonitor.com (/tables/qb-games/), brought up to date: download this season's
games, build the table, check it, upload it to the table server, and check that it is really there.

    python -m ballmonitor.data_tables.update_qb              # do it now
    python -m ballmonitor.data_tables.update_qb --dry-run    # everything but the upload
    python -m ballmonitor.data_tables.update_qb --rollback   # put the table before this one back
    python -m ballmonitor.data_tables.update_qb --install    # every Wednesday at 9 AM, on this Mac
    python -m ballmonitor.data_tables.update_qb --uninstall  # stop doing that

Nothing is uploaded when the games haven't changed (all summer), when the new table looks wrong
(`problems`), or on a dry run. A table that doesn't answer as it should once it is up is replaced by
the one before it. The weekly job runs on a Mac that is on, or when it next wakes; it writes to
~/Library/Logs/ballmonitor-qb-table.log and shows a notification when it fails.

It uses two tools of the mathzetta projects (MATHZETTA_DIR, default ~/Desktop/portfolio/mathzetta):
`tabdn/tabc/tools/mkcom.mjs` turns a CSV into a table server file (needs node), and
`tools/deploy/upload-table.sh` puts it on data.tabdn.com (needs this Mac's SSH key).
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import os
import plistlib
import shutil
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

from ballmonitor.data_tables import build
from ballmonitor.web import tables

NAME = "qb_games.com"                      # its name on the server, so also its address
TITLE = "NFL quarterback games since 1999 (nflverse, CC BY 4.0)"
FIRST_SEASON = 1999
MAX_FEWER = 5                              # a stat correction can take a pass, and so a row, away; not many
COM = build.HERE / "com"                   # gitignored: NAME (what is live), previous/, new/
MATHZETTA = Path(os.environ.get("MATHZETTA_DIR", Path.home() / "Desktop/portfolio/mathzetta"))
LABEL = "com.ballmonitor.qb-table"
AGENT = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"
LOG = Path.home() / "Library/Logs/ballmonitor-qb-table.log"
WHEN = {"Weekday": 3, "Hour": 9, "Minute": 0}   # Wednesday: Monday night's game is in


class Stop(Exception):
    """A reason not to go on, in words for the log and the notification."""


def table() -> dict:
    return next(t for t in tables.load()["table"] if t["id"] == "qb-games")


def live_url() -> str:
    return tables.address(tables.load(), table())


def get(path: str, timeout: float = 20.0) -> dict:
    with urllib.request.urlopen(live_url() + path, timeout=timeout) as res:
        return json.loads(res.read())


def read_csv(path: Path) -> list[dict]:
    with open(path, encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def newest(rows: list[dict]) -> str:
    """The last week in the table, in words."""
    season = max(int(r["season"]) for r in rows)
    return f"{season} week {max(int(r['week']) for r in rows if int(r['season']) == season)}"


def problems(rows: list[dict], live_rows: int) -> list[str]:
    """Why these games shouldn't replace the live table's (none: they may)."""
    out = []
    if len(rows) < live_rows - MAX_FEWER:
        out.append(f"only {len(rows):,} rows; the live table has {live_rows:,}")
    seasons = {int(r["season"]) for r in rows}
    if missing := sorted(set(range(FIRST_SEASON, max(seasons, default=FIRST_SEASON) + 1)) - seasons):
        out.append(f"no games from {', '.join(map(str, missing))}")
    if rows and list(rows[0]) != build.NFL_QB_COLUMNS:
        out.append("the columns changed")
    return out


def node() -> str:
    """Node's address: a job started by macOS doesn't have it on its PATH."""
    if found := shutil.which("node"):
        return found
    version = lambda p: tuple(int(x) for x in p.parts[-3].lstrip("v").split(".") if x.isdigit())  # noqa: E731
    found = sorted((Path.home() / ".nvm/versions/node").glob("v*/bin/node"), key=version)
    for p in [*reversed(found), Path("/opt/homebrew/bin/node"), Path("/usr/local/bin/node")]:
        if p.is_file():
            return str(p)
    raise Stop("node isn't installed (it builds the table file)")


def run(*cmd: str | Path) -> None:
    done = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=600)
    if done.returncode:
        raise Stop(f"{Path(str(cmd[0])).name} {Path(str(cmd[1])).name} failed: {(done.stderr or done.stdout).strip()[-400:]}")


def make_com(source: Path, dest: Path, rows: int) -> None:
    """The table server file, checked against the CSV it was made from."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    tool = MATHZETTA / "tabdn/tabc/tools/mkcom.mjs"
    if not tool.is_file():
        raise Stop(f"{tool} isn't there (set MATHZETTA_DIR)")
    run(node(), tool, source, dest, "--blanks-zero", "--title", TITLE)
    with zipfile.ZipFile(dest) as z:
        info = json.loads(z.read("columns.json"))
    names = [c["name"] for c in info["columns"]]
    if info["nrows"] != rows or names != build.NFL_QB_COLUMNS:
        raise Stop(f"the table file has {info['nrows']:,} rows and {len(names)} columns; its CSV has {rows:,} and {len(build.NFL_QB_COLUMNS)}")


def upload(file: Path) -> None:
    script = MATHZETTA / "tools/deploy/upload-table.sh"
    if not script.is_file():
        raise Stop(f"{script} isn't there (set MATHZETTA_DIR)")
    run("/bin/sh", script, file)


def wrong_live(rows: list[dict], tries: int = 5, wait: float = 3.0) -> str:
    """What is wrong with the table on the server ("" when it has these games and every column the page names)."""
    why = ""
    for k in range(tries):
        if k:
            time.sleep(wait)
        try:
            info, last = get("columns.json"), get(f"q?q=&n={len(rows)}&o={len(rows) - 1}")["data"]
        except Exception as exc:  # noqa: BLE001 - tried again, then reported
            why = f"it doesn't answer: {exc}"
            continue
        want = [rows[-1][c] for c in ("game", "player")]
        have = [str(x) for x in last[-1][3:5]] if last else []   # an older server sends every row up to n
        if info["nrows"] != len(rows):
            why = f"it has {info['nrows']:,} rows, not {len(rows):,}"
        elif have != want:
            why = f"its last row is {have}, not {want}"
        else:
            bad = [msg for name, ok, msg in tables.check({**tables.load(), "table": [table()]}) if not ok]
            why = "; ".join(bad)
        if not why:
            return ""
    return why


def update(dry_run: bool = False, force: bool = False, log=print) -> str:
    """Bring the live table up to date; what happened, in a sentence."""
    source = build.nfl_qb(False, log)
    rows = read_csv(source)
    digest = hashlib.sha256(source.read_bytes()).hexdigest()
    state_file = COM / "qb_games.json"
    state = json.loads(state_file.read_text()) if state_file.is_file() else {}
    live_rows = get("columns.json")["nrows"]
    if state.get("csv") == digest and live_rows == len(rows) and not force:
        return f"Nothing new: the live table already has every game ({len(rows):,} rows, through {newest(rows)})."
    if bad := problems(rows, live_rows):
        if not force:
            raise Stop("the new table looks wrong, so the live one was left alone: " + "; ".join(bad))
        log("going on anyway (--force): " + "; ".join(bad))
    new, current, previous = COM / "new" / NAME, COM / NAME, COM / "previous" / NAME
    make_com(source, new, len(rows))
    if dry_run:
        return f"Dry run: {len(rows):,} rows through {newest(rows)} are ready in {new} (live: {live_rows:,}). Nothing was uploaded."
    upload(new)
    if why := wrong_live(rows):
        if not current.is_file():
            raise Stop(f"the uploaded table is wrong ({why}) and there is no earlier one here to put back")
        upload(current)
        raise Stop(f"the uploaded table was wrong ({why}), so the one before it was put back")
    previous.parent.mkdir(parents=True, exist_ok=True)
    if current.is_file():
        current.replace(previous)
    new.replace(current)
    state_file.write_text(json.dumps({"csv": digest, "rows": len(rows), "through": newest(rows),
                                      "uploaded": dt.datetime.now().isoformat(timespec="seconds")}, indent=1) + "\n")
    return f"Updated: {len(rows):,} rows through {newest(rows)} (before: {live_rows:,}). {live_url()}"


def rollback() -> str:
    """Upload the table before the live one again. The next update puts the newest games back."""
    current, previous = COM / NAME, COM / "previous" / NAME
    if not previous.is_file():
        raise Stop(f"there is no earlier table in {previous.parent}")
    upload(previous)
    previous.replace(current)
    (COM / "qb_games.json").unlink(missing_ok=True)
    return f"The table before is back ({get('columns.json')['nrows']:,} rows)."


# ---- the weekly job (launchd, macOS's own scheduler) ----------------------------------------

def agent() -> dict:
    return {
        "Label": LABEL,
        "ProgramArguments": [sys.executable, "-m", "ballmonitor.data_tables.update_qb", "--scheduled"],
        "WorkingDirectory": str(build.HERE.parent.parent),
        # SSL_CERT_FILE: macOS's own list of certificates (Python from python.org comes without one, and a job
        # doesn't get what the terminal's settings say)
        "EnvironmentVariables": {"MATHZETTA_DIR": str(MATHZETTA), "PYTHONUNBUFFERED": "1", "SSL_CERT_FILE": "/etc/ssl/cert.pem"},
        "StartCalendarInterval": WHEN,
        "StandardOutPath": str(LOG),
        "StandardErrorPath": str(LOG),
    }


def launchctl(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(["launchctl", *args], capture_output=True, text=True)


def install() -> str:
    domain = f"gui/{os.getuid()}"
    AGENT.parent.mkdir(parents=True, exist_ok=True)
    LOG.parent.mkdir(parents=True, exist_ok=True)
    launchctl("bootout", f"{domain}/{LABEL}")   # an older version of the job, if there is one
    AGENT.write_bytes(plistlib.dumps(agent()))
    done = launchctl("bootstrap", domain, str(AGENT))
    if done.returncode:
        raise Stop(f"macOS didn't take the job: {done.stderr.strip()}")
    return f"The QB table is updated every Wednesday at {WHEN['Hour']}:{WHEN['Minute']:02} on this Mac ({AGENT}; log: {LOG})."


def uninstall() -> str:
    launchctl("bootout", f"gui/{os.getuid()}/{LABEL}")
    AGENT.unlink(missing_ok=True)
    return "The weekly job is removed."


def notify(message: str) -> None:
    script = 'on run argv\ndisplay notification (item 1 of argv) with title "Ball Monitor: QB table not updated"\nend run'
    subprocess.run(["osascript", "-e", script, message], capture_output=True)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0], formatter_class=argparse.RawDescriptionHelpFormatter)
    what = ap.add_mutually_exclusive_group()
    what.add_argument("--dry-run", action="store_true", help="build and check the table, don't upload it")
    what.add_argument("--rollback", action="store_true", help="upload the table before the live one again")
    what.add_argument("--install", action="store_true", help="update every Wednesday at 9 AM on this Mac")
    what.add_argument("--uninstall", action="store_true", help="remove the weekly job")
    ap.add_argument("--force", action="store_true", help="upload even if nothing changed or the table looks wrong")
    ap.add_argument("--scheduled", action="store_true", help=argparse.SUPPRESS)   # the weekly job: say so when it fails
    args = ap.parse_args(argv)
    build.OUT.mkdir(parents=True, exist_ok=True)
    if args.scheduled:
        print(f"\n== {dt.datetime.now():%Y-%m-%d %H:%M}")
    try:
        print(rollback() if args.rollback else install() if args.install else uninstall() if args.uninstall
              else update(dry_run=args.dry_run, force=args.force))
    except Exception as exc:  # noqa: BLE001 - one line in the log, and a notification from the weekly job
        why = str(exc) if isinstance(exc, Stop) else f"{type(exc).__name__}: {exc}"
        print(f"QB table not updated: {why}", file=sys.stderr)
        if args.scheduled:
            notify(why[:200])
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
