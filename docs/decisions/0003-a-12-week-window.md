# 0003. A 12-week window by default; the backtest couldn't tell the windows apart

- Status: accepted
- Date: 2026-12-15

## Context

The simulation draws from a window of past weeks. A short window follows recent change: a team that just doubled is forecast as it is now. But it has few distinct weeks to draw from, and one odd week weighs a lot. A long window is steadier, but it keeps drawing weeks from a team that no longer exists. The choice should come from evidence, so the backtest compares 6 weeks, 12 weeks, 26 weeks and all history on the same questions.

## Options considered

1. **6 weeks.** Responsive; few distinct weeks.
2. **12 weeks.** About a quarter: long enough to include a holiday or an incident, short enough to drop last year's team.
3. **26 weeks.**
4. **All history.**
5. **Choose per history**, by backtesting each input and taking its best window. This needs a long history before it says anything, and it overfits on the few cases a single team has.

## Evidence

On the corpus (ADR 0005), 540 replayed forecasts per window:

| Window | P50 met | P85 met | P95 met |
| --- | ---: | ---: | ---: |
| 6 weeks | 63% | 77% | 82% |
| 12 weeks | 60% | 76% | 84% |
| 26 weeks | 58% | 77% | 85% |
| all history | 57% | 76% | 85% |

The P85 differences are one percentage point. The 95% interval on the 12-week figure, from resampling repositories, runs from 70% to 84%. The windows are indistinguishable at P85. Longer windows do a little better at P50 and P95.

## Decision

Keep 12 weeks as the default, with `--window` for anything else. The backtest gives no reason to move. 12 weeks keeps most of the small P95 gain of longer windows over 6, and still drops a team's old pace within a quarter. That matters for the case the corpus can't measure: a team whose size changes.

The finding that matters more is that **no window is calibrated.** All four miss P85 by about the same amount, so the problem is not which weeks are drawn but that they are drawn independently. Weekly throughput in real repositories is correlated. Across the 16 corpus repositories with a year or more of history, the correlation between one week's count and the next had a median of 0.69 (from 0.05 to 0.87), and was positive in every one. Part of that is trend (projects speeding up or slowing down over months) and part is runs of busy or quiet weeks. Independent draws average both away.

## Consequences

- The README reports 76% at P85, the default window's figure, rather than the best window's 77%. Picking the best of four after seeing the results would overstate it.
- Block resampling (drawing runs of consecutive weeks) is the first item in Future work, because it targets the cause the evidence points at. The same backtest will show whether it helps.
- Users with a known change in team size should shorten the window until the change has been in place for a few weeks.
