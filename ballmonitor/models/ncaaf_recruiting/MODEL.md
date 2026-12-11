# College Recruiting Strength (`ncaaf_recruiting`)

**Question:** How strong is a program's recruiting class (football, men's or women's
basketball) judged by the scholarship offers each recruit received and turned down,
and how well does that track later on-field performance?

## Inputs

| input | meaning | default |
|---|---|---|
| `sport` | `ncaaf`, `mbb` or `wbb` | `ncaaf` |
| `year` | class year (signing year) | `2024` |
| `team` | program name as it appears in the data (case-insensitive; close matches are suggested on error) | `Georgia` |
| `method` | `plackett_luce` (default) or `sequential_elo` (legacy ablation) | `plackett_luce` |

## Data

Rebuild / extend with `ballmonitor fetch ncaaf_recruiting` (`fetch.py`; raw JSON cached in
`data/raw/`, gitignored). `data/recruits/manifest.csv` lists every file with its source,
status (`complete` / `in_progress`), row and commit counts and offer coverage.

**Daily update (CI).** From Aug 15 to Jan 25, and only between 8 AM and 10 PM Eastern (`[fetch]`
`season` and `hours` in config.toml), the scheduled build (`update-and-build`, or by hand
`ballmonitor fetch ncaaf_recruiting --scheduled`) runs a light update of the class being signed
(football 2027) instead of the full rebuild above:
1. On3's player list (~58 pages: new recruits, stars) and the class's consensus team ranks (~6
   pages; rewrites only the 2027 football rows of `consensus_team_rankings.csv`).
2. **Commitments from the programs' commit lists** (`program_lists`, On3
   `commits/organizations/{key}?year=&sportKey=`, one request per ranked program, ~190): on a list
   means committed there (Enrolled > Signed > Committed). The top 50 programs by consensus rank are
   read every run and the rest once 3 hours have passed since their last read
   (`program_lists_top`, `program_lists_rest_hours`), so a daily run reads all of them and the
   hourly runs of a signing period read the top 50 each hour. A recruit who drops off his
   program's list has his own team-targets read, to see whether he decommitted or went to a
   program not read that run. A program whose list fails keeps its recruits as they were (their
   team-targets are read). Commitments to schools outside the rankings stay as last read.
3. **Offers (team-targets)** for recruits new to the class, and each day a seventh of the rest,
   stalest first, so every offer list is re-read about weekly (`offers_refresh_days` = 7); none
   before `offers_pause_until` (2026-12-05: offers assumed unchanged during the early signing
   period).

