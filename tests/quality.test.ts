import assert from "node:assert/strict";
import test from "node:test";
import { compare, weigh } from "../scripts/quality/compare.mjs";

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
