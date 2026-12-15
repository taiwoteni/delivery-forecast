# delivery-forecast

[![CI](https://github.com/taiwoteni/delivery-forecast/actions/workflows/ci.yml/badge.svg)](https://github.com/taiwoteni/delivery-forecast/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

Monte Carlo delivery forecasts from past throughput: P50, P85 and P95 finish dates, a self-contained HTML report, and a backtest that measures how often the forecast was right.

## The problem

"When will it be done?" usually gets one date, worked out as remaining items ÷ average per week. That date is missed about half the time, and it says nothing about how uneven the team's weeks are.

This tool answers with a range and a confidence instead:
- **It simulates 10,000 futures from the team's real weeks.** The dates by which 50%, 85% and 95% of them had finished are the forecast.
- **It needs only dates.** A CSV of when items were finished is enough; creation dates let it model new work arriving too.
- **It checks itself.** The backtest replays the forecast at past dates and counts how often each date was met. On public repositories, the result is the number below, unflattering or not.

## Architecture

```mermaid
flowchart LR
    csv[/CSV or JSON<br/>completed_at, created_at/] --> input[io/input<br/>validate, list every problem]
    gh[(GitHub)] -->|merged PRs| github[io/github<br/>search, split, retry] --> input
    input --> history[core/history<br/>weeks counted back from as-of]
    history --> sim[core/simulate<br/>resample whole weeks,<br/>10,000 trials, seeded]
    sim --> forecast[core/forecast<br/>P50 · P85 · P95, curve, warnings]
    forecast --> out[report<br/>text · JSON · one HTML file]
    history --> backtest[core/backtest<br/>replay past dates, score]
    sim --> backtest
    backtest --> corpus[corpus<br/>rule-chosen repos → docs/backtest.md]
```

Each trial replays the future one week at a time. It draws a random past week from the window and takes that week's completed items off the remaining work. With scope growth, the same drawn week also adds the items created in it. The trial ends on the day the remaining work reaches zero.

`core` has no I/O and no clock. The CLI passes in the date, the seed and the file and network functions, so every command is tested without the disk or the network. More in [docs/architecture.md](docs/architecture.md).

## Quick start

Needs Node 26 and pnpm 12, or only Docker.

```sh
git clone https://github.com/taiwoteni/delivery-forecast.git
cd delivery-forecast
pnpm install
pnpm forecast --input examples/team.csv --as-of 2026-12-01 --html work/report.html
```

```
Forecast for 19 remaining items, as of Tue 1 Dec 2026
History: 59 items completed in the last 12 weeks (4.9 a week)

  50% chance done by     Mon 28 Dec 2026  (3.9 weeks)
  85% chance done by     Mon 4 Jan 2027   (4.9 weeks)
  95% chance done by     Sun 10 Jan 2027  (5.7 weeks)

10,000 trials, seed 1.
```

`examples/team.csv` is a made-up team's 40 weeks. It lists 19 items that are still open, which is where "19 remaining" comes from. New work keeps arriving at that team, and `--growth history` takes that into account:

```
History: 59 items completed in the last 12 weeks (4.9 a week); 2.4 new items a week, resampled from history

  50% chance done by     Sat 16 Jan 2027  (6.6 weeks)
  85% chance done by     Tue 2 Feb 2027   (9.0 weeks)
  95% chance done by     Thu 18 Feb 2027  (11 weeks)
```

The HTML report is one file with no external requests. It has the probability curve, the weekly throughput behind it, and a table view of each chart.

### Your own data

A CSV with a `completed_at` column is enough. Dates must be ISO 8601: `2026-03-14`, or a timestamp with a zone. Anything else is refused, with every problem listed by line.

```csv
completed_at,created_at
2026-03-02T15:04:00Z,2026-02-20
2026-03-03,2026-02-27
,2026-03-01
```

The last row has no `completed_at`, so it's an item still open. Open items set the default `--remaining`, and count as arriving work for `--growth history`. JSON works too: an array of objects with the same fields, in snake_case or camelCase.

| Command | What it does |
| --- | --- |
| `forecast --input FILE [--remaining N]` | The forecast. `--window N\|all` (default 12 weeks), `--growth RATE\|history`, `--as-of`, `--trials`, `--seed`, `--json`, `--html FILE` |
| `forecast github OWNER/REPO --out FILE` | A public repo's merged pull requests as input, bots left out. Needs `GITHUB_TOKEN` or `GH_TOKEN` |
| `forecast backtest --input FILE` | How often each percentile date was met in this history's own past |
| `forecast corpus fetch` / `report` | Rebuild the public-repo corpus, or recompute the number below from the committed snapshot |

Exit codes: 0 for success, 1 for a problem with the data, 2 for a usage mistake.

With only Docker, `make up` builds the image and forecasts the example into `work/`. Then `docker compose run --rm forecast --input work/items.csv` runs on your own file.

| make | |
| --- | --- |
| `make test` | Type check, then 56 tests with coverage |
| `make smoke` | Builds the image and runs every offline command in it |
| `make bench` | Recomputes the number below from the committed snapshot |
| `make backtest` | Backtests the example history |

## The number

**On 16 public repositories chosen by a fixed rule, the P85 date was met 76% of the time (95% interval 70% to 84%), not the 85% it promises.** The forecast is over-confident: when work runs late, it runs later than past weeks suggest.

| Percentile | Promised | Met, 12-week window | Met, best window |
| --- | ---: | ---: | ---: |
| P50 | 50% | 60% | 57% (all history) |
| P85 | 85% | **76%** | 77% (6 or 26 weeks) |
| P95 | 95% | 84% | 85% (26 weeks or all history) |

540 replayed forecasts per window. The full tables, by window, horizon and repository, are in [docs/backtest.md](docs/backtest.md).

**How it was measured.**
- **The repositories.** For TypeScript, Python, Go, Rust and Java, GitHub's most-starred repositories in order, keeping the first four with at least 300 merged pull requests from people (not bots) in the two years to 15 December 2026. The rule kept 20; four of them had too little history for any replayed forecast. Every candidate and the reason any was skipped are in [data/corpus/manifest.json](data/corpus/manifest.json).
- **The questions.** Every 4 weeks, starting 26 weeks in, the backtest stands at that date and asks when the next K pull requests will be merged. K is the previous 26 weeks' average throughput times 4, 8 or 13 weeks, so every repository gets questions of the same size. It then looks up when the K-th merge really happened.
- **The interval.** A bootstrap that resamples whole repositories, because forecasts from one repository share most of their data and are not independent.
- **The command.** `make bench`. It reads the committed snapshot (timestamps only, no titles or names) and needs no token. It takes 1.6 seconds on an Apple M3 Pro.

**What the numbers show.**
- **No window fixes it.** P85 is met 76 to 77% of the time whatever the window. The window changes which weeks are drawn; the problem is how they are drawn. Weekly throughput in real repositories is correlated: a slow week tends to follow a slow week, and projects speed up or slow down over months. Across the 16 repositories with a year or more of history, the correlation between one week and the next had a median of 0.69, and was positive in every one. Drawing weeks independently understates both, so the tails are too thin ([ADR 0003](docs/decisions/0003-a-12-week-window.md)).
- **The median is cautious, the tail is not.** P50 is met 60% of the time, and the real finish is a median of 3 days before the P50 date. Many of these repositories were speeding up, so typical work finished early, while the bad cases were worse than any past week.
- **It varies a lot by project.** P85 was met 88% of the time for kubernetes and dbeaver, 60% for freeCodeCamp and 51% for TheAlgorithms/Java.
- **Merged pull requests are not a team's tickets.** Open-source repositories merge in bursts around releases and contributors come and go, so a team with a steadier flow may do better. Run `forecast backtest` on your own history to find out.
- **On synthetic data with no correlation between weeks,** P85 is met 84% of the time, averaged over 20 synthetic histories. `test/core/backtest.test.ts` checks that the average over 8 of them stays between 79% and 90%. The method is unbiased when its assumption holds; the gap above is the assumption failing.

## Failure modes and limits

- **The future is assumed to look like the window.** If the team changes size or the project changes phase, the dates are off, and the spread doesn't widen to warn you. Re-forecast every week.
- **P85 is met about 76% of the time, not 85%.** Weeks are drawn independently, and real slow weeks come in runs. Treat P85 as closer to a 75% date, or use P95.
- **Every item counts as one.** If the remaining items are bigger than usual, every date is early.
- **Growth is checked on synthetic data only.** On synthetic backlogs that grow while they are worked on, P85 with `--growth history` was met in 84% of 80 histories, and in 28% with growth left out (`test/core/growth.test.ts`). Public pull requests can't check growth, because they don't say which backlog they belonged to or when it was finished. When arrivals are nearly as fast as completions, the date becomes very sensitive to the rates. In one synthetic setting P85 was met 74% of the time.

The full list, with how each shows up: [docs/failure-modes.md](docs/failure-modes.md).

## Decisions

| | Decision |
| --- | --- |
| [0002](docs/decisions/0002-monte-carlo-over-linear-projection.md) | Monte Carlo over past weeks, not a linear projection |
| [0003](docs/decisions/0003-a-12-week-window.md) | A 12-week window by default; the backtest couldn't tell the windows apart |
| [0004](docs/decisions/0004-weeks-counted-back-and-empty-weeks-kept.md) | Weeks counted back from the forecast date, and weeks with nothing done kept |
| [0005](docs/decisions/0005-calibration-on-a-rule-chosen-corpus.md) | Calibration on public repositories chosen by a rule; growth checked on synthetic data |

## Future work

Out of scope on purpose (the project's "won't build" list):

- A web app or a hosted service.
- Jira, Linear or other tracker integrations. Most can export a CSV with the two dates.
- User accounts.

Natural next steps:

- **Block resampling.** Draw runs of consecutive weeks, so slow weeks that cluster widen the spread. This is the first thing to try against the 76%, and the backtest can measure it.
- **Known capacity changes.** An input for planned holidays or a team change, instead of relying on the window.
- **Real-world growth validation.** A public dataset that links items to the backlog they belonged to.

## Licence

[MIT](LICENSE)