Requests go one at a time with a pause, retries back off, and a run stops at `max_requests`
(800; a normal day ~665, a signing-period hour 114-255). Recruits not re-read keep the newer of
their committed-file row and the state in `data/raw/scheduled/` (also each program list's last
read), which CI keeps between runs with actions/cache. If the player list fails or comes back
shorter than `min_keep` of the file, nothing is written. The CI output goes into the deployed
site only (nothing is committed back); the other classes, basketball, barttorvik and the ESPN
games (completed seasons; the page doesn't use them) are refreshed only by the full fetch.
Options: `[fetch.scheduled]` in config.toml; `program_lists = false` goes back to the older
count-based re-reads (`select_targets`, `refresh_days`).

| sport | files | years | notes |
|---|---|---|---|
| ncaaf | `data/recruits/football{year}done.csv` | 2012–2027 | 2012–21 legacy Rivals/On3 profile scrapes (~3,500 recruits, 65–86% of commits list competing offers); 2022–27 On3 recruit-database API (On3-ranked recruits only, 83–96%). **2027 is in progress** (fetched 2026-10-26; uncommitted recruits have an empty school). |
| mbb | `data/recruits/recruits_mbb_{year}.csv` | 2014–2027 | On3 recruit-database API, On3-ranked recruits only (250–410 a class; **2021 only 138**). 2014–2023 added in v0.5.0 by `fetch.py`; 2024–2025 are the older `ingest_class.py` files (same source, same commits). 2027 in progress (158 commits). Commits to the G League / Overtime Elite / "Professional" are ignored (`NON_COLLEGE` in `src/data_loader.py`). |
| wbb | `data/recruits/recruits_wbb_{year}.csv` | 2024–2027 | 2025–27 On3 (top 74–102). **2024 is an ESPN scrape**: school names are now de-mascotted ("South Carolina Gamecocks" → "South Carolina"), but ESPN lists only the commit and a few finalists (4% of commits have a competing school) and On3 has no WBB rankings before 2025 (its API answers "Ranking does not exist"), so no offer source exists and the model still refuses the file (`min_offer_coverage`). WBB 2027 (37% coverage so far) is refused for the same reason until more offers are listed. |

Row format: `url, year, name, position, hometown, stars, committed_school, offer_1, offer_2, ...`
("offers" = every school On3 lists as a target other than the committed one).

Evaluation data (men's basketball, v0.5.0, read by `research_mbb.py`):
`data/recruits/mbb_recruit_ratings.csv` (one row per On3-ranked MBB recruit 2014–2027:
On3 key, name, position, height, hometown, industry rating and national rank, consensus
stars, committed school and its On3 status, number of other schools listed),
`data/outcomes/mbb_team_seasons.csv` (barttorvik end-of-season adjusted offensive /
defensive efficiency and adj. EM = adj_oe − adj_de for every D-I team, seasons 2014–2026,
season = spring year) and `data/outcomes/mbb_player_seasons.csv` (63,122 barttorvik
player-seasons 2014–2026: games, Min%, ORtg, usage, TS%, class, height, PORPAG,
persistent player id, hometown, barttorvik recruit rating, NBA draft pick, BPM / OBPM /
DBPM, minutes, rebounds, assists and points per game). The column mapping of
barttorvik's header-less CSV is in `fetch.py` (`BART_PLAYER_COLS`) and was checked on
Zion Williamson 2019 (22.6 pts, pick 1), Ja Morant 2019 (24.5 pts, 9.9 ast, pick 2) and
Cade Cunningham 2021 (20.2 pts). On3 school names are matched to barttorvik names by
`src/mbb_names.py` (99.2% of commits; the rest are G League / pro / non-D-I schools).

**Unranked commits (football, v0.10.0).** The 2022–2027 class files come from On3's ranked player
list, so a program's commits On3 does not rank were missing (2–5 for the median FBS program, 30 or
more for each service academy, nearly all of an FCS program's). `data/recruits/football{year}_extra.csv`
(same row format; `fetch.py` `build_extras`) holds them: every recruit Enrolled, Signed or Committed on
a program's own On3 commit list (`commits/organizations/{key}`, the lists of every school with a commit
in a class file and of every FCS program in `data/reference/fcs_on3_orgs.csv`) who is not in the class
file, with his offers: 820–1,200 a class, about half with a competing offer. The loader
(`src/data_loader.py`) adds them to the class; a recruit in both keeps the class file's row. FCS lists
stay partial (On3 lists what it tracks), so the page shows a school outside FBS only from
`site_min_commits_other` (10) commits. These files are rebuilt by the full fetch only (by hand); the
daily update does not touch them, so a 2027 unranked commit who flips stays where he was until then.

Ratings (football, v0.9.0): `data/recruits/football_recruit_ratings.csv` (columns `year, on3_key,
url, name, position, hometown, industry_rating, industry_rank, stars`: every football recruit On3
lists for classes 2012–2027, 2,100–3,100 a class, with the industry rating; `fetch.py`
`build_ncaaf_ratings`; the daily update rewrites the 2027 rows from the player list it already
reads). Classes before 2021 were compiled by On3 after the fact from the services' final ratings.
Matched to the class files by On3 address (2022+: 95–100% of FBS commits) or by name within the
class (2012–2021: about three in four; On3 leaves out most junior-college transfers).

Evaluation data (football): `data/outcomes/fbs_games.csv` (12,976 completed games
involving FBS teams, 2012–2026, ESPN scoreboard API; 2026 through the conference championships, its
bowls and playoff games are added by the next full fetch), `data/outcomes/fbs_team_srs.csv`
(columns `season, team, srs`: each FBS program's SRS for seasons 2012–2026, written by
`research.py` from those games; the model reads it for the projection's prior strength) and
`data/benchmarks/consensus_team_rankings.csv` (On3 industry-consensus team class ranks,
football 2012–2027, MBB 2014–2027; blends On3, 247Sports, Rivals and ESPN; pre-2021
classes were compiled by On3 after the fact). Rivals top-100
team ranks for 2012–2022 are in `data/teams/`. Team names are normalised across sources
in `src/data_loader.py` (`SCHOOL_ALIASES`, e.g. USF → South Florida, FIU, UTSA).
`data/reference/on3_team_slugs.csv` (On3's slug for each program, saved by `fetch.merge_slugs`): the
public page links every industry rank to that team's class page,
`on3.com/college/<slug>/football/<year>/industry-comparison-commits/`.

## Method

Instead of relying on subjective human recruiting analysts who may have regional biases or award stars retroactively based on Alabama/Georgia offers, `ncaaf_recruiting` models college football coaches as the primary talent scouts.

1. **Multi-Competitor Plackett-Luce Choice Model:**
   Every recruit commitment is treated as a multi-competitor game where the committing school "wins" ($c_i$) over all other programs that offered scholarships ($S_i \setminus \{c_i\}$).
   The latent prestige parameter vector $\gamma \in \mathbb{R}^T$ across all programs is solved via convex Maximum A Posteriori (MAP) estimation:
   $$\mathcal{L}(\gamma) = -\sum_{i=1}^N \left( \gamma_{c_i} - \ln \sum_{s \in S_i} e^{\gamma_s} \right) + \frac{\lambda}{2} \|\gamma\|^2$$
   Parameters are mapped to the standard Elo scale: $\text{Elo}_t = 1500 + \frac{400}{\ln 10} \gamma_t$.

2. **Recruit Quality Valuation:**
   A recruit's caliber $q_i$ is determined by the collective prestige of the programs they defeated:
   $$q_i = \left( \sum_{s \in \text{top}_N(S_i \setminus \{c_i\})} e^{\gamma_s} \right)^p$$
   Football (since v0.13.0): only his $N$ = `top_offers` (10) strongest other offers count and
   $p$ = `quality_power` is 1, so the score is a plain sum; a very long offer list adds nothing
   (RESEARCH_DRAFT.md). Through v0.12.0 football used every offer and $p = 0.5$. Basketball: every
   offer, $p$ = `bball_quality_power` (0.6). A recruit with no competing offers scores 0
   (football) or 1 (basketball).

3. **Class Score & Rank Decay:**
   Recruits are sorted by score and summed through config formula **`recruit_points`**
   (`rating * (decay ** (rank - 1))`), with decay $\delta$ = `rank_decay` (football, 0.95)
   or `rotation_decay` (basketball, 0.75):
   $$\text{Class Score} = \sum_{r=1}^M q_{(r)} \cdot \delta^{r-1}$$
   Basketball classes are then multiplied by
   $(\overline{q}_{\text{top 2}} / \text{median}(q))^{\text{cornerstone\_weight}}$.
   The L2 prior is `l2_reg` (football) or `bball_l2_reg` (basketball).

4. **Geographic Footprint** (standalone `run_model.py --geo` only; not in `ballmonitor run`):
   Calculates average recruit distance from campus and national recruit share (% commits $>500$ miles away) using geolocated recruit hometowns and campus coordinates.

5. **Positional Allocation & Run/Pass Sub-Phases:**
   Decomposes recruiting classes into Offense vs. Defense and Run vs. Pass. Each recruit's
   score goes to his side(s) of the ball ($q_r \cdot s_{\text{side}}(pos_r)$; an ATH is half
   offense, half defense); each side's contributions are sorted best first and summed through
   **`recruit_points`** with decay $\delta_u$ = `unit_rank_decay` (0.95, the same as
   `rank_decay`), like the class score:
   $$\text{Offense} = \sum_{k=1}^{M_{\text{off}}} c_{(k)} \, \delta_u^{k-1}, \quad \text{Run Offense} = \sum_k c_{(k)} \, \delta_u^{k-1} \, w_{\text{run}}(pos_{(k)}), \quad \text{Pass Offense} = \sum_k c_{(k)} \, \delta_u^{k-1} \, w_{\text{pass}}(pos_{(k)})$$
   and the same for Defense, Run Defense and Pass Defense. Positions are weighted by
   functional contribution (e.g., RB: 80% run / 20% pass, WR: 10% run / 90% pass, DT: 75% run
   / 25% pass, EDGE: 30% run / 70% pass). Because each side restarts the discount at its own
   best recruit, offense + defense is somewhat above the class score. Before v0.8.0 the units
   were undiscounted sums, so a big class of middling defenders could out-rank a small class
   of top ones on Defense while trailing overall (variant `undiscounted_units`). The weight
   table lives in `src/position_model.py` (judgement, not in config). Evidence
   (RESEARCH_VARIANTS.md, unit scores): against opponent-adjusted points scored / allowed over
   seasons Y..Y+3 the discount is slightly better (+0.008 ρ, every test year), but the overall
   class score ranks both units better still, and a class tilted to offense or defense does
   not predict which side the team is better on (ρ ≈ 0). Read the unit ranks as "where this
   class's talent went", not as forecasts of offense vs defense; run/pass are untested (no
   rushing/passing data).

6. **Projected team strength (football):** config formula **`projected_srs`**
   (`proj_intercept + proj_slope * log(rank) + proj_prior_weight * prior_srs`) turns the
   national class rank and the program's own recent strength into the expected mean SRS
   (points per game vs an average FBS team) over the class's four seasons, with a
   `projection_level` range of ± z · `projection_sd`.
   - `prior_srs` is the program's mean SRS over the last `proj_prior_seasons` seasons before
     the class (default 1: season Y−1, which is over when class Y signs), read from
     `data/outcomes/fbs_team_srs.csv`. A class newer than the game data (2027) uses the
     latest season there is and says so in the steps; a program with no rated FBS season in
     the window gets `proj_prior_default`; a class with no earlier season in the data at all
     (2012) gets no projection.
   - `rank` is this class's national rank, or with `proj_roster_classes` > 1 the geometric
     mean of the program's class ranks over this class and the ones before it (the classes
     on the roster; a class with no commits counts as one place below last).
   - The line was fitted on 2013–2018 classes in `research.py`.
   `prestige_years` > 1 also fits prestige on the previous classes' offer battles (known at
   signing); only this class is scored.

