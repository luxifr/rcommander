import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import madge from "madge";
import { compare, weigh } from "./compare.mjs";
import { buildRecord, metrics, recordName } from "./record.mjs";
import { recordReleases, writeTable } from "./releases.mjs";
import { measureSizes, readCommit } from "./stats.mjs";

const baselineFile = "scripts/quality/baseline.json";
// The rules belong to these tools, which may measure another checkout.
const configFile = fileURLToPath(new URL("eslint.config.mjs", import.meta.url));
const historyDir = process.env.QUALITY_HISTORY ?? ".quality/history";

async function analyzeImports() {
  const graph = await madge("src", { fileExtensions: ["ts", "tsx"], tsConfig: "tsconfig.json" });
  if (!Object.keys(graph.obj()).length) throw new Error("No modules found for the import check");
  const imports = Object.fromEntries(
    Object.entries(graph.obj()).map(([file, used]) => [`src/${file}`, used.map((name) => `src/${name}`)]),
  );
  return { cycles: graph.circular().map((path) => path.join(" > ")), imports };
}

async function lint() {
  const eslint = new ESLint({ overrideConfigFile: configFile });
  const totals = {};
  const findings = [];
  for (const { filePath, messages } of await eslint.lintFiles(["src"])) {
    const file = relative(process.cwd(), filePath);
    for (const message of messages) {
      const text = `${file}:${message.line} ${message.message}`;
      if (message.fatal) throw new Error(text);
      if (!message.ruleId) continue; // Notice about an ignored disable comment.
      const rules = (totals[file] ??= {});
      const weight = weigh(message);
      rules[message.ruleId] = (rules[message.ruleId] ?? 0) + weight;
      findings.push({ key: `${file} ${message.ruleId}:`, text, rule: message.ruleId, place: `${file}:${message.line}`, weight });
    }
  }
  return { totals, findings };
}

// With the lowest limit each rule accepts, nearly every function reports what it measures.
async function measureFunctions() {
  const limits = { complexity: 0, "sonarjs/cognitive-complexity": 0, "max-lines-per-function": 1 };
  const rules = Object.fromEntries(Object.entries(limits).map(([rule, limit]) => [rule, ["error", limit]]));
  const eslint = new ESLint({ overrideConfigFile: configFile, overrideConfig: { files: ["src/**/*.{ts,tsx}"], rules } });
  const values = {};
  for (const { filePath, messages } of await eslint.lintFiles(["src"])) {
    const measured = {};
    for (const message of messages) {
      const name = metrics[message.ruleId];
      if (name) (measured[name] ??= []).push(weigh(message) + limits[message.ruleId]);
    }
    // Every function has a complexity, but those of one line are within the length limit.
    const { complexity = [], functionLines = [] } = measured;
    const short = Array(complexity.length - functionLines.length).fill(1);
    if (complexity.length) measured.functionLines = [...functionLines, ...short];
    values[relative(process.cwd(), filePath)] = measured;
  }
  return values;
}

// Reads the line and branch counts of each file, and of all of them.
function readCoverage(report) {
  const files = {};
  const totals = { LH: 0, LF: 0, BRH: 0, BRF: 0 };
  let counts;
  for (const line of report.split("\n")) {
    const [key, value] = line.split(/:(.*)/);
    if (key === "SF") counts = files[relative(process.cwd(), value)] = {};
    else if (Object.hasOwn(totals, key)) {
      counts[key] = Number(value);
      totals[key] += Number(value);
    }
  }
  const percent = (hit, found) => (found ? Number(((100 * hit) / found).toFixed(2)) : 100);
  const both = (c) => ({ lines: percent(c.LH, c.LF), branches: percent(c.BRH, c.BRF) });
  return { ...both(totals), files: Object.fromEntries(Object.entries(files).map(([file, c]) => [file, both(c)])) };
}

