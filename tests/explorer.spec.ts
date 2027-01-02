import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { address, defaults, summarize, type Bookmark, type BookmarkChange, type Job } from "../src/model";

// Newest first, like the API. Fixtures only fill in the fields under test.
async function mockJobs(page: Page, jobs: () => object[]) {
  await page.route("**/api/jobs", route => route.fulfill({ json: jobs() }));
  await page.route("**/api/status*", route => {
    const list = jobs() as Job[];
    const revision = JSON.stringify(list.map(j => [j.id, j.state, j.stopping, j.acknowledged]));
    return route.fulfill({ json: { revision, ...summarize(list) } });
  });
}

async function mockApi(page: Page) {
  let bookmarks: Bookmark[] = [];
  await page.route("**/api/**", async route => {
    const req = route.request();
    const endpoint = new URL(req.url()).pathname;
    if (endpoint === "/api/config") return route.fulfill({ json: {
      values: { ...defaults, allowedHosts: "localhost" }, file: defaults, environment: {},
    } });
    if (endpoint === "/api/remotes") return route.fulfill({ json: ["Workspace", "Archive"] });
    if (endpoint === "/api/bookmarks") {
      if (req.method() === "POST") {
        const { action, item }: BookmarkChange = req.postDataJSON();
        bookmarks = bookmarks.filter(b => address(b) !== address(item));
        if (action === "save") bookmarks.push(item);
      }
      return route.fulfill({ json: bookmarks });
    }
    if (endpoint === "/api/list") {
      const { remote, path } = req.postDataJSON();
      const items = remote === "Archive" ? [] : path ? ["nested.txt"] : ["folder", "one.txt", "two.txt"];
      return route.fulfill({ json: items.map(name => ({
        remote, path: path ? `${path}/${name}` : name, name,
        dir: name === "folder", size: 10, modified: "2026-01-01T12:00:00Z",
      })) });
    }
    if (endpoint === "/api/preflight") return route.fulfill({ json: {
      files: 1, bytes: 10, unknownSizes: 0, same: 0, conflicts: 0, examples: [], conflictPaths: [],
      missing: [], overwrite: req.postDataJSON().overwrite,
    } });
    if (endpoint === "/api/status") return route.fulfill({ json: { revision: 1, ...summarize([]) } });
    if (endpoint === "/api/jobs" || endpoint === "/api/transfer") return route.fulfill({ json: [] });
    return route.abort();
  });
}
test.beforeEach(({ page }) => mockApi(page));

test("long breadcrumbs scroll without shrinking or snapping back on rerender", async ({ page }) => {
  const parts = ["Video", "Shows", "A long series name with several words", "Season 1", "Behind the scenes"];
  const bookmark = { remote: "Workspace", path: parts.join("/"), name: "Series", pinned: false };
  await page.route("**/api/bookmarks", route => route.fulfill({ json: [bookmark] }));
  await page.setViewportSize({ width: 960, height: 740 });
  await page.goto("/");
  const pane = page.getByRole("region", { name: "Pane A" });
  await pane.getByRole("button", { name: /^Bookmarks/ }).click();
  await pane.getByText("Series", { exact: true }).click();
  const crumbs = pane.locator(".crumbs");
  const buttons = crumbs.getByRole("button");
  await expect(buttons).toHaveCount(parts.length);
  await expect(buttons.last()).toBeInViewport({ ratio: 1 });
  for (const width of [960, 360]) {
    await page.setViewportSize({ width, height: 740 });
    expect(await crumbs.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
    expect(await buttons.evaluateAll(items => items.every(el => el.clientWidth >= el.scrollWidth))).toBe(true);
    await crumbs.hover();
    await page.mouse.wheel(0, -1000);
    await expect.poll(() => crumbs.evaluate(el => el.scrollLeft)).toBe(0);
    await pane.getByLabel("Filter A").fill(String(width));
    await expect(buttons.first()).toBeInViewport({ ratio: 1 });
    await crumbs.hover();
    await page.mouse.wheel(1000, 0);
    await expect.poll(() => crumbs.evaluate(el =>
      Math.abs(el.scrollWidth - el.clientWidth - el.scrollLeft))).toBeLessThan(1);
  }
  await buttons.first().click();
  await expect(buttons).toHaveCount(1);
});

test("returning to the explorer restores both views and matches the cursor by path", async ({ page }) => {
  let names = Array.from({ length: 70 }, (_, i) => `item-${i}.txt`);
  await page.route("**/api/list", route => {
    const { remote, path } = route.request().postDataJSON();
    if (remote === "Archive") return route.fallback();
    return route.fulfill({ json: (path ? names : ["folder"]).map(name => ({
      remote, path: path ? `${path}/${name}` : name, name, dir: !path, size: 3, modified: "",
    })) });
  });
  await page.goto("/");
  const a = page.getByRole("region", { name: "Pane A" });
  const b = page.getByRole("region", { name: "Pane B" });
  await a.getByRole("button", { name: "folder", exact: true }).dblclick();
  await a.getByLabel("Filter A").fill("item");
  await a.getByRole("button", { name: "name", exact: true }).click();
  await a.getByLabel("Mark item-68.txt").click();
  await a.getByLabel("Mark item-67.txt").click();
  await a.getByRole("button", { name: "item-65.txt", exact: true }).click();
  await b.getByRole("combobox").click();
    await b.getByRole("option", { name: "Workspace:" }).click();
  await b.getByLabel("Filter B").fill("fold");
  await a.getByLabel("Files A").evaluate(node => { node.scrollTop = 500; });
  await expect.poll(() => a.getByLabel("Files A").evaluate(node => node.scrollTop)).toBe(500);
  // Scroll events fire on a later frame, and saving is debounced.
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem("rcommander.explorer.v1") ?? "null")?.left.scrollTop)).toBe(500);
  names = names.filter(name => name !== "item-68.txt");
  await page.reload();
  await expect(b).toHaveClass(/active/);
  await expect(b.getByRole("combobox")).toHaveText("Workspace:");
  await expect(b.getByLabel("Filter B")).toHaveValue("fold");
  await expect(a.getByLabel("Filter A")).toHaveValue("item");
  await expect(a.locator(".file").first()).toContainText("item-69.txt");
  await expect(a.locator(".cursor")).toContainText("item-65.txt");
  await expect(a.locator(".marked")).toHaveCount(1);
  await expect(a.getByLabel("Mark item-67.txt")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => a.getByLabel("Files A").evaluate(node => node.scrollTop)).toBe(500);
});

test("mobile returns to the selected tab and keeps the marks of both", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.getByRole("button", { name: "folder", exact: true }).click();
  await page.getByLabel("Mark nested.txt").click();
  await page.getByText("B · Archive:").click();
  await page.goto("about:blank");
  await page.goto("/");
  await expect(page.getByLabel("Remote B")).toHaveText("Archive:");
  await page.getByText("A · Workspace:").click();
  await expect(page.getByLabel("Mark nested.txt")).toHaveAttribute("aria-pressed", "true");
});

test("a removed remote resets only the affected pane", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await page.getByRole("button", { name: "folder", exact: true }).click();
  await page.getByLabel("Mark nested.txt").click();
  await page.getByText("B · Archive:").click();
  await page.getByLabel("Filter B").fill("photos");
  await page.route("**/api/remotes", route => route.fulfill({ json: ["Archive"] }));
  await page.reload();
  await expect(page.getByLabel("Filter B")).toHaveValue("photos");
  await page.getByText("A · Archive:").click();
  await expect(page.getByText("Empty directory")).toBeVisible();
  await expect(page.getByRole("button", { name: "Parent directory (Backspace)" })).toBeDisabled();
});