7. **Blended ranking (football, v0.9.0):** a second ranking beside the offers-only one, which stays
   the model's own (the class score, the projection and the unit scores all use offers only).
   Each recruit gets the recruiting services' **industry rating** (On3's 0–100 average of
   247Sports, Rivals, ESPN and On3; `data/recruits/football_recruit_ratings.csv`, matched in
   `src/ratings.py`; a recruit On3 does not list gets the median rating of the class's rated
   recruits with his star count).
   - Formula **`rating_score`** (`exp(fit_intercept + fit_slope * rating)`) puts the rating on the
     offer score's scale: the offer score typical of that rating in his class (the class's
     least-squares line of ln(offer score) on rating, over recruits with competing offers and a
     rating of their own).
   - Formula **`blended_recruit_score`**
     (`offer_score ** (1 - blend_rating_weight) * rating_score ** blend_rating_weight`), with
     `blend_rating_weight` = 0.5: the geometric mean of the two.
   - A recruit with **no competing offer** gets `no_offer_rating_credit` × rating_score, and that
     is 0: giving such recruits the credit their stars or rating suggest made every ranking tested
     less accurate (RESEARCH_STARS.md).
   - The class sum is the same `recruit_points`; the output shows the program's blended rank next
     to its offers-only rank (`extras["blended"]`; `rank_class(..., blended=True)` for the page).
   Evidence (RESEARCH_STARS.md): rank correlation with the next four seasons 0.711 vs 0.699
   offers-only over test classes 2017–2022 (better in 4 of 6; +0.012 ± 0.004), On3's consensus
   team ranking 0.713; as a forecast next to prior-season SRS the three are within 0.07
   points/game of each other. The gain is about one adoption margin (0.01) and uses the services'
   ratings, which the offers-only ranking is meant to do without, so it stays a second ranking. `--set blend_rating_weight=0` switches it off.

