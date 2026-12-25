#!/bin/sh
set -eu
cd "$(dirname "$0")/.."

image="${1:-rcommander:local}"
output="${2:-.data/image-scan}"
expected_trivy_version=$(cat scripts/trivy-version)

if ! command -v trivy >/dev/null 2>&1; then
  echo "Trivy is required; install v${expected_trivy_version}." >&2
  exit 127
fi
actual_trivy_version=$(trivy --version | sed -n 's/^Version: //p')
if [ "$actual_trivy_version" != "$expected_trivy_version" ]; then
  echo "Expected Trivy v${expected_trivy_version}, found ${actual_trivy_version:-unknown}." >&2
  exit 2
fi
if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo "Docker image not found: $image" >&2
  exit 1
fi

mkdir -p "$output"
trivy image --scanners vuln,license --format cyclonedx \
  --output "$output/sbom.cdx.json" "$image"
trivy image --scanners license --license-full --format json \
  --output "$output/licenses.json" "$image"
trivy image --scanners vuln --format json \
  --output "$output/vulnerabilities.json" "$image"
