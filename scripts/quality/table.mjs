// The table of releases in .quality/README.md. Free of dependencies, so the
// tests can load it without installing the quality tools.
export const start = "<!-- releases:start -->";
export const end = "<!-- releases:end -->";

// "notable" is the smallest change worth marking, either absolute or, for
// "relative" columns, as a share of the older value. "good" is the direction
// of an improvement, and left out where neither direction is one.
export const columns = [
  { title: "Code lines", value: (r) => r.summary.src.code, notable: 0.1, relative: true },
  { title: "API tests", value: (r) => r.tests.api, notable: 3, good: 1 },
  { title: "Line coverage", value: (r) => r.coverage.lines, notable: 1, good: 1, unit: "%" },
  { title: "Branch coverage", value: (r) => r.coverage.branches, notable: 1.5, good: 1, unit: "%" },
  { title: "Complexity excess", value: (r) => r.findings.complexity ?? 0, notable: 10, good: -1 },
  { title: "Cognitive excess", value: (r) => r.findings["sonarjs/cognitive-complexity"] ?? 0, notable: 10, good: -1 },
  { title: "Length excess", value: (r) => r.findings["max-lines-per-function"] ?? 0, notable: 20, good: -1 },
  { title: "Max complexity", value: (r) => r.summary.src.complexity.max, notable: 5, good: -1 },
  { title: "Longest function", value: (r) => r.summary.src.functionLines.max, notable: 20, good: -1 },
];

export function cell({ value, notable, relative, good, unit = "" }, record, older) {
  const now = value(record);
  const text = `${now}${unit}`;
  if (!older) return text;
  const change = now - value(older);
  const threshold = relative ? notable * value(older) : notable;
  if (Math.abs(change) < threshold || !change) return text;
  const mark = !good ? "🔵" : Math.sign(change) === good ? "🟢" : "🔴";
  return `**${text}** ${mark}${change > 0 ? "▲" : "▼"}`;
}

// Releases come newest first, so each one is compared with the row below it.
export function table(releases) {
  const row = (cells) => `| ${cells.join(" | ")} |`;
  return [
    row(["Release", "Date", ...columns.map((column) => column.title)]),
    row(["---", "---", ...columns.map(() => "---:")]),
    ...releases.map(({ tag, record }, i) => {
      const older = releases[i + 1]?.record;
      return row([tag, record.commit.committed.slice(0, 10), ...columns.map((column) => cell(column, record, older))]);
    }),
  ].join("\n");
}

export function insertTable(document, releases) {
  const from = document.indexOf(start);
  const to = document.indexOf(end);
  if (from < 0 || to < from) throw new Error(`The README needs the markers ${start} and ${end}`);
  return `${document.slice(0, from + start.length)}\n${table(releases)}\n${document.slice(to)}`;
}

// The newest record leads the table if its commit is younger than the latest release.
export function unreleased(records, latestRelease) {
  const time = (record) => Date.parse(record.commit.committed);
  const newest = [...records].sort((a, b) => time(b) - time(a))[0];
  if (!newest || (latestRelease && time(newest) <= Date.parse(latestRelease))) return [];
  return [{ tag: `\`${newest.commit.hash.slice(0, 12)}\``, record: newest }];
}

// Stable versions only, newest first.
export function sortReleases(tags) {
  const version = (tag) => /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag)?.slice(1).map(Number);
  return tags
    .filter(version)
    .sort((a, b) => {
      const [x, y] = [version(a), version(b)];
      return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
    });
}