8. **Class effect (football, v0.12.0):** how much better or worse the class is than programs of the
   same level usually sign, in points per game of projected strength (`model.class_effects`).
   - The program's **strength** is its SRS over the seasons before the class, weighted by
     `class_effect_season_weights` (8, 4, 2, 1: four seasons, each half the one after; a season with
     no rating is left out).
   - Across the FBS programs rated last season, a least-squares line of ln(class rank) on strength
     gives formula **`expected_class_rank`** (`exp(fit_intercept + fit_slope * strength)`).
   - Formula **`class_effect`** (`proj_slope * (log(rank) - log(expected_rank))`) values the gap with
     the projection's own slope: +3 means the class is worth 3 points per game more than a typical
     class for a program that strong.
   The projection pulls every program toward average, so a strong program's projected strength is
   below its last season whatever it signs; the class effect is the part that is about the class.
   Evidence (RESEARCH_CLASS_EFFECT.md, classes 2016–2022): four seasons explain class rank better
   than one (R² 0.50 vs 0.39) and the effect tracks later results beyond that strength (ρ 0.37,
   positive every year). Measured against the program's own last four classes it carries no
   signal (ρ 0.00), so that version is not used.

9. **Signing Day Forecasting & What-If Scenario Overrides:**
   (Standalone `forecast.py` only; not in `ballmonitor run`.) Prior to signing day, predicts the destination of uncommitted prospects and forecasts final class standings:
   - **Commitment Utility:** Blends latent program prestige $\gamma_s$ with distance decay:
     $$P(i \to s) = \frac{\exp\left( \gamma_s - \beta \ln(1 + d(i, s)/d_0) \right)}{\sum_{k \in O_i} \exp\left( \gamma_k - \beta \ln(1 + d(i, k)/d_0) \right)}$$
   - **Monte Carlo Simulation:** Simulates $N$ stochastic realizations of National Signing Day to produce median finish, confidence intervals, and Top-1/Top-5 probabilities.
   - **Interactive Overrides:** Supports user-defined commitment overrides (e.g. `--override "Recruit=Team"`) to quantify exact rank and score deltas.

---

## Backtest

What is predicted: the program's **mean SRS over seasons Y..Y+3** for class Y (simple
opponent-adjusted margin rating from ESPN scores, margins capped at ±28, computed in
`research.py`). Full study, every number generated: **RESEARCH.md**
(`python -m ballmonitor.models.ncaaf_recruiting.research`).

`data/backtest.csv` (columns `year, team, future_srs, consensus_rank, prior_srs`; the
model reads `year`, `team`, `future_srs`) holds the 515 FBS program-classes of the
**holdout classes 2019–2022**. No default and no projection coefficient was chosen with
them. `ballmonitor backtest ncaaf_recruiting` scores the projected SRS (`score()` is
overridden):

| projection | MAE, points/game | by class year 2019 / 20 / 21 / 22 | bias | 80% range covers |
|---|---:|---|---:|---:|
| **default (v0.7.0 form, refitted v0.13.0): class rank + prior-season SRS** | **4.39** | 4.65 / 3.88 / 4.49 / 4.52 | 0.0 | 83% |
| variant `class_rank_only` (the v0.4.0–v0.6.0 default) | 4.75 | 5.00 / 4.74 / 4.43 / 4.85 | −0.1 | 85% |
| variant `roster_four_classes` | 4.30 | 4.64 / 3.76 / 4.33 / 4.47 | 0.0 | 83% |
| consensus rank + prior-season SRS (benchmark, RESEARCH.md) | 4.41 | | | |
| prior-season SRS alone (no recruiting) | 5.21 | | | |
| no-information mean | 6.66 | | | |

Those coefficients were fitted on classes 2013–2018, whose targets run to the 2021 season,
so the holdout is not strictly walk-forward. The strict version (coefficients for class Y
fitted on classes ≤ Y−4 only; test classes 2018–2022 = **5 class years, 642
program-classes, 131 programs, about 2 non-overlapping four-season periods**): class rank
only 4.89 → with prior-season SRS **4.44** (−0.45, 95% interval −0.72 to −0.20 from a
bootstrap over programs; better in 4 of 5 class years, slightly worse for 2021) → with the
four-class roster rank 4.36 (a further −0.08, interval −0.18 to +0.02, 5 of 5 years; below
the 0.2 adoption margin set on the development classes, so it stays a variant). Prior SRS
alone scores 5.16 and the consensus rank + prior 4.46 (offer model minus consensus −0.02,
interval −0.11 to +0.07): once the program's strength is known, the offer model and the
consensus forecast equally well.

Ranking agreement (Spearman ρ within each class year, vs 4-season SRS; walk-forward
where params for class Y are chosen on classes ≤ Y−4; test classes 2017–2022 =
**6 independent class years**, overlapping targets):

| ranking | mean ρ (2017–22) | after removing prior-season SRS |
|---|---:|---:|
| offer model, walk-forward params (the offer cap chosen walk-forward too: 10 in all 6 years) | 0.696 ± 0.025 | 0.375 |
| offer model, defaults (v0.13.0) | 0.699 | 0.379 |
| offer model, defaults through v0.12.0 (square root of every offer) | 0.696 | 0.372 |
| On3 industry consensus | 0.713 ± 0.021 | 0.373 |
| Rivals top 100 | 0.672 | 0.340 |
| mean commit stars | 0.687 | 0.352 |
| prior-season SRS (not recruiting) | 0.616 | – |

Honest summary: offers alone rank programs about as well as star averages and better
than Rivals' top-100 list, but **below the industry consensus in all 6 test years** (by
~0.02 ρ, about one standard error). The parameter surface is flat: no grid point beats
the config defaults by the 0.01 ρ adoption margin on the development classes. Structural
changes are flat too (**RESEARCH_VARIANTS.md**, `research_variants.py`): from the v0.13.0
defaults, crediting the committed school, a different offer cap, a square root or decaying
offer weights, a star blend, quarterback or line weights, counting only the best N commits
and blending in the class average each moved the walk-forward ρ by −0.005 to +0.000. The
offer cap (v0.13.0) was adopted for what it does to the list of top recruits (RESEARCH_DRAFT.md),
not for the class ranking, which it leaves where it was. The old `evaluate.py` FEI study (in-sample, r = −0.661 on 2012–2017) is
superseded. Men's basketball is evaluated separately (below and RESEARCH_MBB.md).

