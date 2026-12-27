#!/bin/sh
# Report available dependency updates. Changes nothing; needs network access.
set -eu
cd "$(dirname "$0")/.."

latest() {
  curl -fsS -m 20 "https://api.github.com/repos/$1/releases/latest" |
    sed -n 's/.*"tag_name": *"v\{0,1\}\([^"]*\)".*/\1/p'
}
report() { printf '%-28s %-12s %s\n' "$1" "$2" "$3"; }

echo "== npm packages"
npm outdated || [ $? -eq 1 ]
echo "== quality gate packages"
npm outdated --prefix scripts/quality || [ $? -eq 1 ]
echo "== npm advisories"
npm audit || [ $? -eq 1 ]

echo "== other pins (name, pinned, latest)"
report rclone "$(sed -n 's/^FROM rclone\/rclone:\([^ ]*\).*/\1/p' Dockerfile)" "$(latest rclone/rclone)"
report trivy "$(cat scripts/trivy-version)" "$(latest aquasecurity/trivy)"
sed -n 's/.*uses: *\([^@ ]*\)@\([^ ]*\).*/\1 \2/p' .github/workflows/*.yml | sort -u |
  while read -r action ref; do
    report "$action" "$(printf %.12s "$ref")" "$(latest "$action")"
  done

node=$(sed -n 's/^FROM node:\([0-9]*\).*/\1/p' Dockerfile | sort -u)
curl -fsS -m 20 https://raw.githubusercontent.com/nodejs/Release/main/schedule.json |
  node -e '
    const s = JSON.parse(require("fs").readFileSync(0));
    const today = new Date().toISOString().slice(0, 10);
    console.log(`== Node lines (image uses ${process.argv[1]})`);
    for (const [v, x] of Object.entries(s))
      if (x.lts && x.lts <= today && x.end > today) console.log(`${v} LTS, ends ${x.end}`);
  ' "$node"
