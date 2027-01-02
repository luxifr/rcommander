// Records the releases that have no record yet, by measuring each tagged commit
// with the current tools, and rewrites the table of releases.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { insertTable, sortReleases, unreleased } from "./table.mjs";

const readme = ".quality/README.md";
const historyDir = ".quality/history";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();

function readRecords() {
  const files = existsSync(historyDir) ? readdirSync(historyDir).filter((file) => file.endsWith(".json")) : [];
  const records = files.map((file) => JSON.parse(readFileSync(join(historyDir, file), "utf8")));
  return new Map(records.map((record) => [record.commit.hash, record]));
}

function listReleases() {
  const records = readRecords();
  return sortReleases(git("tag", "-l").split("\n")).map((tag) => ({
    tag, record: records.get(git("rev-parse", `${tag}^{commit}`)),
  }));
}

export function writeTable() {
  const releases = listReleases();
  const [latest] = releases;
  const rows = [
    ...unreleased(readRecords().values(), latest && git("log", "-1", "--format=%cI", latest.tag)),
    ...releases.filter(({ record }) => record),
  ];
  writeFileSync(readme, insertTable(readFileSync(readme, "utf8"), rows));
}

function measure(tag) {
  const dir = mkdtempSync(join(tmpdir(), "rcommander-release-"));
  const tree = join(dir, "tree");
  try {
    git("worktree", "add", "--quiet", "--detach", tree, `${tag}^{commit}`);
    execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: tree, stdio: "inherit" });
    // A failed gate is a result too, so only the record tells whether this worked.
    spawnSync(process.execPath, [fileURLToPath(new URL("quality.mjs", import.meta.url)), "--record"], {
      cwd: tree, stdio: "inherit", env: { ...process.env, QUALITY_HISTORY: resolve(historyDir) },
    });
  } finally {
    if (existsSync(tree)) git("worktree", "remove", "--force", tree);
    rmSync(dir, { recursive: true, force: true });
  }
}

export function recordReleases(only) {
  const missing = listReleases().filter(({ tag, record }) => !record && (!only.length || only.includes(tag)));
  for (const { tag } of missing) {
    console.log(`\nMeasuring ${tag}`);
    measure(tag);
  }
  writeTable();
  const failed = listReleases().filter(({ tag, record }) => !record && missing.some((release) => release.tag === tag));
  if (failed.length) console.error(`\nCould not record: ${failed.map(({ tag }) => tag).join(", ")}`);
  else console.log(`\nWrote the table in ${readme}`);
  return failed.length ? 1 : 0;
}
