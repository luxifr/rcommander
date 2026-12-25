# RCommander

A two-pane web file manager for configured rclone remotes. The UI uses
[EVA-UI](https://www.ff.bio/ui/evangelion/docs/introduction) and Commander-style
keyboard controls.

## Local development

Use Node 20.19+ or 22.12+, npm and rclone 1.76.1 on Linux or macOS.

```sh
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**. Vite hot-reloads React and CSS; changes to the
API restart Node and its private rclone daemon. By default the dev script
creates two writable, local alias remotes from **copies** of project files under
`.data/demo`. They persist across runs. No cloud credentials are needed.

For real remotes, set `RCLONE_CONFIG` explicitly:

```sh
RCLONE_CONFIG="$HOME/.config/rclone/rclone.conf" npm run dev
```

The API listens on loopback port 8787. For a production build without Vite, run
`npm run build` then `npm start` and open http://127.0.0.1:8787.  Production
uses rclone's normal configuration discovery, not the demo.

## Docker

The following command publishes the app only on the host loopback interface,
for local use:

```sh
docker build -t rcommander:local .
docker run --rm --name rcommander \
  -p 127.0.0.1:8787:8787 \
  -v "$HOME/.config/rclone:/config" \
  -v rcommander-data:/data \
  rcommander:local
```

The image includes the upstream rclone 1.76.1 binary and runs as UID 1000.
Mount a directory containing `rclone.conf` and allow token refresh writes if
your backend needs them. If using local aliases, also mount the paths they
reference. Mount `/data` persistently for the journal and settings. Use one
server per data directory.

The image keeps third-party notices at `/usr/share/licenses/rclone` and
`/usr/share/licenses/rcommander`; package-provided notices for production npm
dependencies remain under `/app/node_modules`. See
[the notice index](./THIRD-PARTY-NOTICES.md).

### Authentication proxy deployments

RCommander intentionally has no login or per-user authorization. Put it behind
your authenticating proxy or gateway. The proxy must authenticate every request
to the origin, including the UI and all `/api` routes; protecting only the
landing page or adding client-side login is not sufficient. Do not publish a
host port for RCommander or leave another route that bypasses the proxy.

For a containerized proxy, put RCommander on a private Docker network shared
only with that proxy. For example, create the network and start RCommander
without `-p` or Compose `ports:`:

```sh
docker network create rcommander-private
docker run --rm --name rcommander \
  --network rcommander-private --network-alias rcommander \
  -v "$HOME/.config/rclone:/config" \
  -v rcommander-data:/data \
  rcommander:local
```

Attach the proxy to `rcommander-private` and forward authenticated requests to
`http://rcommander:8787`. Keep other containers off this network. Every user
admitted by the proxy shares the same RCommander permissions, settings,
bookmarks and job history, including access to every configured remote. Use
separate instances for users who should have different access.

### Image SBOM and security scans

After building the final image, run the same Trivy-based scan used in CI:

```sh
docker build -t rcommander:local .
sh scripts/scan-image.sh
```

Install the Trivy version pinned in
[`scripts/trivy-version`](./scripts/trivy-version) from the
[Trivy releases](https://github.com/aquasecurity/trivy/releases) first. The
script checks the version, scans the built image, writes a CycloneDX SBOM and
JSON license/vulnerability reports to
`.data/image-scan/`. Scanning is report-only until the project adopts explicit
license and vulnerability thresholds; review the reports before publishing.
The full license scan is informational, not an automatic license policy.
Scanning downloads Trivy's vulnerability database and therefore needs network
access.

### Local filesystem in Docker

The app files stay in `/app`, but Node and rclone run from `/local`. With this
entry in `rclone.conf`, `Local:` therefore opens an empty directory by default,
not the application files or the container root:

```ini
[Local]
type = local
```

Add `-v /srv/photos:/local/photos:ro` to `docker run` to browse the host
directory as `Local:photos`. Mount directly at `/local` to show its contents at
the remote root instead. For a writable destination, omit `:ro` and grant UID
1000 write access on the host. The working directory is not a filesystem
sandbox; absolute paths in other remote configurations still work.

**There is no login.** Anyone reaching the app can read files, move or delete
data and change settings. The image listens on all container interfaces; for a
proxy deployment, do not publish a host port and allow only the authenticated
proxy to reach it. Protect the entire origin, including `/api`, not just the
UI. Don't expose Vite. Node starts one `rclone rcd` on a private Unix socket
and uses the [RC HTTP API](https://rclone.org/rc/) for operations. No raw RC
listener or arbitrary command endpoint is published.

## Explorer

- Desktop: choose remotes from the pane headers. Double-click or press Enter to
  open. Use the boxes, Ctrl-click or Shift-click to mark files. If none are
  marked the cursor is the source. F5/F6 use the other open directory.  Drag to
  the opposite pane to copy, or hold Shift to move. Dragging an unmarked item
  selects it in place of any other marks. Confirm the paths before submitting.
  Folders retain their names; copying never mirrors deletions.
- The copy and move dialogs check both sides first: how many files and bytes
  will transfer, how many identical files are already there, and which existing
  files would be replaced or, with overwrite off, fail. With overwrite off,
  equal content with a different timestamp also fails, as in rclone. You can
  confirm without waiting. It is a snapshot; files may still change.
- Hover over a truncated filename, bookmark or transfer path to see the full
  text in an EVA tooltip. Labels that fit do not show a tooltip. In the history,
  tapping a shortened path works too. Small screens list just the name and the
  remotes there.
- Scroll long folder paths horizontally with a swipe, trackpad or mouse wheel.
  Select any breadcrumb to open that directory.
- Small screens: tap names to open, tick boxes to collect sources across folders
  and remotes. Choose the target in either tab and tap **Copy here** or **Move
  here**. Delete acts on the basket. Open the basket to remove individual
  sources or rename a single item.
- This browser remembers both panes, the active pane, filters, sorting, cursor,
  scroll positions, marks and basket across reloads and visits.  It saves paths
  in local storage, not file contents or pending actions.  Listings are fetched
  again and marks for missing files are dropped.  A removed remote or a changed
  startup remote resets just that pane.  Clear the site's browser storage to
  start fresh.
- **Bookmarks:** click the star beside a pane's path to save that folder or
  remote root. Click the filled star to remove it. The bookmark button shows the
  shared count and opens a list with search, pin, rename and remove actions.
  Search matches labels and full paths. Use Up/Down and Enter to open here, or
  Shift+Enter (the two-arrow button) to open opposite without disturbing the
  source pane. On mobile, pick a bookmark to browse there with your basket
  intact. Opening a bookmark never starts a transfer.
- Bookmarks are shared across clients in `bookmarks.yaml` under `RCMD_DATA`.
  Reload to see changes from another client. Names are labels, not remote
  renames. Removing a bookmark never deletes the folder. Unavailable remotes
  remain listed so you can remove their bookmarks.
- **Transfers** opens the journal. Each selected source is queued separately.
  One job runs at a time by default; raise `parallelJobs` to run more at once.
  The monitor shows one running job at a time, oldest first. Scroll or swipe up
  and down over it to see the others; the marks at its right edge show your
  position. It closes when nothing is running. The header adds up the progress of
  the running jobs and shows the longest of their ETAs. Queued jobs and those
  without a known size are left out, so the figures jump as jobs start and end.
  The history shows progress for all running jobs. A job that shares paths with
  an earlier unfinished one still waits for it. This compares remote names and paths, so it
  can't spot two remotes that lead to the same storage. Within each job, rclone
  transfers the files of a folder in parallel.
  Before copying or moving a folder, RCommander scans it to size the entire job,
  excluding files rclone would skip. This can add startup time on large remotes.
  The top bar tracks the whole job. The row below reserves a segment for each
  file, sized by file size. Pending files start empty, active files fill
  independently, and completed files stay full. Hover or tap for the relative
  path, state and byte counts. Unknown sizes use indeterminate progress. The
  detailed list is live only and isn't saved in the journal.  When available,
  the ETA shows remaining time in days, hours, minutes and seconds, omitting
  leading zero units.  **Stop** ends a running or queued job after confirmation.
  Finished files stay where they are, partial ones are left to rclone to clean
  up, and the remaining queue continues. Stopped jobs can be retried from the
  history.  **History (F10) → Stop all** does the same for everything running or
  queued.  **Retry all** lists stopped jobs and unacknowledged failures so you
  can untick any to leave out, then queues the rest in their original order.
  **Acknowledge all** clears every failure flag but keeps the error reports.  If
  contact with rclone is lost mid-job, the monitor says so and keeps checking.
  The job keeps its place until the outcome is known.  You can close the browser.
  Failed jobs stay flagged until acknowledged or retried, unless you clear
  history. Expand the error report for file names and rclone diagnostics.  Retry
  submits that source with current settings, not the entire selection.  Folders
  are rescanned; unchanged files are normally skipped. A move can already have
  removed successfully transferred files from the source.  Check both sides
  before retrying a partial move or an interrupted job.
- **History (F10) → Clear history** permanently removes finished operations for
  everyone, including error reports and retry options, even with the failures
  filter on. Confirmation leaves files and active or queued jobs alone.
- The server atomically replaces `jobs.json` when jobs change state. History is
  retained without automatic pruning. Restarting resumes queued jobs and flags
  in-flight jobs as interrupted rather than blindly replaying them.  If the
  journal can't be written, queued jobs fail without starting.  Only jobs
  submitted through this app appear. The journal contains paths and error
  messages; keep it private.

| Keys | Action |
| --- | --- |
| Tab / Ctrl+U | Switch / swap panes |
| `Ctrl+\` | Open or close the active pane's bookmarks |
| Arrows, Home, End, PgUp, PgDn | Navigate |
| Enter / Backspace | Open / parent |
| Space / Insert | Mark / mark and advance |
| Ctrl+A / Esc | Select visible rows / clear marks and filter |
| `/` / Ctrl+R | Filter / refresh |
| F1 / F2 / F3 | Help / basket / open or preview first 64 KiB as text |
| F4 or Shift+F6 | Rename |
| F5 / F6 / F7 / F8 | Copy / move / create directory / delete |
| F9 / F10 | Settings / history |

The on-screen keys work even when the browser or OS reserves a shortcut.

## Settings

F9 saves server-wide values to `settings.yaml` in `RCMD_DATA` (`.data` normally,
`.data/demo` for the demo, `/data` in Docker). Edit the YAML while stopped, or
use the dialog to apply changes without restarting. Other tabs and startup
remote choices update on reload. Saving rewrites the YAML; it does not preserve
comments. Rclone credentials stay in rclone's own config.

Precedence: **explicit YAML override > environment > plain YAML > code
defaults**. For example, with `RCMD_THEME=mono` and `RCMD_TRANSFERS=8`, this
selects Modern and eight parallel file transfers:

```yaml
theme: { value: modern, overrideEnv: true }
transfers: 2
accent: "#ff982d"
sound: false
```

Each key supports both forms. The dialog shows active environment values
separately from editable file values. See [the shared schema and
defaults](src/model.ts).

| YAML key | Environment | Default / range |
| --- | --- | --- |
| `theme` | `RCMD_THEME` | `original`, `modern`, `mono` |
| `accent` | `RCMD_ACCENT` | empty uses the theme, or `#RRGGBB` |
| `glow` | `RCMD_GLOW` | `true` (Mono stays flat) |
| `sound` | `RCMD_SOUND` | `false` |
| `density` | `RCMD_DENSITY` | `auto`, `compact`, `comfortable`; touch targets stay large |
| `fontSize` | `RCMD_FONT_SIZE` | 15 px (12–20) |
| `historyWidth` | `RCMD_HISTORY_WIDTH` | 900 px maximum (400–9999), or `0` to fill the window |
| `leftRemote`, `rightRemote` | `RCMD_LEFT_REMOTE`, `RCMD_RIGHT_REMOTE` | empty selects automatically; names without `:` |
| `showHidden` | `RCMD_SHOW_HIDDEN` | `true` |
| `parallelJobs` | `RCMD_PARALLEL_JOBS` | 1 job at a time (1–16); applies to the queue right away |
| `transfers` | `RCMD_TRANSFERS` | 4 files at once within each job (1–64) |
| `retries` | `RCMD_RETRIES` | 3 low-level attempts (1–10) |
| `overwrite` | `RCMD_OVERWRITE` | `false` uses rclone immutable mode |
| `pollMs` | `RCMD_POLL_MS` | 1500 ms (500–30000) |

Process bootstrap variables `HOST`, `PORT`, `RCMD_DATA` and `RCLONE_CONFIG` are
deployment settings, not editable by web clients.

## Won't do

Ideas that were considered and declined. Please don't propose them again unless
the reasons change.

- **Failure notifications and webhooks** (ntfy, Gotify, Slack and similar): out
  of scope. Failures stay flagged in the app until reviewed.

## Checks

GitHub Actions runs all of these on pull requests and pushes to `main`.

- `sh scripts/check.sh` runs the build, API and browser checks below in one go.
- `npm run build` type-checks and builds the UI and API.
- `npm test` exercises the API against temporary local alias remotes, each test
  with its own server on a free port. It includes stopping, lost contact with
  rclone and an unwritable journal. Run one with `npx tsx --test
  --test-name-pattern="bookmarks" tests/server.test.ts`.
- `npx playwright install chromium` then `npm run test:ui` checks browser
  interactions with intercepted API fixtures. Set `CHROMIUM_PATH` to use an
  existing browser instead.
- After building the image, `sh scripts/check-image.sh` tests the packaged app
  offline with a read-only filesystem, temporary state and in-memory transfer
  destinations, including restart, partial failure and retry.
- The image CI job runs `sh scripts/scan-image.sh` against the final image
  using the same pinned Trivy version and script documented for local use. It
  uploads the CycloneDX SBOM and JSON scan reports as the `image-scan` artifact.
  The scans report findings but do not yet fail CI based on a license or
  vulnerability policy.

The [EVA-UI registry components](src/components/evangelion) come from the
MIT-licensed `eva-ui` and `eva-progress` registry entries at ff.bio; their
license notice is kept with the copied source and in the image. The Vite font
adapter loads local Fontsource packages. No external fonts, analytics or
WebGPU post-processing are required.

## Ideas for later

### Optionally use an external rclone rcd

Add an opt-in deployment mode where RCommander connects to an
operator-configured rclone rcd REST API instead of starting its own daemon. Keep
the current local-daemon mode as the default.

Configure the external endpoint and any auth/TLS settings server-side only;
never expose them in the browser UI.  Reuse the existing RC calls so browsing,
preflight, transfers, progress, and job controls work through either transport.
In external mode, don’t spawn or stop rclone. Treat remote names and filesystem
paths as belonging to the rcd host.  Handle connection loss or rcd restarts
without blindly replaying jobs whose outcomes are uncertain.  Add tests for
external mode and document setup, security, and host/path implications.