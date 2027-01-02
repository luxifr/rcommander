import assert from "node:assert/strict";
import test from "node:test";
import { compare, weigh } from "../scripts/quality/compare.mjs";
import { buildRecord, distribution, recordName } from "../scripts/quality/record.mjs";
import { cell, columns, insertTable, sortReleases, unreleased } from "../scripts/quality/table.mjs";

const state = (lint: object, lines = 90) => ({ lint, coverage: { lines, branches: 80 } });

test("the quality gate reports new and increased findings, and separates improvements", () => {
  const { worse, better } = compare(
    state({ "a.ts": { complexity: 5 }, "gone.ts": { complexity: 2 } }),
    state({ "a.ts": { complexity: 6 }, "new.ts": { complexity: 1 } }),
  );
  assert.deepEqual(worse, ["a.ts complexity: 5 -> 6", "new.ts complexity: 0 -> 1"]);
  assert.deepEqual(better, ["gone.ts complexity: 2 -> 0"]);
});

test("the quality gate allows small coverage changes only", () => {
  assert.deepEqual(compare(state({}), state({}, 89.5)).worse, []);
  assert.deepEqual(compare(state({}), state({}, 89.4)).worse, ["lines coverage: 90% -> 89.4%"]);
});

test("size findings weigh their excess and unknown wording is an error", () => {
  const ruleId = "complexity";
  assert.equal(weigh({ ruleId, message: "Function 'f' has a complexity of 14. Maximum allowed is 10." }), 4);
  assert.throws(() => weigh({ ruleId, message: "reworded" }), /Unrecognised/);
});

test("records are named by commit time and hash, whatever the time zone", () => {
  const commit = { hash: "0123456789abcdef", committed: "2027-01-02T01:30:00+02:00" };
  assert.equal(recordName(commit), "20270101T233000Z-0123456789ab.json");
});

test("a record summarizes our own code without the copied components", () => {
  assert.deepEqual(distribution([3, 1, 2]), { count: 3, total: 6, mean: 2, p90: 3, max: 3 });
  const size = { lines: 10, code: 8, comment: 1, blank: 1 };
  const record = buildRecord({
    commit: {}, recorded: "", tools: {}, passed: true, cycles: [], tests: { api: 1 }, imports: {},
    coverage: { lines: 90, branches: 80, files: {} },
    sizes: [{ path: "src/a.ts", ...size }, { path: "src/components/evangelion/b.ts", ...size }],
    values: { "src/a.ts": { complexity: [2, 4] }, "src/components/evangelion/b.ts": { complexity: [20] } },
    findings: { "src/components/evangelion/b.ts": { complexity: 10 } },
  });
  assert.equal(record.summary.src.lines, 10);
  assert.equal(record.summary.src.complexity.max, 4);
  assert.deepEqual(record.findings, { complexity: 10 });
});

test("the release table lists stable versions and marks notable changes only", () => {
  assert.deepEqual(sortReleases(["v0.2.0", "v0.10.0", "v1.0.0-rc1", "nightly"]), ["v0.10.0", "v0.2.0"]);
  const column = columns.find(c => c.title === "Line coverage")!;
  const at = (lines: number) => ({ coverage: { lines } });
  assert.equal(cell(column, at(90.9), at(90)), "90.9%");
  assert.equal(cell(column, at(92), at(90)), "**92%** 🟢▲");
  assert.equal(cell(column, at(88), at(90)), "**88%** 🔴▼");
  assert.throws(() => insertTable("no markers", []), /markers/);
});

test("the newest record leads the release table only if it is younger than the latest release", () => {
  const at = (hash: string, committed: string) => ({ commit: { hash, committed } });
  const records = [at("bbbbbbbbbbbbbbbb", "2027-01-02T10:00:00Z"), at("aaaaaaaaaaaaaaaa", "2027-01-01T10:00:00Z")];
  assert.deepEqual(unreleased(records, "2027-01-01T10:00:00Z").map(row => row.tag), ["`bbbbbbbbbbbb`"]);
  assert.deepEqual(unreleased(records, "2027-01-02T11:00:00+01:00"), []);
});
