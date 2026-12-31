import assert from "node:assert/strict";
import test from "node:test";
import {
  compareStableTags,
  findPreviousStableTag,
} from "../scripts/generate-release-notes.mjs";

test("compares stable tag components numerically", () => {
  assert.equal(compareStableTags("v0.10.0", "v0.9.9"), 1);
  assert.equal(compareStableTags("v1.2.3", "v1.2.3"), 0);
});

test("chooses the highest lower stable tag and skips invalid or newer tags", () => {
  assert.equal(
    findPreviousStableTag("v0.10.0", [
      "v0.8.0",
      "v0.10.1",
      "v0.9.9",
      "v0.9.10-rc.1",
      "v0.10.0",
    ]),
    "v0.9.9",
  );
});

test("does not invent a baseline when there is no previous stable tag", () => {
  assert.equal(findPreviousStableTag("v1.0.0", ["v1.0.0", "v1.0.1"]), null);
});

test("rejects tags outside the stable SemVer format", () => {
  assert.throws(() => compareStableTags("v1.02.0", "v1.2.0"), /Stable tags/);
  assert.throws(() => findPreviousStableTag("v1.0.0-rc.1", ["v0.9.0"]), /Invalid stable release tag/);
});