test.describe("Bookmarks", () => {
  test("bookmarks open opposite without clearing marks and support search, pin, rename and removal", async ({ page }) => {
    await page.goto("/");
    const a = page.getByRole("region", { name: "Pane A" });
    const b = page.getByRole("region", { name: "Pane B" });
    await b.getByRole("button", { name: "Bookmark current folder" }).click();
    await expect(b.getByRole("button", { name: "Remove bookmark", exact: true })).toBeVisible();
    await b.getByRole("combobox").click();
    await b.getByRole("option", { name: "Workspace:" }).click();
    await a.getByRole("button", { name: "folder", exact: true }).dblclick();
    await a.getByRole("button", { name: "Bookmark current folder" }).click();
    await expect(a.getByRole("button", { name: "Remove bookmark", exact: true })).toBeVisible();
    await a.getByLabel("Mark nested.txt").click();
    await page.keyboard.press("Control+\\");
    const menu = a.getByRole("region", { name: "Bookmarks" });
    await menu.getByRole("button", { name: "Rename bookmark" }).last().click();
    await menu.getByLabel("Bookmark name").fill("Inbox");
    await page.keyboard.press("Enter");
    await expect(menu.getByText("Inbox")).toBeVisible();
    await menu.getByRole("button", { name: "Pin", exact: true }).last().click();
    await expect(menu.locator(".jump").first()).toContainText("Inbox");
    await menu.getByLabel("Find bookmark").fill("arch");
    await page.keyboard.press("Shift+Enter");
    await expect(b.getByRole("combobox")).toHaveText("Archive:");
    await expect(a.getByLabel("Mark nested.txt")).toHaveAttribute("aria-pressed", "true");
    await expect(a.getByLabel("Files A")).toBeFocused();
    await page.reload();
    await b.getByRole("button", { name: /^Bookmarks/ }).click();
    await b.getByText("Inbox").click();
    await expect(b.getByText("nested.txt")).toBeVisible();
    await b.getByRole("button", { name: "Remove bookmark", exact: true }).click();
    await expect(b.getByRole("button", { name: "Bookmark current folder" })).toBeEnabled();
  });

  test("a bookmark opened in one mobile tab becomes the destination for the other", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await page.goto("/");
    await page.getByRole("button", { name: "folder", exact: true }).click();
    await page.getByRole("button", { name: "Bookmark current folder" }).click();
    await page.getByRole("button", { name: "Parent directory (Backspace)" }).click();
    await page.getByLabel("Mark one.txt").click();
    await page.getByText("B · Archive:").click();
    await page.getByRole("button", { name: /^Bookmarks/ }).click();
    await page.locator(".jump").click();
    await page.getByText("A · Workspace:").click();
    await page.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(page.getByRole("dialog")).toContainText("Workspace:one.txt");
    await expect(page.getByRole("dialog")).toContainText("To · Workspace:folder/");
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
  await expect(page.locator(".active").getByRole("combobox")).toHaveText("Archive:");
  await page.getByText("one.txt").dragTo(page.getByLabel("Files B"));
  await expect(dialog).toContainText("2 selected");
  const request = page.waitForRequest("**/api/transfer");
  await page.getByText("Confirm Copy").click();
  const body = (await request).postDataJSON();
  expect(body.destination).toEqual({ remote: "Archive", path: "" });
  expect(body.sources.map((s: { path: string }) => s.path)).toEqual(["one.txt", "two.txt"]);
});

test("mobile acts only on what is ticked in the visible pane and targets the other one", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("/");
  await expect(page.locator(".pane")).toHaveCount(1);
  const action = (name: string) => page.locator(".keys").getByRole("button", { name, exact: true });
  const enabled = async (names: string[]) => {
    for (const name of ["Rename", "Copy", "Move", "Delete"]) await expect(action(name)).toBeEnabled({ enabled: names.includes(name) });
  };
  await expect(page.getByLabel("Mark one.txt")).toBeVisible();
  await enabled([]);
  await page.getByLabel("Mark one.txt").click();
  await enabled(["Rename", "Copy", "Move", "Delete"]);
  await page.getByLabel("Mark two.txt").click();
  await enabled(["Copy", "Move", "Delete"]);
  await page.getByText("B · Archive:").click();
  await enabled([]);
  await page.getByText("A · Workspace:").click();
  await action("Move").click();
  const dialog = page.getByRole("dialog");
  const slider = dialog.getByRole("slider", { name: "Files at once" });
  await expect(slider).toHaveValue(String(defaults.transfers));
  const overwriteBox = await dialog.getByRole("switch", { name: "Overwrite existing files" }).boundingBox();
  expect((await slider.boundingBox())!.x).toBeGreaterThan(overwriteBox!.x + overwriteBox!.width);
  expect(await dialog.locator(".body").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const request = page.waitForRequest("**/api/transfer");
  await page.getByText("Confirm Move").click();
  const body = (await request).postDataJSON();
  expect(body.action).toBe("move");
  expect(body.destination).toEqual({ remote: "Archive", path: "" });
  expect(body.sources.map((s: { path: string }) => s.path)).toEqual(["one.txt", "two.txt"]);
  await enabled([]);
});

test("clear history requires confirmation and excludes active and newly finished transfers", async ({ page }) => {
  const source = { remote: "Workspace", path: "one.txt", dir: false };
  const job = { source, action: "copy", created: Date.now(), errors: [] };
  let jobs = ["done", "failed", "running", "queued"].map(state => ({ ...job, id: state, state }));
  const requests: string[][] = [];
  await mockJobs(page, () => jobs);
  await page.route("**/api/jobs/clear", route => {
    const { ids } = route.request().postDataJSON();
    requests.push(ids);
    jobs = jobs.filter(j => !ids.includes(j.id));
    return route.fulfill({ json: true });
  });
  await page.goto("/");
  await page.getByText("History (4)").click();
  await page.getByRole("button", { name: "Clear history" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Clear history" }).click();
  jobs.push({ ...job, id: "late", state: "failed" });
  await expect(page.locator(".monitor")).toContainText("2 failed");
  await page.getByRole("button", { name: "Confirm clear" }).click();
  await expect(page.locator(".monitor")).toContainText("History (3)");
  expect(requests).toEqual([["done", "failed"]]);
  await expect(page.locator(".monitor")).toContainText("1 queued");
  await expect(page.locator(".monitor")).toContainText("1 failed");
});

test("EVA filename tips appear only for clipped explorer labels at the current pane width", async ({ page }) => {
  const filename = "Project report 2026 - final revision.pdf";
  await page.route("**/api/list", route => {
    const { remote } = route.request().postDataJSON();
    return route.fulfill({ json: [filename, "short.txt"].map(name => ({
      remote, path: name, name, dir: false, size: 4, modified: "",
    })) });
  });
  await page.setViewportSize({ width: 880, height: 740 });
  await page.goto("/");
  const pane = page.getByRole("region", { name: "Pane A" });
  const file = pane.getByRole("button", { name: filename, exact: true });
  const tooltip = page.getByRole("tooltip");
  await expect(file).not.toHaveAttribute("title");
  await file.hover();
  await expect(tooltip).toHaveText(filename);
  await expect(tooltip).toBeInViewport({ ratio: 1 });
  await pane.getByRole("button", { name: "short.txt", exact: true }).hover();
  await expect(tooltip).toBeHidden();
  await page.setViewportSize({ width: 1700, height: 740 });
  await file.hover();
  await page.waitForTimeout(450);
  await expect(tooltip).toBeHidden();
});

test("the transfer monitor puts the status, the route and the button side by side", async ({ page }) => {
  const path = `incoming/${"long-filename-".repeat(16)}.zip`;
  const source = { remote: "Workspace", path, dir: false };
  const job = { id: "long", state: "running", action: "copy", source,
    target: { ...source, remote: "Archive" }, created: Date.now(), errors: [] };
  await mockJobs(page, () => [job]);
  await page.goto("/");
  const monitor = page.locator(".monitor");
  const route = monitor.locator(".job-route");
  for (const width of [1395, 360]) {
    await page.setViewportSize({ width, height: 740 });
    await expect(route.locator(".path-line")).toHaveCount(width > 800 ? 2 : 1);
    await expect(route.locator(".leaf[data-clipped]").first()).toBeVisible();
    expect(await monitor.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
    const [state, action, paths, stop] = await Promise.all([".job-status b", ".job-status span", ".job-route", ".job-side button"]
      .map(part => monitor.locator(part).evaluate(el => el.getBoundingClientRect().toJSON() as DOMRect)));
    expect(action.left).toBe(state.left);
    expect(action.top).toBeGreaterThanOrEqual(state.bottom);
    expect(paths.left).toBeGreaterThan(Math.max(state.right, action.right));
    expect(stop.left).toBeGreaterThan(paths.right);
    expect(Math.abs(stop.top + stop.bottom - paths.top - paths.bottom)).toBeLessThan(3);
    await expect(monitor.getByRole("progressbar")).toBeInViewport({ ratio: 1 });
    if (width > 800) await expect(monitor.locator("time")).toBeInViewport({ ratio: 1 });
    await route.hover();
    const tooltip = page.getByRole("tooltip");
    await expect(tooltip).toHaveText(`COPY Workspace:${path} → Archive:${path}`);
    await expect(tooltip).toBeInViewport({ ratio: 1 });
    expect(await tooltip.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.mouse.move(0, 0);
    await expect(tooltip).toBeHidden();
  }
  await route.click();
  await expect(page.getByRole("dialog", { name: "History" })).toBeVisible();
});

test("live transfer stats wrap only between items and hide dividers at line starts", async ({ page }) => {
  const stats = { bytes: 123.4 * 1024 ** 2, totalBytes: 476.8 * 1024 ** 2, transfers: 10, totalTransfers: 25,
    speed: 976.6 * 1024, eta: 4000, transferring: [{ name: "a", size: 1, bytes: 0 }] };
  await mockJobs(page, () => [{ id: "live", state: "running", action: "copy", created: Date.now(), errors: [], stats,
    source: { remote: "Workspace", path: "one.txt", dir: false } }]);
  await page.goto("/");
  const line = page.locator(".monitor .live-stats");
  await expect(line).toContainText("123.4 MiB / 476.8 MiB · 10/25 files · 1 active · 976.6 KiB/s · ETA");
  for (const width of [1395, 360, 280]) {
    await page.setViewportSize({ width, height: 740 });
    const { rows, broken, misplaced } = await line.evaluate(el => {
      const edge = el.parentElement!.querySelector(".job-head")!.getBoundingClientRect().left;
      const range = document.createRange();
      let top = -1, rows = 0, broken = 0, misplaced = 0;
      for (const item of el.children) {
        const box = item.getBoundingClientRect();
        range.selectNodeContents(item);
        if (new Set(Array.from(range.getClientRects(), r => r.top)).size > 1) broken++;
        if (box.top === top) continue;
        top = box.top;
        rows++;
        // The value itself, after any " · ", must line up with the row above.
        const value = item.lastChild!;
        range.selectNodeContents(value);
        if (Math.abs(range.getBoundingClientRect().left - edge) > 1) misplaced++;
      }
      return { rows, broken, misplaced };
    });
    expect({ broken, misplaced }).toEqual({ broken: 0, misplaced: 0 });
    if (width > 800) expect(rows).toBe(1);
    else expect(rows).toBeGreaterThan(1);
  }
});

test("dialogs open without a focus ring on the close button but keep it for the keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Mark one.txt")).toBeVisible();
  const close = page.getByRole("button", { name: "Close (Esc)" });
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("F10");
    await expect(page.getByRole("dialog")).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCSS("outline-style", "none");
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
    await expect(close).toHaveCSS("outline-style", "solid");
    await expect(close).toHaveCSS("outline-offset", "-5px");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  await page.keyboard.press("F7");
  await expect(page.getByLabel("Name", { exact: true })).toBeFocused();
});

test("the monitor header combines the running jobs and fits on phones in every theme", async ({ page }) => {
  let theme = "original";
  await page.route("**/api/config", route => {
    const values = { ...defaults, theme };
    return route.fulfill({ json: { values, file: values, environment: {} } });
  });
  const make = (id: string, state: string, stats?: object) => ({ id, state, action: "copy", created: 1, errors: [], stats,
    source: { remote: "Workspace", path: id, dir: true } });
  const stats = (bytes: number, totalBytes: number, eta: number | null) =>
    ({ bytes, totalBytes, eta, transfers: 0, totalTransfers: 1, speed: 1 });
  let jobs = [make("scanning", "running"), make("unknown", "running", stats(50, -1, null)),
    make("large", "running", stats(100, 900, 86399)), make("small", "running", stats(90, 100, 5)),
    ...Array.from({ length: 12 }, (_, i) => make(`q${i}`, "queued")),
    ...Array.from({ length: 12 }, (_, i) => make(`f${i}`, "failed"))];
  await mockJobs(page, () => jobs);
  const header = page.locator(".monitor-bar");
  for (theme of ["original", "modern", "mono"]) for (const width of [1395, 360]) {
    await page.setViewportSize({ width, height: 740 });
    await page.goto("/");
    await expect(header.locator(".overall")).toHaveText("19% · ETA 23h 59m");
    await page.evaluate(() => document.fonts.ready);
    const edges = await header.evaluate(el => {
      const items = Array.from(el.children, item => item.getBoundingClientRect()).filter(box => box.width);
      const text = Array.from(el.children).filter(item => item.getBoundingClientRect().width);
      return { gap: el.getBoundingClientRect().right - items.at(-1)!.right,
        clear: items.every((box, i) => !i || box.left >= items[i - 1].right),
        lines: text.every(item => item.scrollWidth <= item.clientWidth && getComputedStyle(item).whiteSpace === "nowrap") };
    });
    expect(edges.clear && edges.lines, `${theme} ${width}`).toBe(true);
    expect(edges.gap, `${theme} ${width}`).toBeGreaterThanOrEqual(8);
  }
  jobs = jobs.filter(job => job.id !== "small");
  await expect(header.locator(".overall")).toHaveText("11% · ETA 23h 59m");
  jobs = jobs.filter(job => job.state !== "running");
  await expect(header.locator(".overall")).toHaveCount(0);
});

test.describe("History rows", () => {
  const parents = "media/" + "nested-folder/".repeat(15);
  const long = parents + "long-name-".repeat(20) + ".zip";
  const make = (id: string, path: string, rest = {}) => ({ id, state: "done", action: "copy", created: Date.now(), errors: [],
    source: { remote: "Workspace", path, dir: false }, target: { remote: "Archive", path },
    stats: { bytes: 5e8, totalBytes: 9e8, transfers: 1, totalTransfers: 3 }, ...rest });
  const jobs = [
    make("long", long), make("deep", parents + "a.txt"), make("short", "c.txt"),
    make("failed", long, { state: "failed", errors: ["broken"] }),
    make("renamed", "x/old.txt", { action: "rename", target: { remote: "Workspace", path: "x/new.txt" } }),
  ];
  const box = (item: Locator) => item.evaluate(el => el.getBoundingClientRect().toJSON() as DOMRect);

  async function openHistory(page: Page) {
    await mockJobs(page, () => jobs);
    await page.goto("/");
    await page.locator(".monitor-bar").click();
    const rows = page.getByRole("dialog").locator("article");
    await expect(rows).toHaveCount(jobs.length);
    return rows;
  }

  async function expectLayout(rows: Locator) {
    for (const row of await rows.all()) {
      const [status, time, route] = await Promise.all([".job-status", ".job-status time", ".job-route"].map(s => box(row.locator(s))));
      expect(time.right).toBeCloseTo(status.right, 0);
      expect(route.top).toBeGreaterThanOrEqual(status.bottom);
      for (const button of await row.locator(".job-side button").all()) {
        const side = await box(button);
        expect(side.left).toBeGreaterThanOrEqual(route.right);
        expect(Math.abs(side.top + side.bottom - route.top - route.bottom)).toBeLessThan(3);
      }
    }
    expect(await rows.page().getByRole("dialog").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }

  test("desktop fades long paths around the leaf name and reveals them in an EVA tooltip", async ({ page }) => {
    const rows = await openHistory(page);
    const clipped = (row: number) => rows.nth(row).locator(".path-line").first().evaluate(line =>
      [".parents", ".leaf"].map(part => line.querySelector(part)!.hasAttribute("data-clipped")));
    await expect.poll(() => clipped(0)).toEqual([true, true]);
    await expect.poll(() => clipped(1)).toEqual([true, false]);
    await expect.poll(() => clipped(2)).toEqual([false, false]);
    await expectLayout(rows);
    for (const line of await rows.nth(3).locator(".path-line").all()) {
      const from = (await box(line.locator(".place").last())).right;
      const start = ((await box(line.locator(".leaf"))).left - from) / ((await box(line)).right - from);
      expect(start).toBeGreaterThan(.1);
      expect(start).toBeLessThanOrEqual(.5);
    }
    await expect(rows.locator("[title]")).toHaveCount(0);
    const tooltip = page.locator('[role="tooltip"][data-open]');
    await rows.nth(0).locator(".job-route").hover();
    await expect(tooltip).toHaveText(`COPY Workspace:${long} → Archive:${long}`);
    // Only the top layer shows above a modal dialog.
    expect(await tooltip.evaluate(el => el.matches(":popover-open") || !!el.closest("dialog"))).toBe(true);
    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
    await rows.nth(2).locator(".job-route").hover();
    await page.waitForTimeout(450);
    await expect(tooltip).toHaveCount(0);
  });

  test("narrow screens show the name above the remotes and reveal the path on tap", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
    const page = await context.newPage();
    await mockApi(page);
    const rows = await openHistory(page);
    await expectLayout(rows);
    await expect(rows.nth(0).locator(".remotes")).toHaveText("Workspace → Archive");
    await expect(rows.nth(4).locator(".leaf")).toHaveText("old.txt → new.txt");
    await expect(rows.nth(4).locator(".remotes")).toHaveText("Workspace");
    await expect(rows.nth(3).getByRole("button", { name: "Acknowledge" })).toBeVisible();
    const tooltip = page.locator('[role="tooltip"][data-open]');
    await rows.nth(1).locator(".job-route").tap();
    await expect(tooltip).toHaveText(`COPY Workspace:${parents}a.txt → Archive:${parents}a.txt`);
    await expect(tooltip).toBeInViewport({ ratio: 1 });
    await context.close();
  });

  test("the dialog width follows the setting and can fill the window up to the page margins", async ({ page }) => {
    let historyWidth = 1100;
    await page.route("**/api/config", route => {
      const values = { ...defaults, historyWidth };
      return route.fulfill({ json: { values, file: values, environment: {} } });
    });
    await page.setViewportSize({ width: 1600, height: 800 });
    await openHistory(page);
    const dialog = page.getByRole("dialog");
    expect((await box(dialog)).width).toBe(1100);
    historyWidth = 0;
    await openHistory(page);
    const [full, main] = [await box(dialog), await box(page.locator("main"))];
    expect([full.left, full.right]).toEqual([main.left, main.right]);
  });
});

test("parallel file bars align with the total and expose independent progress and relative paths", async ({ page }) => {
  const source = { remote: "Workspace", path: "backups/" + "project-".repeat(18), dir: true };
  const files = [
    { name: "audio/part.bin", size: 100, bytes: 25, state: "active" },
    { name: "extra.txt", size: 100, bytes: 0, state: "pending" },
    { name: "video/part.bin", size: 300, bytes: 225, state: "active" },
  ];
  const stats = { bytes: 250, totalBytes: 500, transfers: 0, totalTransfers: 3, speed: 10, eta: 25,
    files, transferring: [files[0], files[2]] };
  const job = { id: "batch", source, state: "running", action: "copy", created: Date.now(), stats, errors: [] };
  await mockJobs(page, () => [job]);
  await page.goto("/");
  const monitor = page.locator(".monitor");
  const total = monitor.getByRole("progressbar", { name: "Transfer progress" });
  const audio = monitor.getByRole("progressbar", { name: "audio/part.bin" });
  const extra = monitor.getByRole("progressbar", { name: "extra.txt" });
  const video = monitor.getByRole("progressbar", { name: "video/part.bin" });
  const tip = page.locator('[role="tooltip"][data-open]');
  await expect(total).toHaveAttribute("aria-valuenow", "50");
  await expect(audio).toHaveAttribute("aria-valuenow", "25");
  await expect(extra).toHaveAttribute("aria-valuenow", "0");
  await expect(video).toHaveAttribute("aria-valuenow", "75");
  await expect(monitor).toContainText("0/3 files · 2 active");
  for (const width of [1395, 360]) {
    await page.setViewportSize({ width, height: 740 });
    const [overall, small, pending, large] = await monitor.locator(".eu-prog-track").evaluateAll(tracks =>
      tracks.map(el => el.getBoundingClientRect().toJSON()));
    expect(small.top).toBeGreaterThan(overall.bottom);
    expect(small.top).toBe(large.top);
    expect(pending.width).toBeCloseTo(small.width, 1);
    expect(small.left).toBeCloseTo(overall.left);
    expect(large.right).toBeCloseTo(overall.right);
    expect(large.width / small.width).toBeCloseTo(3);
    await audio.hover();
    await expect(tip).toContainText("audio/part.bin");
    await extra.hover();
    await expect(tip).toContainText("pending");
    await video.hover();
    await expect(tip).toContainText("video/part.bin");
    await expect(tip).not.toContainText(source.path);
    await page.mouse.move(0, 0);
    await expect(tip).toHaveCount(0);
  }
  const widths = () => monitor.locator(".file-progress button").evaluateAll(els =>
    els.map(el => el.getBoundingClientRect().width));
  const before = await widths();
  Object.assign(files[0], { bytes: 100, state: "done" });
  Object.assign(files[1], { bytes: 25, state: "active" });
  Object.assign(stats, { bytes: 350, transfers: 1, transferring: files.slice(1) });
  await expect(total).toHaveAttribute("aria-valuenow", "70");
  await expect(audio).toHaveAttribute("aria-valuenow", "100");
  await expect(extra).toHaveAttribute("aria-valuenow", "25");
  expect(await widths()).toEqual(before);
  await audio.hover();
  await expect(tip).toContainText("done");
  await monitor.getByText(/1\/3 files · 2 active/).click();
  const history = page.getByRole("dialog");
  await expect(history.getByRole("progressbar")).toHaveCount(4);
  await expect(history.getByRole("progressbar", { name: "audio/part.bin" })).toHaveAttribute("aria-valuenow", "100");
});

test("a full row of active transfers fits on mobile even with unknown and tiny sizes", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const transferring = Array.from({ length: 64 }, (_, i) => ({
    name: `file-${i}`, size: i === 0 ? -1 : i === 1 ? 1e10 : 1, bytes: 0,
  }));
  const job = { id: "full", state: "running", action: "copy", created: Date.now(), errors: [],
    source: { remote: "Workspace", path: "folder", dir: true },
    stats: { bytes: 0, totalBytes: 1e10, transfers: 0, totalTransfers: 64, speed: 0, eta: null, transferring } };
  await mockJobs(page, () => [job]);
  await page.goto("/");
  const row = page.locator(".monitor .file-progress");
  await expect(row.getByRole("progressbar")).toHaveCount(64);
  const unknown = row.getByRole("progressbar", { name: "file-0", exact: true });
  await expect(unknown).not.toHaveAttribute("aria-valuenow");
  expect(await row.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await row.getByRole("progressbar").evaluateAll(bars => bars.every(bar => bar.clientWidth > 0))).toBe(true);
});

test("a large manifest stays proportional between waves of active files", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const files = Array.from({ length: 1000 }, (_, i) => ({
    name: `file-${i}`, size: i ? 1 : 1e9, bytes: i ? 0 : 1e9, state: i ? "pending" : "done",
  }));
  const job = { id: "many", state: "running", action: "copy", created: Date.now(), errors: [],
    source: { remote: "Workspace", path: "folder", dir: true },
    stats: { bytes: 1e9, totalBytes: 1e9 + 999, transfers: 1, totalTransfers: 1000, speed: 0, eta: null, files } };
  await mockJobs(page, () => [job]);
  await page.goto("/");
  const row = page.locator(".monitor .file-progress");
  await expect(row.locator(".eu-prog-track")).toHaveCount(1000);
  expect(await row.evaluate(el => el.scrollWidth)).toBe(await row.evaluate(el => el.clientWidth));
  expect(await row.evaluate(el => el.querySelector("button")!.clientWidth / el.clientWidth)).toBeGreaterThan(.98);
});

