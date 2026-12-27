#!/bin/sh
# Type-check, build, API tests with the quality gate, and browser tests.
# Needs rclone and Chromium.
set -eu
cd "$(dirname "$0")/.."
npm run build
sh scripts/quality.sh
npm run test:ui
