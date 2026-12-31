import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { ESLint } from "eslint";
import madge from "madge";
import { compare, weigh } from "./compare.mjs";

const baselineFile = "scripts/quality/baseline.json";

async function findCycles() {
  const graph = await madge("src", { fileExtensions: ["ts", "tsx"], tsConfig: "tsconfig.json" });
  if (!Object.keys(graph.obj()).length) throw new Error("No modules found for the import check");
  return graph.circular().map((path) => path.join(" > "));
}

async function lint() {
  const eslint = new ESLint({ overrideConfigFile: "scripts/quality/eslint.config.mjs" });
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

function measureCoverage() {
  const dir = mkdtempSync(join(tmpdir(), "rcommander-quality-"));
  const report = join(dir, "lcov.info");
  try {
    const { status, error } = spawnSync(
      "npx",
      [
        "tsx", "--test",
        "--experimental-test-coverage", "--test-coverage-include=src/**",
        "--test-reporter=spec", "--test-reporter-destination=stdout",
        "--test-reporter=lcov", `--test-reporter-destination=${report}`,
        "tests/*.test.ts",
      ],
      { stdio: "inherit" },
    );
    if (error) throw error;
    if (status !== 0) return null;
    const lines = readFileSync(report, "utf8").split("\n");
    const sum = (key) =>
      lines
        .filter((line) => line.startsWith(`${key}:`))
        .reduce((total, line) => total + Number(line.slice(key.length + 1)), 0);
    const percent = (hit, found) => {
      if (!sum(found)) throw new Error(`Coverage report has no ${found} data`);
      return Number(((100 * sum(hit)) / sum(found)).toFixed(2));
    };
    return { lines: percent("LH", "LF"), branches: percent("BRH", "BRF") };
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

async function main(args) {
  if (args.some((arg) => arg !== "--update")) {
    console.error("Usage: sh scripts/quality.sh [--update]");
    return 2;
  }
  const cycles = await findCycles();
  const { totals, findings } = await lint();
  const coverage = measureCoverage();
  list("Circular imports (never allowed):", cycles);
  if (!coverage) console.error("\nThe API tests failed");
  if (cycles.length || !coverage) return 1;

  summarize("Cyclomatic complexity (limit 10)", "complexity", findings);
  summarize("Cognitive complexity (limit 15)", "sonarjs/cognitive-complexity", findings);

  const current = { lint: totals, coverage };
  if (args.includes("--update")) {
    writeFileSync(baselineFile, `${JSON.stringify(current, null, 2)}\n`);
    console.log(`\nWrote ${baselineFile}`);
    return 0;
  }

  const { worse, better } = compare(JSON.parse(readFileSync(baselineFile, "utf8")), current);
  list("Worse than the baseline:", worse);
  list(
    "All findings for those files and rules:",
    findings.filter(({ key }) => worse.some((line) => line.startsWith(key))).map(({ text }) => text),
  );
  list("Better than the baseline; lock it in with sh scripts/quality.sh --update:", better);
  console.log(`\nCoverage: ${coverage.lines}% lines, ${coverage.branches}% branches`);
  return worse.length ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
console.log(process.exitCode ? "Quality gate failed" : "Quality gate passed");
