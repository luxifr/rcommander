# Quality history

One JSON file per recorded commit, in `history/`, named
`<commit time, UTC>-<short hash>.json` so that they sort by age. To add one,
commit your work, then run `sh scripts/quality.sh --record` and commit the
new file. Recording a commit again replaces its file.

## Releases

After tagging a release, run `sh scripts/quality.sh --releases` and commit the
result. It measures every version tag that has no record yet with the current
tools, and rewrites this table. If the newest record is of a commit after the
latest release, it leads the table under its hash. `--record` updates the table
too.

Marked cells changed notably since the row below: 🟢 better,
🔴 worse, 🔵 neither, with ▲ or ▼ for the direction. "Excess" is how far
functions are over the limits in all of `src`. The other code columns leave
out copied third-party code.

<!-- releases:start -->
| Release | Date | Code lines | API tests | Line coverage | Branch coverage | Complexity excess | Cognitive excess | Length excess | Max complexity | Longest function |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `f5f18fd64546` | 2027-01-02 | **3089** 🔵▲ | 36 | 95.36% | 90.5% | **13** 🟢▼ | **0** 🟢▼ | **0** 🟢▼ | **10** 🟢▼ | **54** 🟢▼ |
| v0.4.1 | 2027-01-01 | 2736 | **34** 🟢▲ | 95.79% | 91.44% | 182 | 113 | 291 | 54 | 272 |
| v0.4.0 | 2026-12-31 | 2735 | **27** 🟢▲ | 95.78% | 90.45% | **182** 🔴▲ | 113 | 290 | **54** 🔴▲ | 272 |
| v0.3.0 | 2026-12-26 | 2666 | 17 | 94.84% | 89.44% | **165** 🟢▼ | 107 | **272** 🟢▼ | 42 | **254** 🟢▼ |
| v0.2.0 | 2026-12-26 | 2708 | 17 | 94.84% | 89.66% | 175 | 111 | 307 | 45 | 285 |
| v0.1.1 | 2026-12-25 | 2519 | 17 | 94.9% | 89.78% | 172 | 110 | 309 | 45 | 286 |
| v0.1.0 | 2026-12-25 | 2519 | 17 | 94.9% | 89.53% | 172 | 110 | 309 | 45 | 286 |
<!-- releases:end -->

## Format

| Field | Content |
| --- | --- |
| `schema` | Version of this format. It changes when a field changes its meaning. |
| `commit` | Full hash, commit time and subject of the measured commit. |
| `recorded`, `tools` | When the record was made, and with which versions. |
| `gate` | Whether the commit passed its own quality gate (`null` if it had none), and any circular imports. |
| `tests.api`, `coverage` | Number of API tests, and their line and branch coverage of `src`. |
| `findings` | How far each rule is over its limit in all of `src`, as the baseline counts it. |
| `summary` | Totals for `src`, `tests` and `scripts`, without copied third-party code. |
| `files` | The same per file, with imports and coverage where known. `vendored` marks copied code. |

Lines are split into `code`, `comment` and `blank`. For CSS and shell scripts
every non-blank line counts as code.

`complexity`, `cognitive` and `functionLines` describe the functions in `src`:
`count`, `total`, `mean`, `p90` and `max`. Functions with no cognitive
complexity are not part of `cognitive`. Nested functions count towards the
length of the functions around them.
