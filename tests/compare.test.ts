import assert from "node:assert/strict";
import test from "node:test";
import { differences } from "../src/compare.ts";

const entry = (name: string, { size = 1, time = "12:00:00", dir = false } = {}) =>
  ({ remote: "r", path: `at/${name}`, name, size, dir, modified: `2026-01-01T${time}Z` });
const marked = (a: ReturnType<typeof entry>[], b: ReturnType<typeof entry>[]) =>
  [differences(a, b), differences(b, a)].map(paths => paths.map(path => path.slice(3)));

test("marks what the other folder lacks", () => {
  assert.deepEqual(marked([entry("a"), entry("both")], [entry("both"), entry("b", { dir: true })]), [["a"], ["b"]]);
});

test("marks the newer of two files that differ", () => {
  assert.deepEqual(marked([entry("f", { time: "13:00:00" })], [entry("f")]), [["f"], []]);
  assert.deepEqual(marked([entry("f", { time: "13:00:00", size: 9 })], [entry("f")]), [["f"], []]);
});

test("allows for coarse times, and marks both when only the size differs", () => {
  assert.deepEqual(marked([entry("f", { time: "12:00:01.500" })], [entry("f")]), [[], []]);
  assert.deepEqual(marked([entry("f", { size: 2 })], [entry("f")]), [["f"], ["f"]]);
  assert.deepEqual(marked([entry("f", { size: -1 })], [entry("f")]), [[], []]);
});

test("does not look into folders, but marks a file that is a folder on the other side", () => {
  const folder = { dir: true, size: -1 };
  assert.deepEqual(marked([entry("d", folder)], [entry("d", { ...folder, time: "13:00:00" })]), [[], []]);
  assert.deepEqual(marked([entry("x", folder)], [entry("x")]), [["x"], ["x"]]);
});