test("file bars form one strip whose widths follow file sizes alone", async ({ page }) => {
  const sizes = [600, 1, 300, 1, 1, 100];
  const files = sizes.map((size, i) => ({ name: `file-${i}`, size, bytes: 0, state: "pending" }));
  const job = { id: "strip", state: "running", action: "copy", created: Date.now(), errors: [],
    source: { remote: "Workspace", path: "folder", dir: true },
    stats: { bytes: 0, totalBytes: 1003, transfers: 0, totalTransfers: 6, speed: 0, eta: null, files } };
  await mockJobs(page, () => [job]);
  await page.goto("/");
  const segments = page.locator(".monitor .file-progress button");
  await expect(segments).toHaveCount(sizes.length);
  const boxes = await segments.evaluateAll(els => els.map(el => el.getBoundingClientRect().toJSON()));
  boxes.slice(1).forEach((box, i) => expect(box.left).toBeCloseTo(boxes[i].right, 1));
  const total = boxes.reduce((sum, box) => sum + box.width, 0);
  boxes.forEach((box, i) => expect(box.width / total).toBeCloseTo(sizes[i] / 1003, 3));
  for (const track of await segments.locator(".eu-prog-track").all()) await expect(track).toHaveCSS("border-top-width", "0px");
});

test("transfer ETA includes each relevant unit and omits unknown estimates", async ({ page }) => {
  const estimates = [null, 60, 2972, 3600, 3661, 86400, 183845, 59];
  const jobs = estimates.map((eta, i) => ({
    id: String(i), state: "running", action: "copy", created: Date.now(), errors: [],
    source: { remote: "Workspace", path: "file.txt", dir: false },
    stats: { bytes: 1, totalBytes: 100, transfers: 0, totalTransfers: 1, speed: 1, eta },
  }));
  await mockJobs(page, () => jobs);
  await page.goto("/");
  await expect(page.locator(".monitor .readout").first()).toContainText("ETA 59s");
  await page.locator(".monitor").click();
  const readouts = page.getByRole("dialog").locator(".readout");
  await expect(readouts).toHaveCount(estimates.length);
  expect((await readouts.allTextContents()).map(text => text.split("ETA ")[1])).toEqual([
    undefined, "1m 0s", "49m 32s", "1h 0m 0s", "1h 1m 1s", "1d 0h 0m 0s", "2d 3h 4m 5s", "59s",
  ]);
});

