# Architecture

## Context

A command-line tool with no server and no database. It reads dates, simulates, and writes text, JSON or a single HTML file. The only network calls are to GitHub, and only for the `github` and `corpus fetch` commands.

```mermaid
flowchart LR
    user([Team lead or PM]) -->|CSV or JSON of dates| cli[forecast CLI]
    gh[(GitHub GraphQL<br/>and REST search)] -->|merged PRs: two timestamps each| cli
    cli -->|text or JSON| user
    cli -->|one self-contained HTML file| report[[report.html]]
    cli -->|docs/backtest.md| docs[[Corpus report]]
    corpus[(data/corpus<br/>committed snapshot)] --> cli
```

## Modules

| Module | What it does | Depends on |
| --- | --- | --- |
| `core/random` | xoshiro128** seeded with splitmix32: repeatable, fast | nothing |
| `core/history` | Buckets items into seven-day periods counted back from `asOf` | nothing |
| `core/simulate` | The Monte Carlo loop, percentiles and the cumulative curve | `random` |
| `core/forecast` | Window, growth and warnings around `simulate` | `history`, `simulate` |
| `core/backtest` | Replays forecasts at past dates and scores them | `forecast` |
| `io/input` | CSV and JSON parsing, with every problem listed by line | `history` (types) |
| `io/github` | Merged pull requests through GraphQL search, with range splitting and retries | `history` (types) |
| `report/*` | Terminal text, Markdown tables, the HTML report | `forecast`, `backtest` |
| `corpus/corpus` | Applies the selection rule, saves the snapshot, writes the corpus report | `github`, `backtest`, `report` |
| `cli/main` | Argument parsing, exit codes, and an `Io` object for everything outside the process | all of the above |

`core` has no I/O and no clock. The CLI passes in `asOf`, the seed, and an `Io` with `readText`, `writeText`, `now` and `fetch`, so every command runs in tests without touching the disk or the network.

## Main flow: a forecast

```mermaid
sequenceDiagram
    participant U as User
    participant C as CLI
    participant I as io/input
    participant H as core/history
    participant S as core/simulate
    participant R as report
    U->>C: forecast --input items.csv --remaining 40
    C->>I: parse and validate (every problem, by line)
    I-->>C: items sorted by completion; open items last
    C->>H: weeks ending at asOf, last 12
    H-->>C: completed (and created) count per week
    C->>S: 10,000 trials, seed 1
    Note over S: each trial draws whole past weeks<br/>until the remaining work reaches zero
    S-->>C: sorted finish days
    C->>R: P50, P85, P95, curve, warnings
    R-->>U: text, JSON or report.html
```

## Main flow: the backtest

For one history, at every replay date (every 4 weeks, starting 26 weeks in):
1. Cut the history at that date. Only items completed before it exist.
2. Set the question size: K = average weekly throughput over the previous 26 weeks × the horizon (4, 8 or 13 weeks).
3. Forecast K items with each window (6, 12, 26 weeks, all history), using 2,000 trials.
4. Find when the K-th next item really was completed, and score each percentile as met or missed.

Replay dates stop when fewer than twice the longest horizon's weeks of data remain after them, so that almost every case has an outcome. A case whose outcome is still unknown at the end of the data counts as a miss once its percentile date has passed, and isn't judged before then. A window with no completions is counted as refused, not as a miss.

## Data model

| Thing | Shape | Invariant |
| --- | --- | --- |
| `WorkItem` | `completedAt: Date \| null`, `createdAt?: Date` | Created no later than completed. At least one date. |
| `Week` | `start`, `end`, `completed`, `created` | Exactly seven days. The last one ends at `asOf`. |
| Finish days | `Float64Array`, sorted | `Infinity` means not finished within `maxWeeks` (520). |
| Corpus manifest | snapshot, rule, kept repos, skipped candidates with reasons | Every candidate the rule looked at is listed. |

## Where state lives

Nowhere, apart from files the user names. The corpus snapshot in `data/corpus/` is the only committed data. It holds one CSV of `completed_at,created_at` per repository, and a manifest. It has no titles, authors or other text from the repositories. `docs/backtest.md` is generated from it and can be regenerated at any time with `make bench`.
