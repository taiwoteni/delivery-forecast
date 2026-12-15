# Changelog

All notable changes to this project are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.0] - 2026-12-15

### Added

- `forecast`: Monte Carlo forecast from a CSV or JSON of completion dates, resampling whole past weeks. Prints P50, P85 and P95 dates as text or JSON. `--html` writes a self-contained report with the probability curve, weekly throughput and table views.
- Scope growth: `--growth RATE` adds a fixed number of items a week; `--growth history` resamples created items alongside completed ones. Open items (rows with `created_at` and no `completed_at`) count as arrivals and set the default `--remaining`.
- `forecast github OWNER/REPO`: a public repository's merged pull requests as input, with bots left out by default, ranges split around GitHub's 1,000-result search cap, and retries on rate limits.
- `forecast backtest`: replays the forecast at past dates and reports how often each percentile was met, by window and horizon.
- `forecast corpus fetch|report`: selects public repositories by a fixed rule, commits their merge timestamps, and writes `docs/backtest.md` with a repository-level bootstrap interval.
- Synthetic calibration tests for the forecast and for scope growth.
- Project created from [template-node-ts](https://github.com/taiwoteni/template-node-ts).

[Unreleased]: https://github.com/taiwoteni/delivery-forecast/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/taiwoteni/delivery-forecast/releases/tag/v0.1.0
