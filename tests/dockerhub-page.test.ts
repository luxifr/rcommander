import assert from "node:assert/strict";
import test from "node:test";
import { buildDockerHubPage } from "../scripts/update-dockerhub-page.mjs";

const build = (readme: string) => buildDockerHubPage(readme, "owner/app", "v1.2.3");

test("puts the repository link above the README", () => {
  assert.equal(
    build("# App\n"),
    "**Source code and issues:** [github.com/owner/app](https://github.com/owner/app)\n\n# App\n",
  );
});

test("points relative links and images at the released tag", () => {
  const page = build([
    "[Usage](docs/usage.md#start) ![Shot](./docs/shot.png)",
    '<img src="docs/desktop.png" width="75%"> <a href="LICENSE">License</a>',
  ].join("\n"));
  assert.ok(page.includes("[Usage](https://github.com/owner/app/blob/v1.2.3/docs/usage.md#start)"));
  assert.ok(page.includes("![Shot](https://raw.githubusercontent.com/owner/app/v1.2.3/docs/shot.png)"));
  assert.ok(page.includes('<img src="https://raw.githubusercontent.com/owner/app/v1.2.3/docs/desktop.png" width="75%">'));
  assert.ok(page.includes('<a href="https://github.com/owner/app/blob/v1.2.3/LICENSE">'));
});

test("leaves absolute URLs, anchors and code blocks alone", () => {
  const readme = "[a](https://example.com) [b](#b) [c](mailto:a@example.com)\n\n```md\n[d](docs/d.md)\n```\n";
  assert.ok(build(readme).endsWith(readme));
});

test("rejects a page over Docker Hub's size limit, counted in bytes", () => {
  assert.throws(() => build("é".repeat(12_500)), /limit is 25000/);
});