test("running progress and unreviewed failure remain visible together", async ({ page }) => {
  const source = { remote: "Workspace", path: "folder", dir: true };
  const target = { ...source, remote: "Archive" };
  const failed = { id: "last", state: "failed", source, target, action: "copy",
    created: Date.now() - 7200000, errors: ["Existing file differs: one.txt", "Failed: two.txt"] };
  const running = { ...failed, id: "now", state: "running", errors: [],
    stats: { bytes: 10, totalBytes: 100, transfers: 1, totalTransfers: 4, speed: 10, eta: 9 } };
  await mockJobs(page, () => [running, failed]);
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

test("stop asks for confirmation from the monitor and stopped jobs offer retry", async ({ page }) => {
  const job = { id: "now", state: "running", action: "copy", created: Date.now(), errors: [],
    source: { remote: "Workspace", path: "one.txt", dir: false }, target: { remote: "Archive", path: "one.txt" } };
  let current: object = job;
  let stops = 0;
  await mockJobs(page, () => [current]);
  await page.route("**/api/jobs/now/stop", route => {
    stops++;
    current = { ...job, stopping: true };
    return route.fulfill({ json: true });
  });
  await page.goto("/");
  const stop = page.locator(".monitor").getByRole("button", { name: /^Stop COPY/ });
  await stop.click();
  await expect(page.getByRole("dialog", { name: "Stop" })).toBeVisible();
  await page.getByRole("button", { name: "Keep going" }).click();
  expect(stops).toBe(0);
  await stop.click();
  await page.getByRole("button", { name: "Confirm stop" }).click();
  await expect(page.locator(".monitor .job")).toContainText("stopping");
  await expect(stop).toBeDisabled();
  expect(stops).toBe(1);
  current = { ...job, state: "stopped", finished: Date.now() };
  await expect(page.locator(".monitor .job")).toHaveCount(0);
  await expect(page.locator(".monitor")).toContainText("0 failed");
  await page.getByText("History (1)").click();
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  await expect(page.getByText("Acknowledge")).toHaveCount(0);
});

test("stop all confirms, sends every active job and leaves finished ones alone", async ({ page }) => {
  const job = { action: "copy", created: Date.now(), errors: [],
    source: { remote: "Workspace", path: "one.txt", dir: false } };
  let jobs = ["queued", "queued", "running", "done"].map((state, i) => ({ ...job, id: String(i), state }));
  const requests: string[][] = [];
  await mockJobs(page, () => jobs);
  await page.route("**/api/jobs/stop", route => {
    requests.push(route.request().postDataJSON().ids);
    jobs = jobs.map(j => j.state === "done" ? j : { ...j, state: "stopped" });
    return route.fulfill({ json: true });
  });
  await page.goto("/");
  await page.getByText("History (4)").click();
  await page.getByRole("button", { name: "Stop all (3)" }).click();
  await page.getByRole("button", { name: "Keep going" }).click();
  expect(requests).toEqual([]);
  await page.getByRole("button", { name: "Stop all (3)" }).click();
  await page.getByRole("button", { name: "Confirm stop all" }).click();
  await expect(page.locator(".monitor")).toContainText("0 queued");
  expect(requests).toEqual([["0", "1", "2"]]);
  await page.getByText("History (4)").click();
  await expect(page.getByRole("button", { name: /^Stop all/ })).toHaveCount(0);
});

test("polling merges changed files and loads history only while it is open", async ({ page }) => {
  const file = (name: string, bytes: number, state: string, revision: number) => ({ name, size: 100, bytes, state, revision });
  let files = [file("a", 0, "pending", 1), file("b", 50, "active", 1)];
  const job = () => ({ id: "live", state: "running", action: "copy", created: Date.now(), errors: [],
    source: { remote: "Workspace", path: "folder", dir: true },
    stats: { bytes: 50, totalBytes: 200, transfers: 0, totalTransfers: 2, speed: 1, eta: 1, files } });
  const sent: (string[] | undefined)[] = [];
  let lists = 0;
  await page.route("**/api/jobs", route => { lists++; return route.fulfill({ json: [job()] }); });
  await page.route("**/api/status*", route => {
    const known = new URL(route.request().url()).searchParams.get("known");
    const status = summarize([job() as Job], JSON.parse(known ?? "{}"));
    sent.push(status.files.live?.changed.map(f => f.name));
    return route.fulfill({ json: { revision: 1, ...status } });
  });
  await page.goto("/");
  const bar = (name: string) => page.locator(".monitor").getByRole("progressbar", { name, exact: true });
  await expect(bar("b")).toHaveAttribute("aria-valuenow", "50");
  files = [files[0], file("b", 80, "active", 2)];
  await expect(bar("b")).toHaveAttribute("aria-valuenow", "80");
  await expect(bar("a")).toHaveAttribute("aria-valuenow", "0");
  await expect.poll(() => sent.at(-1)).toEqual([]);
  expect(sent[0]).toEqual(["a", "b"]);
  expect(sent).toContainEqual(["b"]);
  expect(lists).toBe(0);
  await page.getByText("History (1)").click();
  await expect(page.getByRole("dialog").getByRole("progressbar", { name: "b", exact: true })).toHaveAttribute("aria-valuenow", "80");
  const polls = sent.length;
  await expect.poll(() => sent.length).toBeGreaterThan(polls + 1);
  expect(lists).toBe(1);
});

for (const width of [1395, 360]) test(`the monitor scrolls through running jobs one at a time at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 740 });
  const file = { name: "part.bin", size: 100, bytes: 5, state: "active", revision: 1 };
  const make = (id: string, stats?: object) => ({ id, state: "running", action: "copy", created: 1, errors: [], stats,
    source: { remote: "Workspace", path: id, dir: true }, target: { remote: "Archive", path: id } });
  const live = { bytes: 5, totalBytes: 100, transfers: 0, totalTransfers: 1, speed: 1, eta: 1 };
  // Newest first. The middle one has file bars and is the tallest.
  let jobs = [make("third"), make("second", { ...live, files: [file] }), make("first", live)];
  await mockJobs(page, () => jobs);
  await page.goto("/");
  const monitor = page.locator(".monitor");
  const card = (id: string) => monitor.locator(".job").filter({ hasText: id });
  const marks = () => monitor.locator(".position i").evaluateAll(all => all.map(mark => mark.className));
  const height = () => monitor.evaluate(el => el.getBoundingClientRect().height);
  const inView = async (id: string) => {
    await expect(card(id)).toBeInViewport({ ratio: 1 });
    for (const other of jobs) if (other.id !== id) await expect(card(other.id)).not.toBeInViewport();
  };
  await inView("first");
  expect(await marks()).toEqual(["current", "", ""]);
  const full = await height();
  await card("first").hover();
  await page.mouse.wheel(0, 100);
  await inView("second");
  await expect.poll(marks).toEqual(["", "current", ""]);
  expect(await height()).toBe(full);

  jobs = jobs.slice(0, 2);
  await expect(monitor).toContainText("2 running");
  await inView("second");
  await expect.poll(marks).toEqual(["current", ""]);
  jobs = jobs.slice(0, 1);
  await inView("third");
  await expect(monitor.locator(".position")).toHaveCount(0);
  jobs = [];
  await expect(monitor).toContainText("Idle");
  await expect(monitor.locator(".job")).toHaveCount(0);
  expect(await height()).toBeLessThan(45);
});

test("parallel jobs are counted in the monitor and all stay live in the history", async ({ page }) => {
  const progress = [20, 40];
  const jobs = () => ["newer", "older"].map((id, i) => ({ id, state: "running", action: "copy", created: 1, errors: [],
    source: { remote: "Workspace", path: id, dir: true },
    stats: { bytes: progress[i], totalBytes: 100, transfers: 0, totalTransfers: 1, speed: 1, eta: 1,
      files: [{ name: `${id}.bin`, size: 100, bytes: progress[i], state: "active", revision: progress[i] }] } }));
  await mockJobs(page, jobs);
  await page.goto("/");
  const monitor = page.locator(".monitor");
  await expect(monitor).toContainText("2 running");
  await page.locator(".monitor-bar").click();
  const rows = page.getByRole("dialog").locator("article");
  await expect(rows).toHaveCount(2);
  progress[0] = 70;
  progress[1] = 90;
  for (const [i, id] of ["newer", "older"].entries()) {
    await expect(rows.nth(i).getByRole("progressbar", { name: "Transfer progress" })).toHaveAttribute("aria-valuenow", String(progress[i]));
    await expect(rows.nth(i).getByRole("progressbar", { name: `${id}.bin` })).toHaveAttribute("aria-valuenow", String(progress[i]));
  }
});

test("retry all offers a checklist and acknowledge all clears the flags", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const job = { action: "copy", created: Date.now(), finished: Date.now(), errors: ["broken"] };
  const make = (id: string, state: string, rest = {}) =>
    ({ ...job, id, state, source: { remote: "Workspace", path: `${id}.txt`, dir: false }, ...rest });
  let jobs = [
    make("again", "failed", { retryOf: "old" }), make("halted", "stopped"), make("broken", "failed"),
    make("old", "failed", { acknowledged: true }), make("ignored", "failed", { acknowledged: true }), make("fine", "done"),
  ];
  const requests: Record<string, string[]> = {};
  await mockJobs(page, () => jobs);
  for (const action of ["retry", "ack"]) await page.route(`**/api/jobs/${action}`, route => {
    requests[action] = route.request().postDataJSON().ids;
    if (action === "ack") jobs = jobs.map(j => ({ ...j, acknowledged: true }));
    return route.fulfill({ json: true });
  });
  await page.goto("/");
  await page.locator(".monitor-bar").click();
  await page.getByRole("button", { name: "Retry all (3)" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("checkbox")).toHaveCount(3);
  await dialog.getByLabel(/halted\.txt/).uncheck();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Confirm retry (2)" }).click();
  await expect(dialog).toHaveCount(0);
  expect(requests.retry).toEqual(["again", "broken"]);
  await page.locator(".monitor-bar").click();
  await page.getByRole("button", { name: "Acknowledge all (2)" }).click();
  await expect(page.locator(".monitor")).toContainText("0 failed");
  expect(requests.ack).toEqual(["again", "broken"]);
  await expect(page.getByRole("button", { name: /^Acknowledge all/ })).toHaveCount(0);
});

for (const initial of [false, true]) test(`the transfer dialog overrides concurrency and overwrite (default ${initial}) for this transfer only`, async ({ page }) => {
  const action = initial ? "move" : "copy";
  const shortcut = initial ? "F6" : "F5";
  const confirm = initial ? "Confirm Move" : "Confirm Copy";
  let effective = !initial;
  const defaultTransfers = initial ? 12 : 3;
  let effectiveTransfers = defaults.transfers;
  await page.route("**/api/config", route => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: {
      values: { ...defaults, overwrite: effective, transfers: effectiveTransfers }, file: defaults, environment: {},
    } });
  });
  const held = Promise.withResolvers<void>();
  const firstHandled = Promise.withResolvers<void>();
  const paths = Array.from({ length: 22 }, (_, i) => `folder/clash-${i}.txt`);
  const requests: unknown[] = [];
  await page.route("**/api/preflight", async route => {
    const body = route.request().postDataJSON();
    requests.push(body);
    if (requests.length === 1) {
      await held.promise;
      try {
        await route.fulfill({ status: 500, json: { error: "stale preflight" } });
      } finally {
        firstHandled.resolve();
      }
      return;
    }
    const conflictPaths = body.overwrite === initial ? [] : paths;
    await route.fulfill({ json: { files: 1200, bytes: 3 * 1024 ** 3, unknownSizes: 0, same: 5,
      conflicts: conflictPaths.length, conflictPaths, examples: conflictPaths.slice(0, 20), missing: [], overwrite: body.overwrite } });
  });
  await page.goto("/");
  await expect(page.getByLabel("Mark one.txt")).toBeVisible();
  effective = initial; // A shared setting may have changed since the app loaded.
  effectiveTransfers = defaultTransfers;
  await page.keyboard.press(shortcut);
  const dialog = page.getByRole("dialog");
  const toggle = dialog.getByRole("switch", { name: "Overwrite existing files" });
  const slider = dialog.getByRole("slider", { name: "Files at once" });
  const checking = dialog.getByRole("progressbar", { name: "Checking both sides" });
  const list = dialog.getByRole("list", { name: "Conflicting paths", includeHidden: true });
  const warning = (overwrite: boolean) => overwrite ? "Existing files may be overwritten." : "Existing files are protected against changes.";
  await expect(toggle).toHaveAttribute("aria-checked", String(initial));
  await expect(dialog).toContainText(warning(initial));
  await expect(checking).toBeVisible();
  await expect(checking).not.toHaveAttribute("aria-valuenow");
  await expect(list).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: confirm })).toBeEnabled();
  await expect.poll(() => requests.length).toBe(1);
  await expect(slider).toHaveValue(String(defaultTransfers));
  await slider.press(initial ? "ArrowLeft" : "ArrowRight");
  const chosenTransfers = defaultTransfers + (initial ? -1 : 1);
  await expect(slider).toHaveValue(String(chosenTransfers));
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", String(!initial));
  await expect(dialog).toContainText(warning(!initial));
  await expect(dialog).toContainText(`1,200 files to ${action} · 3.0 GiB`);
  await expect(checking).toHaveCount(0);
  await expect(dialog).toContainText("5 identical files already there");
  await dialog.getByText(`22 existing files will be ${initial ? "kept and reported as failed" : "replaced"}`).click();
  await expect(list.getByRole("listitem")).toHaveText(paths);
  held.resolve();
  await firstHandled.promise;
  await expect(dialog).not.toContainText("stale preflight");
  await expect(list.getByRole("listitem")).toHaveText(paths);

  const request = page.waitForRequest("**/api/transfer");
  await dialog.getByRole("button", { name: confirm }).click();
  const submitted = (await request).postDataJSON();
  expect(submitted).toMatchObject({
    action, destination: { remote: "Archive", path: "" }, overwrite: !initial, transfers: chosenTransfers,
  });
  const { action: sentAction, sources, destination } = submitted;
  const preflight = { action: sentAction, sources, destination };
  expect(requests).toEqual([{ ...preflight, overwrite: initial }, { ...preflight, overwrite: !initial }]);
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press(shortcut);
  await expect(toggle).toHaveAttribute("aria-checked", String(initial));
  await expect(slider).toHaveValue(String(defaultTransfers));
  await expect(dialog).toContainText(`1,200 files to ${action}`);
  await expect(list).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("F8");
  await expect(dialog.getByRole("button", { name: "Confirm Delete" })).toBeVisible();
  await expect(toggle).toHaveCount(0);
  await expect(slider).toHaveCount(0);
});

test("a failed transfer preflight does not claim there are no replacements or block confirmation", async ({ page }) => {
  await page.route("**/api/config", route => route.fulfill({ json: {
    values: { ...defaults, overwrite: true }, file: defaults, environment: { overwrite: "RCMD_OVERWRITE" },
  } }));
  await page.route("**/api/preflight", route => route.fulfill({ status: 500, json: { error: "remote is down" } }));
  await page.goto("/");
  await expect(page.getByLabel("Mark one.txt")).toBeVisible();
  await page.keyboard.press("F5");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Could not check ahead: Error: remote is down");
  await expect(dialog).toContainText("Existing files may be overwritten.");
  await expect(dialog.getByRole("list", { name: "Conflicting paths", includeHidden: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Confirm Copy" })).toBeEnabled();
});

for (const width of [1395, 390]) test(`a large folder renders few rows but navigates as a whole at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 740 });
  await page.route("**/api/list", route => {
    const { remote, path } = route.request().postDataJSON();
    const names = path ? ["inside.txt"] : Array.from({ length: 5000 }, (_, i) => `item-${i}`);
    return route.fulfill({ json: names.map((name, i) => ({
      remote, path: path ? `${path}/${name}` : name, name, dir: !path && i < 3000, size: 1, modified: "",
    })) });
  });
  await page.goto("/");
  const pane = page.getByRole("region", { name: "Pane A" });
  const list = pane.getByLabel("Files A");
  const row = (name: string) => pane.locator(".file").filter({ has: page.getByRole("button", { name, exact: true }) });
  await expect(row("item-0")).toBeInViewport();
  expect(await pane.locator(".file").count()).toBeLessThan(120);
  await page.keyboard.press("End");
  await expect(row("item-4999")).toBeInViewport({ ratio: .95 });
  await expect(row("item-4999")).toHaveClass(/cursor/);
  expect(await list.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
  await page.keyboard.press("Home");
  await expect(row("item-0")).toBeInViewport({ ratio: .95 });

  // Put the middle row at the top, open it, and come back to it.
  await list.evaluate(el => { el.scrollTop = el.scrollHeight / 2; });
  await expect(row("item-2500")).toBeInViewport();
  expect(await pane.locator(".file").count()).toBeLessThan(120);
  if (width > 800) {
    await list.evaluate(el => { el.scrollTop = 0; });
    await row("item-0").getByRole("button", { name: "item-0", exact: true }).click();
    await list.evaluate(el => { el.scrollTop = el.scrollHeight / 2; });
    await row("item-2505").getByRole("button", { name: "item-2505", exact: true }).click({ modifiers: ["Shift"] });
    await expect(pane.locator(".summary")).toContainText("2506 marked");
    await row("item-2505").getByRole("button", { name: "item-2505", exact: true }).dblclick();
  } else await row("item-2505").getByRole("button", { name: "item-2505", exact: true }).click();
  await expect(row("inside.txt")).toBeVisible();
  await page.keyboard.press("Backspace");
  await expect(row("item-2505")).toHaveClass(/cursor/);
  await expect(row("item-2505")).toBeInViewport({ ratio: .95 });

  const position = await list.evaluate(el => el.scrollTop);
  expect(position).toBeGreaterThan(10000);
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem("rcommander.explorer.v1") ?? "null")?.left.scrollTop)).toBe(position);
  await page.reload();
  await expect(row("item-2505")).toBeInViewport({ ratio: .95 });
  expect(await list.evaluate(el => el.scrollTop)).toBe(position);

  await pane.getByLabel("Filter A").fill("item-499");
  await expect(row("item-499")).toBeInViewport();
  await expect(pane.locator(".file")).toHaveCount(11);
});

