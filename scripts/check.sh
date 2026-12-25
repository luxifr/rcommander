#!/bin/sh
# Type-check, build, API tests and browser tests. Needs rclone and Chromium.
set -eu
cd "$(dirname "$0")/.."
npm run build
npm test
npm run test:ui
