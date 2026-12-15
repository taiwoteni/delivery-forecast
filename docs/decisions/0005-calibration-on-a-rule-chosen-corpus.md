# 0005. Calibration measured on public repositories chosen by a rule, and growth checked on synthetic data

- Status: accepted
- Date: 2026-12-15

## Context

A forecast tool should be able to say how often its dates come true. That needs a backtest on real work, and two things can make the number meaningless:
- **Choosing the projects after seeing results.** Even unconsciously, this picks the ones that forecast well.
- **Treating overlapping forecasts as independent.** Forecasts made four weeks apart on one project share most of their data, so a hit rate from them is much less certain than its case count suggests.

Scope growth is a separate problem. To check a growth forecast you need to know which backlog an item belonged to and when that backlog was finished. Public pull requests don't record either.

## Decision

**The corpus is chosen by a fixed rule**, written down before any result was seen: for TypeScript, Python, Go, Rust and Java, take GitHub's most-starred repositories in that language (not forks, not archived) in order. Keep the first four with at least 300 pull requests merged by people, not bots, in the two years before the snapshot. `forecast corpus fetch` applies the rule and saves only merge and creation timestamps, with no titles and no usernames. The manifest lists every candidate and why any was passed over. The snapshot is committed, so `make bench` reproduces the number without a token.

**The work item is a merged pull request.** It is a crude unit (a one-line fix counts the same as a redesign), but it is public, timestamped and comparable across projects, and throughput-based forecasting already counts items regardless of size.

**The backtest asks questions of the same size everywhere.** At each replay date, K is the repository's average weekly throughput over the previous 26 weeks, times a horizon of 4, 8 or 13 weeks. The forecast predicts when the K-th next merge happens, and the real date is looked up.

**The headline comes with an interval that resamples whole repositories.** It is a 95% bootstrap over repositories, not over cases, because cases within a repository are not independent.

**Scope growth is checked only on synthetic backlogs.** Those are histories where each week's completions and arrivals are drawn from known distributions, so the real finish is known (`test/core/growth.test.ts`). The README says plainly that growth has not been checked on real projects, and why.

## Consequences

- The number is about this tool on these repositories, with merged pull requests as the unit. It says nothing directly about a team's tickets.
- Popular open-source repositories are not typical teams: contributors come and go, and maintainers merge in bursts around releases. A low hit rate there is a finding about that kind of work as much as about the method.
- The rule can pick repositories that are odd, such as one whose pull requests are mostly automated by accounts that aren't marked as bots. They stay in: removing them by hand would undo the point of the rule. The per-repository table shows them.
- If the synthetic test passes but real growth is not stationary (a launch that brings a flood of bug reports), the growth forecast will be wrong in a way this project cannot measure.
