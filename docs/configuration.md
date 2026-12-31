# Configuration

App settings are shared by everyone using the same server instance. Change
them in the app's Settings panel or in `settings.yaml` under `RCMD_DATA`
(`.data` by default; `/data` in Docker). Changes made in the app apply without
a restart. Save the file while the server is stopped if editing it directly;
app saves rewrite the YAML and do not preserve comments. Rclone credentials
remain in rclone's own config.

## Precedence

For each setting, precedence is:

**environment variable > YAML value > built-in default**

For example, with `RCMD_TRANSFERS=8` in the environment and this file, the app
uses the Modern theme and copies eight files at once:

```yaml
theme: modern
transfers: 2
```

Appearance changes in the Settings panel show immediately in your browser. They
are undone if you close the panel without saving.

The Settings panel shows settings that come from the environment as read-only.
Hover over or tap the name of any setting to see the environment
variable that gives the current selection.

Earlier versions could store `overrideEnv: true` with a value to make it win
over the environment. That flag no longer has any effect and is dropped the
next time settings are saved in the app.

## Settings

| YAML key | Environment variable | Default or allowed values |
| --- | --- | --- |
| `theme` | `RCMD_THEME` | `original`, `modern`, `mono` |
| `accent` | `RCMD_ACCENT` | Empty uses the theme accent; otherwise `#RRGGBB` |
| `glow` | `RCMD_GLOW` | `true` (Mono remains flat) |
| `sound` | `RCMD_SOUND` | `false` |
| `density` | `RCMD_DENSITY` | `auto`, `compact`, `comfortable` |
| `fontSize` | `RCMD_FONT_SIZE` | 15 px (12–20) |
| `historyWidth` | `RCMD_HISTORY_WIDTH` | 900 px (0 or 400–9999; 0 fills the window) |
| `leftRemote`, `rightRemote` | `RCMD_LEFT_REMOTE`, `RCMD_RIGHT_REMOTE` | Empty selects automatically; names without `:` |
| `showHidden` | `RCMD_SHOW_HIDDEN` | `true` |
| `parallelJobs` | `RCMD_PARALLEL_JOBS` | 1 job at a time (1–16) |
| `transfers` | `RCMD_TRANSFERS` | 4 files at a time within each job (1–64) |
| `retries` | `RCMD_RETRIES` | 3 attempts (1–10) |
| `overwrite` | `RCMD_OVERWRITE` | `false` |
| `pollMs` | `RCMD_POLL_MS` | 1500 ms (500–30000) |

`overwrite` sets the starting choice in Copy and Move dialogs, not a policy
that locks the switch. The dialog's choice does not change settings and is
saved with the queued job. Requests to `/api/preflight` and `/api/transfer`
that omit the optional boolean `overwrite` use the effective configured default.

The server-level variables `HOST`, `PORT`, `RCMD_DATA`, and `RCLONE_CONFIG`
are deployment settings. See [deployment](deployment.md).
