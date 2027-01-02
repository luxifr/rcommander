#!/bin/sh
# Compare code quality with scripts/quality/baseline.json and run the API tests
# for coverage. Pass --update to set the current values as the baseline, or --record to add
# them and code statistics to .quality/history. --releases records the version
# tags that have no record yet and updates their table. Needs rclone.
set -eu
cd "$(dirname "$0")/.."
tools=scripts/quality
if [ ! "$tools/node_modules/.package-lock.json" -nt "$tools/package-lock.json" ]; then
  npm ci --prefix "$tools" --no-audit --no-fund
fi
exec node "$tools/quality.mjs" "$@"
