# Failure modes and limits

A forecast fails quietly: it prints a date either way. Most of what follows are ways the date can be wrong while looking fine, and what would show it.

| Failure | Trigger | Effect | How it shows up | Mitigation |
| --- | --- | --- | --- | --- |
| The future isn't like the window | The team grows or shrinks, or a project changes phase | Dates too early or too late, with a spread that looks confident | The backtest on the team's own history; actuals drifting past P85 | A shorter window adapts faster but is noisier (ADR 0003). Re-forecast weekly |
| Slow weeks come in runs | Holidays, incidents, release freezes, projects speeding up or slowing down | Weeks are drawn independently, so the spread is too narrow. On the public corpus P85 was met 76% of the time, P95 84% | Backtest hit rates below nominal, for every window | Read P85 as roughly a 75% date, or plan on P95. Block resampling is in Future work |
| Items vary in size | One "item" is a typo fix, another a migration | The count is right on average but the spread is understated if the remaining items are unusually large | P50 is met noticeably less than half the time | Split large items before counting; forecast each kind of work separately |
| Growth is wrong | `--growth` set from a guess, or from a history whose arrivals don't continue | Too early (no growth) or never finishing (growth ≈ throughput) | "had not finished within 520 weeks" warning; P95 shown as "Not within the limit" | Synthetic tests check the method. Real-world growth is not validated (ADR 0005) |
| Growth with a small net rate | Arrivals almost as fast as completions | The finish date is very sensitive to the estimated rates. With 26 weeks of history, P85 was met about 74% of the time in one synthetic setting instead of 85% | Very wide P50 to P95 range | Treat the range as the answer. Reduce arrivals or fix the scope before planning on a date |
| Arrivals undercounted | The input has completed items only, not the open ones | `--growth history` sees only items that were created and then finished, so it underestimates arrivals | Growth note shows fewer new items a week than the team knows it gets | List open items as rows with `created_at` and no `completed_at` |
| History too short | Less history than the window | Few distinct weeks to draw from | Warning: "Only N weeks of history" | Use what exists, or use `--window all` |
| A lull at the end | Nothing completed in the last two or more weeks | The lull counts as normal weeks | Warning: "Nothing was completed in the last N weeks" | Check whether the lull is over before trusting the date |
| No throughput at all | Every week in the window is empty | The forecast is refused | Exit code 1 with the reason | Use a longer window |
| Bad input | US-style dates, impossible dates, created after completed | The whole input is refused, not partly read | Exit code 1, with up to 20 problems listed by line | Fix the rows. Only ISO 8601 dates are accepted, so nothing is guessed |
| GitHub search limits | More than 1,000 merges in one search range | Ranges are split in half until each fits. A range can't be split below one second, and anything over 1,000 merges in a single second would be cut off at 1,000 | Not reported; not seen in practice | None needed below that rate |
| GitHub rate limits | Large repositories (openclaw/openclaw has over 86,000 merged PRs in two years) | Fetching is slow: about 16 requests a minute | Progress lines on stderr | Retries with backoff on 403, 429 and 5xx; waits for the reset when under 10 points remain |
| Bots misclassified | A bot account that is neither a GitHub App nor named like one | Its PRs count as human work and inflate throughput | Odd per-repository results in the corpus report | `--include-bots` to compare. The rule doesn't hand-edit the corpus |

## Known limits

- Dates are in UTC. A finish on "Sat 16 Jan" may be Friday evening where the team is.
- A trial that hasn't finished after 520 weeks stops there. A percentile beyond that is shown as "Not within the limit".
- The HTML report draws every day of the curve, so a forecast over several years makes a large file. It stays one file either way.
- 10,000 trials take well under a second for a typical backlog. The corpus report replays 2,160 forecasts of 2,000 trials each in about 1.6 seconds on an Apple M3 Pro.

## Not handled

- **Dependencies between items.** The simulation treats the remaining work as a pile, not a graph. A critical path that blocks everything else is outside what throughput can see.
- **Deadlines and capacity changes the team already knows about.** A planned hiring or a known holiday should change the forecast, and there is no input for it.
- **Partial work.** An item is done or not done. Work in progress counts as remaining.
