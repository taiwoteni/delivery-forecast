# Progress

One entry per week, newest first. On Monday, write three outcomes. On Friday, mark each one done or not done, with a line on why.

## Week of 2026-12-14

- [x] A forecast from a CSV of dates: P50, P85 and P95, a probability curve, and a self-contained HTML report. Done, with seeded, repeatable results and every input problem listed by line.
- [x] A backtest that replays the forecast at past dates, and a corpus of public repositories chosen by a fixed rule. Done. The snapshot is committed, so `make bench` reproduces the number without a token.
- [x] Scope growth that can be checked. Done on synthetic backlogs only: P85 was met 84% of the time with growth from history, and 28% without it. Real projects can't check it, and the README says so.

Notes: The backtest found the forecast over-confident. On the corpus, P85 was met 76% of the time (95% interval 70% to 84%), and fastify alone did worse, at 54 to 69%. Weekly throughput in real repositories is correlated from one week to the next (median 0.69 across the corpus), and independent draws don't capture that. Growth from history also undercounted arrivals at first, because it only saw items that were later finished. The input now takes open items: rows with `created_at` and no `completed_at`.