function measureCoverage() {
  const dir = mkdtempSync(join(tmpdir(), "rcommander-quality-"));
  const report = join(dir, "lcov.info");
  const results = join(dir, "junit.xml");
  try {
    const { status, error } = spawnSync(
      "npx",
      [
        "tsx", "--test",
        "--experimental-test-coverage", "--test-coverage-include=src/**",
        "--test-reporter=spec", "--test-reporter-destination=stdout",
        "--test-reporter=lcov", `--test-reporter-destination=${report}`,
        "--test-reporter=junit", `--test-reporter-destination=${results}`,
        "tests/*.test.ts",
      ],
      { stdio: "inherit" },
    );
    if (error) throw error;
    if (status !== 0) return null;
    const tests = readFileSync(results, "utf8").match(/<testcase /g)?.length ?? 0;
    return { ...readCoverage(readFileSync(report, "utf8")), tests };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function list(title, lines) {
  if (lines.length) console.log(`\n${title}\n  ${lines.join("\n  ")}`);
}

function summarize(title, rule, findings) {
  const over = findings.filter((finding) => finding.rule === rule).sort((a, b) => b.weight - a.weight);
  const total = over.reduce((sum, { weight }) => sum + weight, 0);
  list(
    `${title}: ${over.length} functions over the limit, total excess ${total}. Worst:`,
    over.slice(0, 5).map(({ place, weight }) => `+${weight} ${place}`),
  );
}

async function writeRecord({ commit, passed, cycles, imports, totals, coverage }) {
  const { lines, branches, files, tests } = coverage;
  const record = buildRecord({
    commit,
    recorded: new Date().toISOString(),
    tools: { node: process.versions.node, eslint: ESLint.version },
    passed,
    cycles,
    coverage: { lines, branches, files },
    tests: { api: tests },
    sizes: measureSizes(),
    values: await measureFunctions(),
    findings: totals,
    imports,
  });
  const file = join(historyDir, recordName(commit));
  mkdirSync(historyDir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`\nRecorded ${file}`);
}

function checkBaseline(current, findings) {
  // Releases from before the gate existed have nothing to compare with.
  if (!existsSync(baselineFile)) return null;
  const { worse, better } = compare(JSON.parse(readFileSync(baselineFile, "utf8")), current);
  list("Worse than the baseline:", worse);
  list(
    "All findings for those files and rules:",
    findings.filter(({ key }) => worse.some((line) => line.startsWith(key))).map(({ text }) => text),
  );
  list("Better than the baseline; lock it in with sh scripts/quality.sh --update:", better);
  console.log(`\nCoverage: ${current.coverage.lines}% lines, ${current.coverage.branches}% branches`);
  return worse.length ? 1 : 0;
}

async function main(args) {
  if (args[0] === "--releases") return recordReleases(args.slice(1));
  if (args.length > 1 || args.some((arg) => arg !== "--update" && arg !== "--record")) {
    console.error("Usage: sh scripts/quality.sh [--update | --record | --releases [tag...]]");
    return 2;
  }
  // Fails early, before the slow part.
  const commit = args.includes("--record") ? readCommit() : undefined;
  const { cycles, imports } = await analyzeImports();
  const { totals, findings } = await lint();
  const coverage = measureCoverage();
  list("Circular imports (never allowed):", cycles);
  if (!coverage) console.error("\nThe API tests failed");
  if (cycles.length || !coverage) return 1;

  summarize("Cyclomatic complexity (limit 10)", "complexity", findings);
  summarize("Cognitive complexity (limit 15)", "sonarjs/cognitive-complexity", findings);

  const current = { lint: totals, coverage: { lines: coverage.lines, branches: coverage.branches } };
  if (args.includes("--update")) {
    writeFileSync(baselineFile, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`\nWrote ${baselineFile}`);
    return 0;
  }

  const status = checkBaseline(current, findings);
  const passed = status === null ? null : !status;
  if (commit) await writeRecord({ commit, passed, cycles, imports, totals, coverage });
  // Another checkout's history means that the caller writes the table.
  if (commit && !process.env.QUALITY_HISTORY) writeTable();
  return status ?? 0;
}

process.exitCode = await main(process.argv.slice(2));
// Recording releases reports for itself.
if (process.argv[2] !== "--releases") console.log(process.exitCode ? "Quality gate failed" : "Quality gate passed");
