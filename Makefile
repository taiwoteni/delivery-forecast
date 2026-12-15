# The same commands as every repo built from repo-starter, plus the forecast's own.

-include .env
export

.PHONY: help up down dev test lint format smoke bench seed backtest corpus

help: ## List the commands
	@grep -E '^[a-z]+:.*## ' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*## "}; {printf "  make %-9s %s\n", $$1, $$2}'

up: ## Build the image and forecast the bundled example in it (report in work/)
	mkdir -p work
	docker compose run --rm --build forecast

down: ## Remove the containers and the built image
	docker compose down --rmi local

dev: ## Forecast the bundled example on this machine (Node 26), report in work/
	pnpm forecast --input examples/team.csv --as-of 2026-12-01 --html work/example-report.html

test: ## Type check, then all tests with coverage
	pnpm typecheck
	pnpm test:coverage

lint: ## ESLint and Prettier, plus the Definition of Done check
	pnpm lint
	./scripts/check-dod.sh

format: ## Apply Prettier and ESLint fixes
	pnpm format

smoke: ## Build the image and run every offline command in it against the example
	./scripts/smoke.sh

bench: ## The README's number: backtest the committed corpus and rewrite docs/backtest.md
	pnpm forecast corpus report

seed: ## Write the example input to work/ to start from
	mkdir -p work && cp examples/team.csv work/items.csv && echo "Wrote work/items.csv"

backtest: ## Backtest the example: how often each percentile date was met in its own past
	pnpm forecast backtest --input examples/team.csv --windows 6,12,all --horizons 2,4

corpus: ## Re-select and re-fetch the public-repo corpus (needs GITHUB_TOKEN; slow)
	pnpm forecast corpus fetch
