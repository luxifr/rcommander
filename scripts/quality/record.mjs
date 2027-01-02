// Builds the historical record of one commit. Free of dependencies, so the
// tests can load it without installing the quality tools.
export const schema = 1;
export const areas = ["src", "tests", "scripts"];
const vendored = "src/components/evangelion/";
export const metrics = {
  complexity: "complexity",
  "sonarjs/cognitive-complexity": "cognitive",
  "max-lines-per-function": "functionLines",
};

const round = (n) => Number(n.toFixed(2));
const sum = (values) => values.reduce((total, n) => total + n, 0);

// The shape of one metric across many functions.
export function distribution(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  return {
    count,
    total: sum(sorted),
    mean: count ? round(sum(sorted) / count) : 0,
    p90: count ? sorted[Math.ceil(count * 0.9) - 1] : 0,
    max: count ? sorted[count - 1] : 0,
  };
}

// Totals for one group of files. "values" holds each function's measurements.
function summarizeArea(files, values) {
  const lines = (key) => sum(files.map((file) => file[key] ?? 0));
  const result = { files: files.length, lines: lines("lines"), code: lines("code"), comment: lines("comment"), blank: lines("blank") };
  for (const name of Object.values(metrics)) {
    const all = files.flatMap((file) => values[file.path]?.[name] ?? []);
    if (all.length) result[name] = distribution(all);
  }
  return result;
}

// What exceeds the gate's limits, per rule, as the baseline counts it.
function totalFindings(files) {
  const totals = {};
  for (const { findings } of files) {
    for (const [rule, weight] of Object.entries(findings)) totals[rule] = (totals[rule] ?? 0) + weight;
  }
  return totals;
}

export function buildRecord({ commit, recorded, tools, passed, cycles, coverage, tests, sizes, values, findings, imports }) {
  const files = sizes.map(({ path, ...size }) => ({
    path,
    area: path.split("/")[0],
    vendored: path.startsWith(vendored),
    ...size,
    ...Object.fromEntries(Object.entries(values[path] ?? {}).map(([name, all]) => [name, distribution(all)])),
    findings: findings[path] ?? {},
    ...(imports[path] && { imports: imports[path] }),
    ...(coverage.files[path] && { coverage: coverage.files[path] }),
  }));
  // Copied third-party code would blur the trend of our own.
  const own = files.filter((file) => !file.vendored);
  return {
    schema,
    commit,
    recorded,
    tools,
    gate: { passed, cycles },
    tests,
    coverage: { lines: coverage.lines, branches: coverage.branches },
    findings: totalFindings(files),
    summary: Object.fromEntries(areas.map((area) => [area, summarizeArea(own.filter((file) => file.area === area), values)])),
    files,
  };
}

// Sorts by commit date, and stays unique per commit.
export function recordName({ hash, committed }) {
  const time = new Date(committed).toISOString().replace(/[-:]|\.\d+/g, "");
  return `${time}-${hash.slice(0, 12)}.json`;
}
