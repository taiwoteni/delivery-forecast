# 0002. Monte Carlo over past weeks, not a linear projection

- Status: accepted
- Date: 2026-12-15

## Context

The question is "when will these N items be done?". The usual answer divides N by an average rate and gives one date. That date is close to a coin flip: about half the time the work finishes later. It also hides how uneven the team's weeks are. A team that does 10 items every week and one that alternates between 0 and 20 have the same average, but the second is much harder to plan around.

The answer should be a range with a stated confidence, from data a team already has: the dates on which items were finished.

## Options considered

1. **Linear projection.** remaining ÷ average weekly throughput. One date, no spread.
2. **Linear projection with a band.** The average plus or minus some multiple of the standard deviation. This assumes the weekly counts are roughly normal. They are small whole numbers, often zero, and skewed, so the band is wrong at exactly the tail a plan cares about.
3. **Monte Carlo over past weeks.** Simulate the future many times. Each simulated week is a real past week, drawn at random with replacement, and that week's count comes off the remaining work. The finish dates of all trials give the percentiles directly.
4. **A fitted model** (Poisson, negative binomial, a time-series model). More assumptions, more parameters to explain, and no clear gain at the sample sizes a team has: 12 to 26 weeks.

## Decision

Option 3. Each trial replays weeks until the remaining work reaches zero. The P50, P85 and P95 dates are the days by which that share of 10,000 trials had finished, read by nearest rank. A fixed seed makes a forecast repeatable.

With scope growth from history, a drawn week brings its own created count as well as its completed count. A week that was busy for new work and slow for finishing stays that way.

## Consequences

- The output is a distribution, so a forecast can be checked: a P85 date should be met about 85% of the time. The backtest measures exactly that (ADR 0005).
- The simulation can only produce weeks it has seen. A history with no week of 15 items never simulates one. That is right for a stable team and wrong for a team that is changing. Choosing which weeks to draw from is ADR 0003.
- Weeks are drawn independently, so a run of slow weeks in the past is not reproduced as a run. If slow weeks cluster (holidays, incidents), the spread is understated. The backtest is how that would show up.
- 10,000 trials of up to 520 weeks each runs in well under a second, so speed was never a reason to choose a simpler method.
