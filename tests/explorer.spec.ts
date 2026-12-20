import { expect, test } from "@playwright/test";
import { defaults } from "../src/model";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", async route => {
    const req = route.request();
    const endpoint = new URL(req.url()).pathname;
    if (endpoint === "/api/config") return route.fulfill({ json: {
      values: defaults, file: defaults, overrides: [], environment: {},
    } });
    if (endpoint === "/api/remotes") return route.fulfill({ json: ["Workspace", "Archive"] });
    if (endpoint === "/api/list") {
      const { remote, path } = req.postDataJSON();
      const items = remote === "Archive" ? [] : path ? ["nested.txt"] : ["folder", "one.txt", "two.txt"];
      return route.fulfill({ json: items.map(name => ({
        remote, path: path ? `${path}/${name}` : name, name,
        dir: name === "folder", size: 10, modified: "2026-01-01T12:00:00Z",
      })) });
    }
    if (endpoint === "/api/jobs" || endpoint === "/api/transfer") return route.fulfill({ json: [] });
    return route.abort();
  });
});

test("desktop marks with Insert, switches panes and drags a selection", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".pane")).toHaveCount(2);
  await expect(page.getByText("one.txt")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Insert");
  await page.keyboard.press("Insert");
  await page.keyboard.press("F5");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("2 selected");
  await expect(dialog).toContainText("Archive:");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  await expect(page.locator(".active select")).toHaveValue("Archive");
  await page.getByText("one.txt").dragTo(page.getByLabel("Files B"));
  await expect(dialog).toContainText("2 selected");
  const request = page.waitForRequest("**/api/transfer");
  await page.getByText("Confirm Copy").click();
  const body = (await request).postDataJSON();
  expect(body.destination).toEqual({ remote: "Archive", path: "" });
  expect(body.sources.map((s: { path: string }) => s.path)).toEqual(["one.txt", "two.txt"]);
});

test("mobile basket keeps sources across folders and remote switches", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await expect(page.locator(".pane")).toHaveCount(1);
  await page.getByLabel("Basket one.txt").click();
  await page.getByTitle("folder", { exact: true }).click();
  await page.getByLabel("Basket nested.txt").click();
  await page.getByText("B · Archive:").click();
  await page.getByText("Move here").click();
  await expect(page.getByRole("dialog")).toContainText("Workspace:folder/nested.txt");
  const request = page.waitForRequest("**/api/transfer");
  await page.getByText("Confirm Move").click();
  const body = (await request).postDataJSON();
  expect(body.action).toBe("move");
  expect(body.destination.remote).toBe("Archive");
  expect(body.sources).toHaveLength(2);
  await expect(page.getByText("Move here")).toBeDisabled();
});

test("running progress and unreviewed failure remain visible together", async ({ page }) => {
  const source = { remote: "Workspace", path: "folder", dir: true };
  const target = { ...source, remote: "Archive" };
  const failed = { id: "last", state: "failed", source, target, action: "copy",
    created: Date.now() - 7200000, errors: ["Existing file differs: one.txt", "Failed: two.txt"] };
  const running = { ...failed, id: "now", state: "running", errors: [],
    stats: { bytes: 10, totalBytes: 100, transfers: 1, totalTransfers: 4, speed: 10, eta: 9 } };
  await page.route("**/api/jobs", route => route.fulfill({ json: [running, failed] }));
  await page.route("**/api/jobs/last", route => route.fulfill({ json: failed }));
  await page.route("**/api/jobs/last/retry", route => route.fulfill({ json: ["next"] }));
  await page.goto("/");
  await expect(page.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "10");
  await expect(page.locator(".monitor")).toContainText("1 failed");
  await page.locator(".monitor").click();
  await page.getByText("Error report").click();
  await expect(page.getByText(/Failed: two.txt/)).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  const request = page.waitForRequest("**/api/jobs/last/retry");
  await page.getByText("Confirm retry").click();
  expect((await request).method()).toBe("POST");
});
