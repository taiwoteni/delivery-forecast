# 0004. Weeks counted back from the forecast date, and weeks with nothing done kept

- Status: accepted
- Date: 2026-12-15

## Context

Throughput is counted per week, and how the weeks are cut changes the numbers.
- **Calendar weeks** leave a partial week at the end. On a Wednesday, the current week has two days of work in it and looks like a slow week.
- **Weeks with nothing completed** are tempting to drop as "not real". A holiday, an incident or a release freeze is still a week the team could not deliver in.
- **The start of history** is ambiguous when the first item was finished halfway through a week.
- **Within the final simulated week,** a trial needs a day, not just a week, to turn into a date.

## Decision

- **Seven-day periods counted back from the forecast date.** The last period ends exactly at `asOf`, so every period is whole. The same rule lets the backtest stand at any past date and see only what was known then: items finished at or after `asOf` are ignored.
- **Empty weeks are kept.** Dropping them overstates throughput and makes every date too early.
- **History starts at the first completed item.** Periods before it are not counted. A window longer than the history uses what exists and says so in a warning.
- **A recent lull is reported.** If nothing was finished in the last two weeks or more, the forecast still uses those weeks, and says so.
- **Work in the final week is spread evenly.** Needing 2 of a drawn week's 7 items puts the finish on day 2 of that week: `ceil(7 × needed ÷ done)`, at least 1.
- **A history with no completions at all is refused.** There is nothing to project from, and the backtest counts such cases as refused, not as misses.

## Consequences

- A forecast made on a Wednesday and one made on a Monday use different weeks. That is intended: both are honest about what had happened by then.
- A team that stops work for two weeks every December will see those weeks drawn at any time of year. A 12-week window drops them once they are old enough. A seasonal model would do better, and is in Future work.
- Spreading the final week evenly puts finishes on weekends. The dates are estimates at the scale of days, not appointments.
