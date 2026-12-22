# Baseball data for the examples

Seasons 1871–2026. 1871–2025 are from the [Lahman Baseball Database](https://sabr.org/lahman-database/)
(SABR and Sean Lahman, licensed CC BY-SA 3.0; the release of January 2026). 2026, which that release
doesn't have yet, is from [Retrosheet](https://www.retrosheet.org/): its lines for every regular-season
game, summed per player and team. For 2025 those sums equal Lahman's in every batting and pitching line.

> The information used here was obtained free of charge from and is copyrighted by Retrosheet.
> Interested parties may contact Retrosheet at "www.retrosheet.org".

`make-data.py` builds the three files:

```bash
curl -O https://www.retrosheet.org/downloads/2026/2026csvs.zip
curl -O https://www.retrosheet.org/downloads/biodata.zip     # birth years of the players new in 2026
L=../../../tabdn/examples/data/lahman
python3 make-data.py $L/Batting.csv $L/Pitching.csv $L/People.csv $L/Teams.csv 2026csvs.zip biodata.zip
```

Once Lahman has 2026, leave the two zips out.

- **batting.csv** — a row per player season with 400 or more at bats (16,568):
  `player, year, team, league, born, G, AB, R, H, 2B, 3B, HR, RBI, SB, CS, BB, SO, HBP, SF`.
- **pitching.csv** — a row per pitcher season with 100 or more innings (15,944):
  `player, year, team, league, born, W, L, G, GS, SV, IPouts, H, ER, HR, BB, SO`.
  Innings are `IPouts / 3`; ERA is `27 ER / IPouts`, strikeouts per nine innings `27 SO / IPouts`.
- **teams.csv** — each team season's batting totals, summed over all its
  players (3,643): `year, team, league, name, AB, R, H, 2B, 3B, HR, BB, SO, SB, CS, HBP, SF`.

A player traded during a season has a row for each team. `born` is the
birth year (blank when unknown), so `year - born` is roughly the age.

The Negro Leagues and the major-league-caliber Black independent teams (1891–1948) are in: Lahman added them
in October 2025, following SABR's recommendations. They are 508 team seasons, 473 pitcher seasons and one batter
season (their schedules were too short for 400 at bats), with `league` `NNL`, `NN2`, `NAL`, `ECL`, `IND` and so on;
`league = "AL" or league = "NL"` leaves them out.

Some stats weren't recorded in early seasons and read 0 there, not blank:
caught stealing (CS) before 1920, and in only one league most years until
1951; sacrifice flies (SF) before 1954. Filter by year when a formula uses
them (`year >= 1954` for on-base percentage with SF).