## Men's basketball evaluation (v0.5.0)

Full study, every number generated: **RESEARCH_MBB.md**
(`python -m ballmonitor.models.ncaaf_recruiting.research_mbb`). Is there enough data?
For ranking programs, yes to tell the model from the consensus: 12 class years
(2014–2025, ~115 programs with an On3-ranked commit each), 9 walk-forward test years
for the freshman-season target and 7 for the two-season target; the model-vs-consensus
gap (0.105 ρ, 0 of 9 years won) is about five standard errors of the paired
year-by-year difference. It is not enough to
tune the basketball parameters: every tested setting is within ~0.01 ρ. For players,
3,322 recruits of classes 2014–2025 were linked to barttorvik at a 90.9% rate (5-star
92%, 4-star 96%, 3-star 87%; the misses are mostly players who never played D-I —
G League, overseas, injured / ineligible — or went unrecorded under another name).

**Team level.** Spearman ρ within a class year between the class ranking and the
program's barttorvik adjusted efficiency margin, walk-forward test years:

| ranking | freshman season Y+1 (2017–25) | mean of Y+1, Y+2 (2018–24) |
|---|---:|---:|
| offer model, walk-forward params | 0.425 ± 0.039 | 0.467 ± 0.033 |
| offer model, defaults | 0.432 | 0.471 |
| On3 consensus team rank | **0.530** | **0.573** |
| sum of commits' industry ratings | 0.425 | 0.461 |
| mean industry rating of commits | 0.435 | 0.460 |
| mean commit stars | 0.289 | 0.255 |
| prior-season adj. EM (not recruiting) | 0.729 | 0.736 |

The offer model ranks programs about as well as a plain sum of the commits' industry
ratings, but below the consensus team rank in every test year, and last season's
strength predicts next season far better than any recruiting measure. Beyond prior EM
and the consensus the model adds ρ ≈ +0.01; the mean industry rating of the commits
adds ≈ +0.08 (the consensus rewards volume). Defaults were chosen on classes 2014–2019:
the best grid point (`rotation_decay` 0.95, `bball_quality_power` 1.0, `bball_l2_reg`
0.01, `cornerstone_weight` 0) gained only +0.005 ρ (< 0.01 required), so the v0.4.0
basketball defaults are kept; the holdout classes 2020–2025 did not influence this.

**Player level.** Recruit signals (within-class percentiles) vs barttorvik outcomes,
Spearman ρ with bootstrap 95% intervals (career / draft: classes 2014–2021):

| outcome | stars | industry rating | offers listed | offer-model score |
|---|---:|---:|---:|---:|
| freshman Min% | +0.27 | **+0.38** [0.34, 0.41] | +0.14 | +0.17 [0.14, 0.21] |
| freshman pts/g | +0.33 | **+0.44** [0.40, 0.47] | +0.16 | +0.20 [0.17, 0.24] |
| freshman BPM | +0.34 | **+0.46** [0.43, 0.49] | +0.18 | +0.21 [0.18, 0.25] |
| best-season BPM | +0.29 | **+0.36** [0.32, 0.40] | +0.08 | +0.11 [0.07, 0.16] |
| NBA draft (earlier pick) | +0.39 | **+0.41** [0.37, 0.45] | +0.12 | +0.19 [0.15, 0.23] |

The industry rating is the best signal for every production outcome. The offer-based
recruit score adds **no** information beyond it: partial ρ given the industry rating is
−0.01 for freshman Min%, pts and BPM, −0.08 for best-season BPM and −0.02 for the
draft, with R² gains ≤ 0.006. (Stars add a little for the draft: partial ρ +0.11.) The offer score is mostly an offer count
(ρ 0.90 with the number of schools listed).

**Verdict.** MBB is now *evaluated* walk-forward but not validated as a good
predictor: use the class score as an offer-network description, not as a forecast of
team strength. There is no basketball projection outcome and no MBB rows in
`data/backtest.csv` (`backtest_case` / `score()` score the football SRS projection).

**Two-year windows and prior-season models** (`research_mbb_combo.py` →
RESEARCH_MBB_COMBO.md; all D-I teams, walk-forward). Adding the previous class (y−1)
to class y raises every metric's within-year ρ with next-season adj. EM (e.g. On3
consensus 0.633 → 0.669, offer model 0.603 → 0.645). The prior season alone is far
stronger (ρ 0.81, RMSE 6.81 adj. EM points); recruiting is an increment on top of it:
prior + two-year consensus rank cuts next-season RMSE by 0.27 (to 6.55) and the
two-season RMSE by 0.43, the best single addition; adding all five metrics gains
little more. In-sample, last year's class carries more weight than this year's, and
last year's top-50 recruits count *against* next season once the consensus rank is
known (one-and-done departures).

**Seeding with on-court results** (`research_mbb_seed.py` → RESEARCH_MBB_SEED.md;
options `bball_seed_beta`, `bball_commit_weight`, `bball_aggregate`, all off by default).
Program strengths can start from each program's barttorvik adj. EM over the two seasons
before the class's junior year, instead of all starting equal; the offer battles then
move them. Chosen on 2014-2019 classes, tested on 2020-2025:
- *Team level:* the seeded class score ranks next-season adj. EM much better (ρ 0.61 vs
  0.48) but mostly by echoing past program strength — beyond prior-season adj. EM and the
  consensus it adds ρ +0.05 (current +0.02). A "seed frozen" version that ignores offers
  does as well, so the offer battles add little on top of the seed.
