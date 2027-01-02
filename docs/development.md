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

This runs the build, API tests, [quality gate](#quality-gate), and browser
tests. It requires Node 22.13 or newer, rclone and Playwright's Chromium
browser; install Chromium with `npx playwright install chromium`. The image check is run after building the Docker image:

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

## Release notes and publishing

Pushing a stable `vMAJOR.MINOR.PATCH` tag on `main` runs
`.github/workflows/publish-image.yml`. For main-branch releases, the workflow
gives Copilot CLI the commit messages and diff since the previous stable release
to draft notes for the people who run RCommander. The release title says whether
it is a fix, feature or major release, based on the version number. It builds
the Docker image from the tagged source, generates the CycloneDX SBOM with the
pinned Trivy version, and creates source and compressed image archives. These
assets and the notes are added to a GitHub Release draft before the image is
pushed to Docker Hub; the release is published only after the push succeeds. If
the push fails, the release remains a draft.

The workflow uses `GITHUB_TOKEN` with `contents: write` for releases and
`copilot-requests: write` for Copilot CLI, plus the existing `DOCKERHUB_IMAGE`
Actions variable and `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` secrets. The
Copilot CLI receives only the release tags, commit messages and diff; tool
use and repository custom instructions are disabled. No Copilot PAT or AI
provider secret is needed. In this personal repository, Copilot usage is billed
to the repository owner's Copilot seat. Tags not on `main` retain the existing
behavior of pushing only the versioned Docker image, without creating a GitHub
Release.

To retry a failed main-branch release, use **Run workflow** from `main` and
enter its tag. Manual runs accept only the latest stable tag reachable from
`main`, so older tags cannot move the Docker Hub aliases backwards.

After the release is published, a separate job runs
`scripts/update-dockerhub-page.mjs` to copy the tagged README to Docker Hub,
with relative links and images pointed at that tag on GitHub. It also adds a
**Release Notes** list above **More information**, linking to every published
GitHub Release. If only this job
fails, use **Re-run failed jobs**; the release is already public and is not
affected.

For a manual draft, ask Copilot to use the `release-notes` skill in
`.github/skills/release-notes/` for a release tag. The skill uses Copilot's
active model and returns notes in chat without editing files or publishing a
release.

Third-party license information is in [the notice
index](../THIRD-PARTY-NOTICES.md).

## Quality gate

```sh
sh scripts/quality.sh
```

This runs the API tests with coverage and fails if the code is worse than
[`scripts/quality/baseline.json`](../scripts/quality/baseline.json):

- **Cyclomatic complexity:** the number of paths through a function; limit 10.
- **Cognitive complexity:** how hard a function is to follow, with nesting
  weighing extra; limit 15.
- **Function length:** limit 80 lines.
- **Promises and React hooks:** the number of findings per file.
- **Coverage:** for the source files the API tests load, lines may drop by at
  most 0.5 points and branches by 1.5, because timing changes which branches
  run. Browser tests are not counted.
- **Circular imports:** never allowed.

For the first three, the baseline stores how far each file's functions exceed
the limit in total. Every run also lists the functions with the highest
cyclomatic and cognitive complexity.

After an improvement, or when a regression is justified, record the new values
and commit the baseline:

```sh
sh scripts/quality.sh --update
```

ESLint disable comments are ignored, so exceptions stay visible in the baseline
diff. The tools have their own `package.json` in `scripts/quality/` because
typescript-eslint does not support the app's TypeScript version yet. The script
installs them when needed.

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