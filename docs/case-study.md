# Case study

**Problem.** "When will it be done?" usually gets one date: remaining work divided by average speed. It's missed about half the time, and the date never says so. I wanted a forecast that states its confidence, and a test of whether that confidence holds.

**Approach.** A Monte Carlo simulation replays the future 10,000 times, drawing whole past weeks at random, and reads the P50, P85 and P95 finish dates from the results. It needs only completion dates. A backtest stands at past dates, forecasts, and checks what really happened. A fixed rule picked 20 public repositories before any result was seen, and their merge timestamps are committed so anyone can rerun it.

**Hardest trade-off.** Scope growth. Public pull requests can't show whether a growth forecast was right, because they don't say which backlog an item belonged to. I kept the feature, proved it on synthetic backlogs where the truth is known, and the README says it is unvalidated on real projects ([ADR 0005](decisions/0005-calibration-on-a-rule-chosen-corpus.md)).

**Result.** P85 was met 76% of the time across 540 replayed forecasts (95% interval 70% to 84%), not 85%. Every window misses by the same amount. The cause is that real weeks are correlated, and independent draws can't reproduce that ([ADR 0003](decisions/0003-a-12-week-window.md)).

**What I'd change.** I'd test block resampling next, because the backtest already points to correlated weeks as the cause of the miss.