test("Home and End scroll back when the cursor is already there", async ({ page }) => {
  await page.route("**/api/list", route => {
    const { remote, path } = route.request().postDataJSON();
    return route.fulfill({ json: Array.from({ length: 200 }, (_, i) => ({
      remote, path: `${path ? `${path}/` : ""}item-${i}`, name: `item-${i}`, dir: !path, size: 1, modified: "",
    })) });
  });
  await page.goto("/");
  const pane = page.getByRole("region", { name: "Pane A" });
  const list = pane.getByLabel("Files A");
  await pane.getByRole("button", { name: "item-0", exact: true }).dblclick();
  await expect(pane.locator(".parent")).toBeInViewport();
  const top = () => list.evaluate(el => el.scrollTop);
  await list.evaluate(el => { el.scrollTop = 2000; });
  await page.keyboard.press("Home");
  await expect.poll(top).toBe(0);
  await page.keyboard.press("End");
  await expect.poll(top).toBeGreaterThan(2000);
  const end = await top();
  await list.evaluate(el => { el.scrollTop = 0; });
  await page.keyboard.press("End");
  await expect.poll(top).toBe(end);
});

test("dragging an unmarked item selects it instead of the previous marks", async ({ page }) => {
  await page.goto("/");
  const a = page.getByRole("region", { name: "Pane A" });
  await a.getByLabel("Mark one.txt").click();
  await a.getByRole("button", { name: "two.txt", exact: true }).dragTo(page.getByLabel("Files B"));
  const dialog = page.getByRole("dialog", { name: "Copy" });
  await expect(dialog).toContainText("Workspace:two.txt");
  await expect(dialog).not.toContainText("Workspace:one.txt");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(a.getByLabel("Mark two.txt")).toHaveAttribute("aria-pressed", "true");
  await expect(a.getByLabel("Mark one.txt")).toHaveAttribute("aria-pressed", "false");
  await expect(a.locator(".cursor")).toContainText("two.txt");
});

