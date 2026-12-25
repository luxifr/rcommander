# Development

## Local development

Use Node 20.19 or newer and rclone 1.76.1. Install dependencies and start the
development server:

```sh
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. Without `RCLONE_CONFIG`, the dev script creates
two writable local demo remotes under `.data/demo`; they persist between runs
and need no cloud credentials. To use a real rclone config instead:

```sh
RCLONE_CONFIG="$HOME/.config/rclone/rclone.conf" npm run dev
```

The API runs on loopback port 8787 and restarts when server code changes. Do not
expose the Vite development server to an untrusted network.

## Build and run

```sh
npm run build
npm start
```

Open <http://127.0.0.1:8787>. Production uses rclone's normal config discovery,
not the development demo.

## Tests

```sh
sh scripts/check.sh
```

This runs the build, API tests, and browser tests. It requires rclone and
Playwright's Chromium browser; install Chromium with `npx playwright install
chromium`. The image check is run after building the Docker image:

```sh
sh scripts/check-image.sh
```

The image CI job also runs `sh scripts/scan-image.sh` after the build. Install
the Trivy version listed in [`scripts/trivy-version`](../scripts/trivy-version)
first. The scan writes an SBOM and JSON reports under `.data/image-scan/`; it
needs network access to download Trivy's vulnerability database. Findings are
report-only, with no license or vulnerability thresholds enforced.

To list available updates for npm packages, rclone, Trivy, GitHub Actions and
Node without changing anything:

```sh
sh scripts/check-updates.sh
```

Third-party license information is in [the notice
index](../THIRD-PARTY-NOTICES.md).

## Screenshots

After a visible UI change, regenerate the README images with:

```sh
node scripts/screenshots.mjs
```

It uses made-up files and needs Chromium, but not rclone or a running server.
Set `CHROMIUM_PATH` to use an existing browser.

## Run with Docker

From the project directory, build the image and start RCommander:

```sh
docker build -t rcommander:local .
docker run --rm --name rcommander \
  -p 127.0.0.1:8787:8787 \
  -v "$HOME/.config/rclone:/config" \
  -v rcommander-data:/data \
  rcommander:local
```