- *Recruit level:* gains appear only for freshman BPM, which partly measures the team
  (the committed school's seed alone, with no player information, has ρ 0.37 with BPM but
  ≈0.05 with points/minutes). Chosen on player-driven outcomes, the best seeded settings
  match the current model (pts 0.196 vs 0.190, minutes 0.178 vs 0.174, draft 0.284 vs
  0.264 — noise) and add nothing beyond the industry rating (ρ 0.41-0.46).
- 195 of 1,544 test commits list no other school, so the original score gives them 0
  (e.g. Anthony Edwards, #1 in 2019); `bball_commit_weight` > 0 fixes that.
Not adopted as defaults: the evidence supports it for team class rankings but not for
judging individual recruits.

**Offer quality from rivals, and ratings + offers** (`research_mbb_offerq.py` →
RESEARCH_MBB_OFFERQ.md). Valuing a recruit by the prior-season adj. EM of the schools he
turned down (never the committed school's own) gives class rankings no better than the
current model (ρ with next-season adj. EM 0.466 vs 0.476; beyond prior + consensus
+0.022 vs +0.018). A top-heavy industry-rating class sum does better (0.485, +0.060);
mixing in offer quality changes it by noise (0.493, +0.058). None improves a
walk-forward prior-season + consensus model (ΔRMSE ≈ 0). Per recruit, offer quality adds
nothing beyond the industry rating for points/minutes (partial ρ ≈ −0.02) and ≈ +0.03
for BPM/draft. No defaults changed.

## Women's basketball evaluation

`research_wbb.py` → RESEARCH_WBB.md. Data: ESPN classes 2012-2025 (top 300 per class,
`data/recruits/wbb_espn_classes.csv`, built by `fetch.py build_wbb_espn`) with ESPN grade,
rank, commitment and the other schools still on each recruit's list; outcome: per-season
margin ratings from `ballmonitor/models/dad/data/team_ratings.csv` (2016-2026); 10 class
years (2016-2025). ESPN lists other schools for only 24-30% of commits (2016-2021) and
almost none after, so 70-96% of commits get an offer-model score of 0 and the model has
~35-80 battles per class; On3 women's offer data starts in 2025 (one completed season).
- An ESPN-grade class score beats the offer model in **all 10** class years: ρ with
  next-season rating 0.55 vs 0.39 (gap −0.16 [−0.23, −0.10]); beyond the prior season
  +0.18 vs +0.06 (gap −0.12 [−0.19, −0.05]). Even in the classes with school lists
  (2016-2021) the grade score leads (0.60 vs 0.49).
- Recruiting matters more in WBB than MBB: the grade class adds ρ +0.18 (next season) to
  +0.24 (two seasons) beyond the prior season's rating (MBB ≈ +0.06).
WBB therefore stays unvalidated for the offer model; use ESPN grades for class strength.

## Assumptions & known weaknesses

- Offers are treated as equal-intent; committable vs. courtesy offers are not separated.
- Offer lists are scraped and incomplete, especially for lower-ranked recruits.
- Static within a class year: decommitments and transfers are ignored.
- Basketball: files hold On3-ranked recruits only (2021: 138), so programs that sign
  unranked players look empty. MBB defaults are tested but the score is weaker than
  the On3 consensus (RESEARCH_MBB.md); WBB is untested. `status = calibrated` refers to
  football only.
- Basketball history comes from On3 as it is today: offer lists may have been filled in
  later and the commit is where the player enrolled (Enrolled > Signed > Committed),
  which was not always known on signing day. Transfer-portal era (2021+ classes) and
  the COVID 2020-21 season weaken the link between a class and team strength.
- The projection uses the class rank and the program's SRS in the season before; it
  ignores transfers (no transfer-portal data in the repo), coaching changes, returning
  starters and, by default, the other classes on the roster (variant
  `roster_four_classes`). Because it leans on last season, it is slow for programs that
  change quickly. Classes 2026 and 2027 are projected with a line fitted on 2013–2018
  classes, before the transfer-portal era. The 2027 class uses the 2025 season as prior
  strength until 2026 scores are fetched and `research.py` is re-run. The 2022+ files (On3-ranked recruits only) may shift ranks of
  programs that sign many unranked players (service academies).
- The sequential Elo method ignores `rank_decay`, `quality_power` and `recruit_points`
  and has its own hard-coded k-factor / benchmark tiers (`src/elo_engine.py`).

## Variants

- `class_rank_only` — the v0.4.0–v0.6.0 projection: class rank alone, no prior strength
  (holdout MAE 4.75 vs 4.39). Also the only way to get a projection for the 2012 class.
- `roster_four_classes` — the projection uses the program's average class rank over the
  four classes on the roster (holdout MAE 4.30; walk-forward gain 0.13 points/game, below
  the adoption margin, so not the default).

- `undiscounted_units` — the unit scores before v0.8.0: plain sums of the recruits' shares
  (`unit_rank_decay` = 1), 0.008 ρ worse vs points scored / allowed (RESEARCH_VARIANTS.md).

The first two change only the projected SRS, the third only the unit scores; none changes the class ranking.
The blended ranking (Method 7) is not a variant: it is shown beside the offers-only ranking in every football
run; tweak it with `--set blend_rating_weight=0.3` or `--set no_offer_rating_credit=0.5`. For the ranking, RESEARCH.md
and RESEARCH_VARIANTS.md show no tested setting is better out of sample; try
`--set rank_decay=0.9` or `--set 'formulas.recruit_points=rating'` (no decay).

## CLI Usage

From within `ballmonitor/models/ncaaf_recruiting/`:

```bash
# Compute class rankings for 2024 with Rivals comparison and geographic footprint
python run_model.py 2024 --top 15 --compare-rivals --geo

# Compute positional breakdown (Offense vs Defense & Run vs Pass)
python run_model.py 2024 --breakdown --top 15

# Rank specifically by Offensive recruiting or Run Defense recruiting
python run_model.py 2024 --unit offense --top 10
python run_model.py 2024 --unit run_def --top 10

# Predict commitment probabilities for an uncommitted recruit
python forecast.py 2026 --predict-recruit "Jontavius Wyman"

# Forecast final signing day standings with Monte Carlo simulations
python forecast.py 2026 --top 15

# Simulate a what-if scenario with recruit commitment overrides
python forecast.py 2026 --override "JONTAVIUS WYMAN=Ole Miss" --compare

# Legacy in-sample FEI study (superseded by research.py / RESEARCH.md)
python evaluate.py --start 2012 --end 2017
```

## References

- Plackett (1975), Luce (1959) choice models; Hunter (2004), MM algorithms for generalized Bradley-Terry models.
- Football Outsiders FEI ratings (2009–2020 files in `data/analysis/`; legacy study only).
- ESPN scoreboard API (game scores); On3 recruit database API (recruits, offers,
  industry-consensus team rankings).
- Rivals team rankings (`data/teams/football{year}.csv`, 2012–2022).

## Changelog

- 0.13.0 — Football recruit score simplified: the sum of program prestige over the recruit's **10 strongest
  other offers** (new param `top_offers` = 10; 0 = all) with **no square root** (`quality_power` 0.5 -> 1.0).
  Why: of each class's top 50 recruits by offer score, 38% were drafted with the cap against 33% without
  (classes 2012-2021, better in 8 of 10; RESEARCH_DRAFT.md), and the order of recruits never depended on the
  exponent. Class rankings barely move (a program's class rank changes by a median of 2 places; rank
  correlation with the next four seasons 0.730 against 0.728 over 2012-2022). The cap was chosen with every
  class in view, not walk-forward (RESEARCH.md says so). Projection line, backtest, studies and page data
  regenerated. Basketball unchanged.

- 0.12.0 — Class effect (football): the class against what programs of the same four-season strength
  usually sign, in points per game (new formulas `expected_class_rank`, `class_effect`; param
  `class_effect_season_weights` 8-4-2-1; `model.class_effects`; RESEARCH_CLASS_EFFECT.md). Page: the three
  class tables are tabs (Class rankings / Projected strength / Offense and defense; `views.option(tabs=)`),
  and the projected-strength table gains "Change from last season" and "Class effect".
- 0.11.0 — Page: a "Projected strength" table for every class from 2013 on: each FBS program's projected
  mean SRS over the class's four seasons (formula `projected_srs`: class rank + the program's SRS the season
  before; one prior season, which RESEARCH.md found as accurate as two), ranked nationally and within its
  conference (`model.projected_strength`; new params `site_projection_miss`, `site_live_season`). Data: the
  2026 season is in `fbs_games.csv` / `fbs_team_srs.csv` (901 games through the conference championships),
  so the 2027 class is projected from 2026 strength instead of 2025; `fetch.py` re-reads the 2026 postseason
  on every full fetch.
- 0.10.0 — Data: classes 2022–2027 now include the commits On3 does not rank, read from every program's
  own commit list (`football{year}_extra.csv`, `fetch.build_extras`; 820–1,200 a class). The median FBS
  class gains 2–5 commits and the service academies their whole classes (Navy had none listed). The 2022
  class ranks its next four seasons as before (ρ 0.697 vs 0.696). Page: a school outside FBS is listed
  once it has `site_min_commits_other` = 10 commits, and ranks are counted among the listed programs.
- 0.9.1 — Public page: the "4-5 star commits" column is replaced by two offers-only counts, "Top-250
  commits" and "Top-1,000 commits" (how many of a program's commits are among the class's best 250 /
  1,000 recruits by offer score; new params `site_top_tier_small`, `site_top_tier_large`). RESEARCH_DRAFT.md
  (`research_draft.py`, NFL drafts 2015–2026 from nflverse, `data/outcomes/nfl_draft_picks.csv`): the offers
  top 250 is drafted as often as the 4- and 5-star recruits together (24% vs 23%), but an offers top 50 is
  no 5-star tier (33% drafted vs 62% for the services' top 50), so there is no such column.
- 0.9.0 — Blended ranking (football): a second class ranking in which each recruit's offer score is
  mixed with the recruiting services' industry rating (new formulas `rating_score`,
  `blended_recruit_score`; params `blend_rating_weight` 0.5, `no_offer_rating_credit` 0,
  `blend_min_rated`; data `football_recruit_ratings.csv`, `src/ratings.py`). The offers-only ranking,
  projection and unit scores are unchanged. RESEARCH_STARS.md (`research_stars.py`): +0.008 ρ over
  offers-only out of sample; credit for recruits with no competing offer, by stars or rating, makes
  rankings worse, so they still add nothing.
