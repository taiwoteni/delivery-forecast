#!/usr/bin/env bash
# Builds the image and runs the CLI in it the way a user would: a forecast with an HTML report, JSON,
# a backtest and the error paths. Nothing here needs the network once the image is built.
set -euo pipefail

image="delivery-forecast-smoke"
out="$(mktemp -d)"
chmod a+rwx "$out"
trap 'rm -rf "$out"' EXIT

docker build -q -t "$image" . >/dev/null
run() { docker run --rm -v "$out:/data" "$image" "$@"; }
# Output is captured before it is checked: `cmd | grep -q` can fail under pipefail when grep stops
# reading early.
expect() { grep -q -- "$1" <<<"$2" || { echo "expected \"$1\" in:"; echo "$2"; exit 1; }; }

# The bundled example has 24 open items, so --remaining is not needed.
expect '85% chance done by' "$(run --input /app/examples/team.csv --as-of 2026-12-01 --html report.html)"
grep -q '<svg' "$out/report.html"
! grep -Eq '(src|href)="(https?:)?//' "$out/report.html"

expect '"kind": "history"' "$(run --input /app/examples/team.csv --as-of 2026-12-01 --growth history --json)"
expect 'P85 met' "$(run backtest --input /app/examples/team.csv --windows 12 --horizons 2)"

# Usage mistakes exit 2, bad data exits 1.
set +e
run --input /app/examples/team.csv --remaining nope >/dev/null 2>&1; usage=$?
printf 'completed_at\nlast tuesday\n' > "$out/bad.csv"
run --input bad.csv --remaining 5 >/dev/null 2>&1; data=$?
set -e
[ "$usage" = 2 ] && [ "$data" = 1 ]

docker image rm "$image" >/dev/null
echo "smoke test passed: forecast, HTML report, growth, JSON, backtest and exit codes all behave"
