# Quality history

One JSON file per recorded commit, in `history/`, named
`<commit time, UTC>-<short hash>.json` so that they sort by age. To add one,
commit your work, then run `sh scripts/quality.sh --record` and commit the
new file. Recording a commit again replaces its file.

| Field | Content |
| --- | --- |
| `schema` | Version of this format. It changes when a field changes its meaning. |
| `commit` | Full hash, commit time and subject of the measured commit. |
| `recorded`, `tools` | When the record was made, and with which versions. |
| `gate` | Whether the commit passed the quality gate, and any circular imports. |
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