- 0.8.1 — South Carolina is the default team (owner): `examples/default.toml`, `examples/ncaaf_2027.toml`
  and new param `site_default_team` (the page's Team by team dropdown starts there). Industry ranks on
  the page link to On3's class pages (`data/reference/on3_team_slugs.csv`).
- 0.8.0 — Unit scores (offense / defense / run / pass) are now rank-discounted like the class
  score: each side's recruits sorted best first through `recruit_points` with new param
  `unit_rank_decay` 0.95 (was undiscounted sums, now variant `undiscounted_units`). Study in
  `research_variants.py` → RESEARCH_VARIANTS.md "Unit scores": vs opponent-adjusted points
  scored / allowed over seasons Y..Y+3, +0.008 ρ in 6/6 test classes 2017–2022 (below the 0.01
  tuning margin; adopted for consistency with the class score). Class scores, rankings and the
  projection are unchanged.

- 0.7.0 (later addition, no default changes) — Daily CI update of the 2027 football class:
  `fetch.py scheduled_update` (see Data), options `[fetch.scheduled]`; `[fetch]` auto, Aug 15 –
  Jan 25. The full `ballmonitor fetch ncaaf_recruiting` is unchanged.

- 0.7.0 — The projected 4-season SRS now also uses the program's own strength before the
  class: formula `projected_srs` gains `+ proj_prior_weight * prior_srs` (new params
  `proj_prior_weight` 0.36, `proj_prior_seasons` 1, `proj_prior_default` −11.3,
  `proj_roster_classes` 1; refitted `proj_intercept` 25.62 → 15.35, `proj_slope` −6.56 →
  −3.91, `projection_sd` 6.53 → 5.80). Holdout 2019–2022 MAE 4.84 → 4.44; strict
  walk-forward 2018–2022 4.96 → 4.48 (RESEARCH.md). New data file
  `data/outcomes/fbs_team_srs.csv`; new variants `class_rank_only` (the old line) and
  `roster_four_classes`. The 2012 class has no projection by default (no 2011 scores).
  Class scores and rankings are unchanged: new study `research_variants.py` →
  RESEARCH_VARIANTS.md found no better way to score recruits or add up a class.

- 0.6.0 (later addition, no default changes) — Women's basketball evaluation:
  `fetch.py build_wbb_espn` (ESPN classes 2012-2025) and `research_wbb.py` → RESEARCH_WBB.md.

- 0.6.0 (later addition, no default changes) — `research_mbb_offerq.py` →
  RESEARCH_MBB_OFFERQ.md: rivals' on-court strength as offer quality; ratings + offers.

- 0.6.0 — New basketball options `bball_seed_beta` (start program strengths from recent
  on-court adj. EM), `bball_commit_weight` (count the committed school) and
  `bball_aggregate` (sum | max), all off by default; study `research_mbb_seed.py` →
  RESEARCH_MBB_SEED.md. Engine: `prior_gamma`, `commit_weight`, `aggregate`.

- 0.5.0 — (later addition, no default changes) `research_mbb_combo.py` → RESEARCH_MBB_COMBO.md: two-year recruiting windows and prior-season + recruiting models for MBB.
- 0.5.0 — Men's basketball evaluation: new study `research_mbb.py` → RESEARCH_MBB.md
  (team adj. EM, 12 class years, walk-forward; recruit → barttorvik player linkage).
  Basketball defaults unchanged (no grid point beat them by 0.01 ρ on 2014–2019); their
  `source`s cite the study instead of "DRAFT". Data: MBB classes 2014–2023 from On3;
  `mbb_recruit_ratings.csv`, barttorvik `mbb_team_seasons.csv` / `mbb_player_seasons.csv`;
  MBB consensus team ranks back to 2014; `src/mbb_names.py` (On3 ↔ barttorvik names).
  Fixes: `fetch.py` drops players repeated across On3 pages (MBB 2026 had 4 duplicated
  recruits, which double-counted commits) and picks the commit Enrolled > Signed >
  Committed; G League / Overtime Elite / "Professional" destinations are no longer
  ranked as programs; "Long Island University" merged with "Long Island".

- 0.4.0 — Status `draft` → `calibrated` (football): new walk-forward study
  `research.py` → RESEARCH.md and `data/backtest.csv` (holdout classes 2019–2022).
  New outcome "Projected 4-season SRS" (formula `projected_srs`, params
  `proj_intercept`, `proj_slope`, `projection_sd`, `projection_level`) and new param
  `prestige_years` (default 1 = old behaviour). Default `rank_decay`, `quality_power`,
  `l2_reg` unchanged (the study could not beat them out of sample); their `source`s now
  cite the study. Data: added football 2027 (in progress), MBB 2026 and 2027, WBB 2027
  via `fetch.py`; WBB 2024 school names de-mascotted (still refused: no offer lists);
  `manifest.csv`; ESPN FBS scores 2012–2025 and On3 consensus team rankings. Team-name
  aliases added (USF/South Florida, FIU, UTSA, San José State, UMass, App State), which
  merges previously split programs. Engine: `fit_recruits` for multi-year prestige fits,
  vectorised recruit scoring. In-progress classes are flagged in the steps.

- 0.3.0 — Status `calibrated` → `draft` (no backtest.csv; FEI study is in-sample).
  Basketball `quality_power` 0.60 and `l2_reg` 0.05 were hard-coded and are now params
  (`bball_quality_power`, `bball_l2_reg`); football params no longer leak into basketball
  runs. Config formula `recruit_points` now computes the class score (was evaluated and
  discarded). Unknown team / sport / method / year now raise a clear error instead of
  silently showing the #1 team; added `min_offer_coverage` so the offer-less WBB 2024
  file is refused. Fixed `DataLoader.load_rivals_rankings` / `load_fei_ratings` /
  `load_conferences`, which were unreachable (nested after a `return`), breaking
  `evaluate.py` and `run_model.py --compare-rivals`. `forecast.py` uses a local NumPy RNG.
- 0.2.0 — Initial ballmonitor integration.