test("settings use the environment first and tell how to set each option there", async ({ page }) => {
  const file = { ...defaults, historyWidth: 5000 };
  let saved: unknown;
  await page.route("**/api/config", route => {
    if (route.request().method() === "PUT") saved = route.request().postDataJSON();
    return route.fulfill({ json: { values: { ...file, retries: 7 }, file, environment: { retries: "7" } } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings (F9)" }).click();
  const dialog = page.getByRole("dialog");
  const retries = dialog.getByRole("slider", { name: "Low-level retries" });
  await expect(retries).toBeDisabled();
  await expect(retries).toHaveValue("7");
  await expect(dialog).toContainText("Set by RCMD_RETRIES");
  await dialog.getByRole("switch", { name: "Overwrite files" }).click();
  await dialog.getByRole("radio", { name: "Compact" }).click();
  await dialog.getByRole("slider", { name: "Files per transfer" }).press("ArrowRight");
  await dialog.getByRole("combobox", { name: "Pane A starts at" }).click();
  await page.getByRole("option", { name: "Archive" }).click();
  for (const [name, variable] of [["Files per transfer", "RCMD_TRANSFERS=5"], ["Overwrite files", "RCMD_OVERWRITE=true"],
    ["Pane A starts at", "RCMD_LEFT_REMOTE=Archive"], ["Low-level retries", "RCMD_RETRIES=7"]]) {
    await dialog.getByRole("button", { name }).hover();
    await expect(page.getByRole("tooltip")).toContainText(variable);
  }
  await dialog.getByRole("button", { name: "Save YAML" }).click();
  await expect(dialog).toHaveCount(0);
  expect(saved).toEqual({ file: { ...file, overwrite: true, density: "compact", transfers: 5, leftRemote: "Archive" } });
});

test("the history width slider ends at full width and startup remotes can return to automatic", async ({ page }) => {
  const file = { ...defaults, leftRemote: "Archive" };
  let saved: unknown;
  await page.route("**/api/config", route => {
    if (route.request().method() === "PUT") saved = route.request().postDataJSON();
    return route.fulfill({ json: { values: file, file, environment: {} } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings (F9)" }).click();
  await page.getByRole("slider", { name: "History width" }).press("End");
  await expect(page.getByRole("dialog")).toContainText("Full");
  await page.getByRole("combobox", { name: "Pane A starts at" }).click();
  await page.getByRole("option", { name: "Automatic" }).click();
  await page.getByRole("button", { name: "Save YAML" }).click();
  await expect.poll(() => saved).toEqual({ file: { ...file, historyWidth: 0, leftRemote: "" } });
});

test("filled buttons stay readable under the pointer in every theme", async ({ page }) => {
  let theme = "original";
  await page.route("**/api/config", route => {
    const values = { ...defaults, theme };
    return route.fulfill({ json: { values, file: values, environment: {} } });
  });
  for (theme of ["original", "modern", "mono"]) for (const [key, name] of [["F5", "Confirm Copy"], ["F8", "Confirm Delete"]]) {
    await page.goto("/");
    await expect(page.getByLabel("Mark one.txt")).toBeVisible();
    await page.keyboard.press(key);
    const button = page.getByRole("button", { name });
    await button.hover();
    const contrast = await button.evaluate(el => {
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const luminance = (color: string) => {
        canvas.fillStyle = color;
        canvas.fillRect(0, 0, 1, 1);
        const [r, g, b] = Array.from(canvas.getImageData(0, 0, 1, 1).data.slice(0, 3), v =>
          v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4);
        return .2126 * r + .7152 * g + .0722 * b;
      };
      const { color, backgroundColor } = getComputedStyle(el);
      const [a, b] = [luminance(color), luminance(backgroundColor)];
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    });
    expect(contrast, `${theme} ${name}`).toBeGreaterThan(4.5);
  }
});

test("choosing a remote with the keyboard leaves the file list alone", async ({ page }) => {
  await page.goto("/");
  const pane = page.getByRole("region", { name: "Pane A" });
  await pane.getByLabel("Mark two.txt").click();
  const remote = pane.getByRole("combobox");
  await remote.focus();
  await page.keyboard.press("Enter");
  await expect(pane.getByRole("option", { name: "Archive:" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(pane.getByRole("option")).toHaveCount(0);
  await expect(pane.getByLabel("Mark two.txt")).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(remote).toHaveText("Archive:");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("help links the repository and shows keys only where there is a keyboard", async ({ page }) => {
  await page.goto("/");
  const dialog = page.getByRole("dialog");
  for (const [width, shown, hidden] of [[1395, "Shift+F6", "other tab"], [390, "other tab", "Shift+F6"]] as const) {
    await page.setViewportSize({ width, height: 740 });
    await page.getByRole("button", { name: "Help (F1)" }).click();
    await expect(dialog).toContainText(shown);
    await expect(dialog).not.toContainText(hidden);
    await expect(dialog.getByRole("link")).toHaveAttribute("href", "https://github.com/luxifr/rcommander");
    await page.keyboard.press("Escape");
  }
});

test("appearance settings apply at once and are undone unless saved", async ({ page }) => {
  let file = defaults;
  await page.route("**/api/config", route => {
    if (route.request().method() === "PUT") file = route.request().postDataJSON().file;
    return route.fulfill({ json: { values: file, file, environment: {} } });
  });
  await page.goto("/");
  const shell = page.locator(".eu-shell");
  const dialog = page.getByRole("dialog");
  const accent = () => shell.evaluate(el => (el as HTMLElement).style.getPropertyValue("--eu-accent"));
  const edit = async () => {
    await page.getByRole("button", { name: "Settings (F9)" }).click();
    await dialog.getByRole("radio", { name: "Mono" }).click();
    await dialog.getByRole("radio", { name: "Compact" }).click();
    await dialog.getByRole("textbox", { name: "Accent color" }).fill("#12ab34");
    await dialog.getByRole("textbox", { name: "Accent color" }).fill("#12ab3");
    await expect(shell).toHaveAttribute("data-theme", "mono");
    await expect(shell).toHaveAttribute("data-density", "compact");
    expect(await accent()).toBe("#12ab34");
  };
  // Escape in a filled text field only clears it.
  for (const close of [() => dialog.getByRole("button", { name: "Close (Esc)" }).click(), () => page.mouse.click(5, 5), () => dialog.getByRole("radio", { name: "Mono" }).press("Escape")]) {
    await edit();
    await close();
    await expect(dialog).toHaveCount(0);
    await expect(shell).toHaveAttribute("data-theme", "amber");
    await expect(shell).toHaveAttribute("data-density", "auto");
    expect(await accent()).toBe("");
  }
  await edit();
  await dialog.getByRole("textbox", { name: "Accent color" }).fill("#12ab34");
  await dialog.getByRole("button", { name: "Save YAML" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(shell).toHaveAttribute("data-theme", "mono");
  expect(await accent()).toBe("#12ab34");
});

test("a click outside closes a dialog, but not a drag out of it or a click that closes a list", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings (F9)" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Shared by everyone").hover();
  await page.mouse.down();
  await page.mouse.move(5, 5);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await dialog.locator("h2").click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("combobox", { name: "Pane A starts at" }).click();
  await expect(page.getByRole("option", { name: "Archive" })).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
});

test("open host access raises an alert that can restrict it to the current host", async ({ page }) => {
  let saved = "";
  await page.route("**/api/config", route => {
    const put = route.request().method() === "PUT";
    if (put) saved = route.request().postDataJSON().file.allowedHosts;
    const values = put ? { ...defaults, allowedHosts: saved } : defaults;
    return route.fulfill({ json: { values, file: values, environment: {} } });
  });
  await page.goto("/");
  const alert = page.getByRole("alert").filter({ hasText: "ALL HOSTS ALLOWED" });
  await alert.getByRole("button", { name: "Allow only 127.0.0.1" }).click();
  await expect(alert).toBeHidden();
  expect(saved).toBe("127.0.0.1");
});

test("an empty environment variable explains the alert instead of offering to save", async ({ page }) => {
  await page.route("**/api/config", route => route.fulfill({ json: {
    values: defaults, file: defaults, environment: { allowedHosts: "" },
  } }));
  await page.goto("/");
  const alert = page.getByRole("alert").filter({ hasText: "ALL HOSTS ALLOWED" });
  await expect(alert).toContainText("RCMD_ALLOWED_HOSTS is set but empty");
  await expect(alert.getByRole("button")).toHaveCount(0);
});

test("download saves the file under the cursor and is off for folders", async ({ page }) => {
  await page.route("**/api/download?*", route => route.fulfill({
    body: "content", headers: { "Content-Disposition": "attachment; filename=one.txt" },
  }));
  await page.goto("/");
  const button = page.getByRole("button", { name: /Download$/ });
  const pane = page.getByRole("region", { name: "Pane A" });
  await expect(pane.getByRole("button", { name: "folder", exact: true })).toBeVisible();
  await expect(button).toBeDisabled();
  await pane.getByRole("button", { name: "one.txt", exact: true }).click();
  const [saved] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("F2")]);
  expect(new URL(saved.url()).searchParams.get("path")).toBe("one.txt");
  await expect(button).toBeEnabled();
});

test("upload lists what is already there and sends only what was agreed", async ({ page }) => {
  const sent: string[] = [];
  await page.route("**/api/upload?*", route => {
    sent.push(new URL(route.request().url()).searchParams.get("path")!);
    return route.fulfill({ json: { state: "done" } });
  });
  await page.goto("/");
  const pane = page.getByRole("region", { name: "Pane A" });
  const files = ["one.txt", "folder", "new.txt"].map(name => ({ name, mimeType: "text/plain", buffer: Buffer.from(name) }));
  await pane.locator("input[type=file][multiple]").setInputFiles(files);
  const dialog = page.getByRole("dialog", { name: "Upload" });
  await expect(dialog).toContainText("1 of 3 files to upload");
  await expect(dialog).toContainText("existing files will be skipped");
  await expect(dialog).toContainText("a file and a folder have the same name");
  await dialog.getByRole("switch", { name: "Overwrite existing files" }).click();
  await expect(dialog).toContainText("2 of 3 files to upload");
  await dialog.getByRole("button", { name: "Confirm Upload" }).click();
  await expect.poll(() => sent).toEqual(["one.txt", "new.txt"]);
  await expect(dialog).toBeHidden();
});

test("files dropped on a pane are offered for upload, and a refusal is shown", async ({ page }) => {
  await page.route("**/api/upload?*", route => route.fulfill({ status: 409, json: { error: "Already exists" } }));
  await page.goto("/");
  const pane = page.getByRole("region", { name: "Pane B" });
  await expect(pane).toBeVisible();
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["content"], "dropped.txt"));
    return transfer;
  });
  await pane.dispatchEvent("drop", { dataTransfer });
  const dialog = page.getByRole("dialog", { name: "Upload" });
  await expect(dialog).toContainText("To · Archive:/");
  await dialog.getByRole("button", { name: "Confirm Upload" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "dropped.txt: Already exists" });
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toBeHidden();
});

const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDzQAAAABJRU5ErkJggg==", "base64");

async function preview(page: Page, name: string, size = 10) {
  await page.route("**/api/list", route => route.fulfill({ json: [{
    remote: route.request().postDataJSON().remote, path: name, name, dir: false, size, modified: "2026-01-01T12:00:00Z",
  }] }));
  await page.goto("/");
  await page.getByRole("region", { name: "Pane A" }).getByRole("button", { name, exact: true }).dblclick();
  return page.getByRole("dialog", { name: "View" });
}

test("a large image is only loaded when asked for", async ({ page }) => {
  let loads = 0;
  await page.route("**/api/preview?*", route => { loads++; return route.fulfill({ body: pixel, contentType: "image/png" }); });
  const dialog = await preview(page, "photo.png", 30 * 1024 * 1024);
  await expect(dialog).toContainText("This image is 30.0 MiB.");
  expect(loads).toBe(0);
  await dialog.getByRole("button", { name: "Show it" }).click();
  await expect(dialog.getByRole("img", { name: "photo.png" })).toBeVisible();
});

for (const name of ["broken.heic", "broken.mkv", "broken.mp3"]) {
  test(`a download is offered when the browser cannot show ${name}`, async ({ page }) => {
    await page.route("**/api/preview?*", route => route.fulfill({ body: "nonsense" }));
    const dialog = await preview(page, name);
    await expect(dialog).toContainText("This browser cannot show this file.");
    await expect(dialog.getByRole("button", { name: "Download" }).first()).toBeVisible();
  });
}

for (const supported of [true, false]) {
  test(`a PDF is ${supported ? "shown" : "offered for download"} as the browser allows`, async ({ page }) => {
    await page.addInitScript(value => Object.defineProperty(navigator, "pdfViewerEnabled", { get: () => value }), supported);
    await page.route("**/api/preview?*", route => route.fulfill({ body: "%PDF-1.4", contentType: "application/pdf" }));
    const dialog = await preview(page, "paper.pdf");
    await expect(dialog.locator("iframe")).toHaveCount(supported ? 1 : 0);
    await expect(dialog.getByRole("link", { name: "Open in a new tab" })).toHaveCount(supported ? 1 : 0);
    if (!supported) await expect(dialog).toContainText("cannot show PDF files");
  });
}

test("a cut-off text can be loaded further, and binary files are not dumped", async ({ page }) => {
  await page.route("**/api/view", route => {
    const { limit } = route.request().postDataJSON();
    return route.fulfill({ json: limit > 65536
      ? { text: "everything", truncated: false, binary: false } : { text: "start", truncated: true, binary: false } });
  });
  const dialog = await preview(page, "log.txt");
  await expect(dialog).toContainText("Only the first 64.0 KiB are shown.");
  await dialog.getByRole("button", { name: "Load more" }).click();
  await expect(dialog.locator("pre")).toHaveText("everything");
  await page.route("**/api/view", route => route.fulfill({ json: { text: "", truncated: false, binary: true } }));
  await dialog.getByRole("button", { name: "Close (Esc)" }).click();
  await page.getByRole("region", { name: "Pane A" }).getByRole("button", { name: "log.txt", exact: true }).dblclick();
  await expect(dialog).toContainText("not a text file");
});

test("folder sizes are counted on request", async ({ page }) => {
  await page.route("**/api/size", route => route.fulfill({ json: { count: 3, bytes: 2048 } }));
  await page.goto("/");
  const pane = page.getByRole("region", { name: "Pane A" });
  const size = pane.getByRole("button", { name: "Size of folder" });
  await expect(size).toHaveText("<DIR>");
  await size.click();
  await expect(size).toHaveText("2.0 KiB");
  await expect(size).toHaveAttribute("title", "3 files");
  // Refreshing forgets it, and F3 counts again without opening the folder.
  await pane.getByRole("button", { name: /Refresh/ }).click();
  await expect(size).toHaveText("<DIR>");
  await page.keyboard.press("F3");
  await expect(size).toHaveText("2.0 KiB");
  await expect(pane.getByRole("button", { name: "Size of folder" })).toBeVisible();
});

test("a dropped folder is uploaded under one job, without what is already there", async ({ page }) => {
  const requests: string[] = [];
  await page.route("**/api/upload/folder**", route => {
    const url = new URL(route.request().url());
    const body = route.request().method() === "POST" ? route.request().postDataJSON() : undefined;
    requests.push(url.pathname.endsWith("/end") ? `end ${body.cancelled}`
      : body ? `start ${body.path} ${body.files} ${body.empty}` : `file ${url.searchParams.get("path")}`);
    return route.fulfill({ json: { state: "done" } });
  });
  await page.goto("/");
  await expect(page.getByRole("region", { name: "Pane A" })).toBeVisible();
  // A script cannot make a real folder, so this stands in for the browser's view of one.
  await page.evaluate(() => {
    const file = (name: string) => ({ name, isFile: true, isDirectory: false,
      file: (done: (file: File) => void) => done(new File([name], name)) });
    const folder = (name: string, children: object[]) => ({ name, isFile: false, isDirectory: true,
      createReader: () => {
        let batches = [children, []];
        return { readEntries: (done: (entries: object[]) => void) => done(batches.shift()!) };
      } });
    const album = folder("folder", [file("nested.txt"), folder("deep", [file("new.txt")]), folder("none", [])]);
    DataTransferItem.prototype.webkitGetAsEntry = () => album as unknown as FileSystemEntry;
  });
  const dataTransfer = await page.evaluateHandle(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([""], "folder"));
    return transfer;
  });
  await page.getByRole("region", { name: "Pane A" }).dispatchEvent("drop", { dataTransfer });
  const dialog = page.getByRole("dialog", { name: "Upload" });
  // It is merged into the folder of that name, which already has one of the files.
  await expect(dialog).toContainText("1 of 2 files to upload");
  await dialog.getByRole("switch", { name: "Overwrite existing files" }).click();
  await expect(dialog).toContainText("2 of 2 files to upload");
  await dialog.getByRole("button", { name: "Confirm Upload" }).click();
  await expect.poll(() => requests).toEqual([
    "start folder 2 folder/none", "file folder/nested.txt", "file folder/deep/new.txt", "end false",
  ]);
});

test("cancelling the waiting files stops a picked folder after the current one", async ({ page }, info) => {
  const folder = info.outputPath("pictures");
  mkdirSync(folder, { recursive: true });
  for (const name of ["a", "b", "c"]) writeFileSync(`${folder}/${name}`, name);
  const requests: string[] = [];
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/upload/folder**", async route => {
    const req = route.request();
    if (req.method() === "PUT") {
      requests.push("file");
      await held;
    } else if (req.url().endsWith("/end")) requests.push(`end ${req.postDataJSON().cancelled}`);
    return route.fulfill({ json: { state: "done" } });
  });
  await page.goto("/");
  await page.getByRole("region", { name: "Pane B" }).locator("input[webkitdirectory]").setInputFiles(folder);
  await page.getByRole("dialog", { name: "Upload" }).getByRole("button", { name: "Confirm Upload" }).click();
  await expect(page.getByText("2 waiting")).toBeVisible();
  await page.getByRole("button", { name: "Cancel waiting" }).click();
  release();
  await expect.poll(() => requests).toEqual(["file", "end true"]);
});

test("comparing the panes marks what the other one lacks", async ({ page }) => {
  await page.route("**/api/list", route => {
    const { remote, path } = route.request().postDataJSON();
    const names = remote === "Archive" ? ["one.txt", "extra.txt"] : ["one.txt", "two.txt"];
    return route.fulfill({ json: names.map(name => ({
      remote, path: path ? `${path}/${name}` : name, name, dir: false, size: 10, modified: "2026-01-01T12:00:00Z",
    })) });
  });
  await page.goto("/");
  const marked = (side: string) => page.getByRole("region", { name: `Pane ${side}` }).getByRole("button", { pressed: true });
  await expect(page.getByRole("button", { name: "Mark extra.txt" })).toBeVisible();
  await page.keyboard.press("Shift+F2");
  await expect(page.getByRole("status")).toContainText("marked 1 in A and 1 in B");
  await expect(marked("A")).toHaveAccessibleName("Mark two.txt");
  await expect(marked("B")).toHaveAccessibleName("Mark extra.txt");
  await page.getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("status")).toBeHidden();
});
