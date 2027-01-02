// Regenerates the README screenshots in docs/images from made-up data.
// No rclone or running server needed. Set CHROMIUM_PATH to use another browser.
import { chromium } from "@playwright/test";
import { createServer } from "vite";

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;
const values = {
  theme: "original", accent: "", glow: true, sound: false, density: "auto", fontSize: 15, historyWidth: 900,
  leftRemote: "", rightRemote: "", showHidden: true, parallelJobs: 2, transfers: 4, retries: 3, overwrite: false, pollMs: 30000, allowedHosts: "localhost",
};
const listings = {
  "NAS:": [["Backups"], ["Documents"], ["Music"], ["Photos"]],
  "NAS:Photos": [
    ["2024 Lisbon"], ["2025 Norway"], ["2026 Iceland"], ["Family"], ["Scans"],
    ["aurora-timelapse.mp4", 1.84 * GiB], ["black-beach.jpg", 8.2 * MiB], ["contact-sheet.pdf", 3.4 * MiB],
    ["glacier-lagoon.jpg", 11.6 * MiB], ["highlands-panorama.tif", 412 * MiB], ["puffins.jpg", 6.9 * MiB],
    ["route.gpx", 184320], ["waterfall.jpg", 9.7 * MiB],
  ],
  "Cloud:": [["Archive"], ["Photos"], ["Shared"]],
  "Cloud:Photos": [
    ["2023 Alps"], ["2024 Lisbon"], ["Family"],
    ["black-beach.jpg", 8.2 * MiB], ["cover.jpg", 2.1 * MiB], ["index.html", 14336],
  ],
};
const created = Date.parse("2026-06-14T09:42:00Z");
const file = (name, size, part, state = "active") => ({ name, size: size * MiB, bytes: size * MiB * part, state });
const job = (id, source, target, dir, speed, eta, files) => {
  const sum = key => files.reduce((total, f) => total + f[key], 0);
  return { id, action: "copy", state: "running", created, errors: [], options: {},
    source: { remote: "NAS", path: source, dir }, target: { remote: "Cloud", path: target },
    stats: { bytes: sum("bytes"), totalBytes: sum("size"), speed: speed * MiB, eta, errors: 0, files,
      transfers: files.filter(f => f.state === "done").length, totalTransfers: files.length,
      transferring: files.filter(f => f.state === "active") } };
};
const running = [
  job("1", "Photos/2025 Norway", "Photos/2025 Norway", true, 18.4, 74, [
    file("fjord.mp4", 900, 1, "done"), file("harbour.tif", 380, 1, "done"), file("ferry.mp4", 760, .62),
    file("lofoten.mp4", 640, .35), file("cabin.tif", 310, .8), file("trail.mp4", 520, 0, "pending"),
  ]),
  job("2", "Backups/laptop.tar.zst", "Archive/laptop.tar.zst", false, 9.1, 212, [file("laptop.tar.zst", 4200, .54)]),
];
const answers = {
  config: () => ({ values, file: values, environment: {} }),
  remotes: () => ["NAS", "Cloud"],
  bookmarks: () => [{ remote: "NAS", path: "Photos", name: "Photos", pinned: true }],
  list: ({ remote, path }) => (listings[`${remote}:${path}`] ?? []).map(([name, size], i) => ({
    remote, name, path: path ? `${path}/${name}` : name, dir: size === undefined, size: size ?? -1,
    modified: new Date(created - i * 31 * 3600e3).toISOString(),
  })),
  jobs: () => running,
  status: () => ({ revision: 1, total: 14, queued: 3, failed: 0, running,
    files: Object.fromEntries(running.map(({ id, stats }) => [id, { revision: 1, changed: stats.files }])) }),
};

async function capture(browser, base, name, options, prepare) {
  const context = await browser.newContext({ deviceScaleFactor: 2, locale: "en-GB", timezoneId: "UTC", ...options });
  const page = await context.newPage();
  await page.route("**/api/**", route => {
    const answer = answers[new URL(route.request().url()).pathname.slice(5)];
    return answer ? route.fulfill({ json: answer(route.request().postDataJSON()) }) : route.abort();
  });
  await page.goto(base);
  await prepare(page);
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
  await page.screenshot({ path: `docs/images/${name}.png` });
  await context.close();
}

const vite = await createServer({ server: { port: 0, strictPort: false }, logLevel: "error" });
await vite.listen();
const base = vite.resolvedUrls.local[0];
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  await capture(browser, base, "desktop", { viewport: { width: 1280, height: 800 } }, async page => {
    for (const label of ["B", "A"]) {
      await page.getByRole("region", { name: `Pane ${label}` }).getByRole("button", { name: "Photos", exact: true }).dblclick();
    }
    for (const item of ["aurora-timelapse.mp4", "glacier-lagoon.jpg", "highlands-panorama.tif"]) await page.getByLabel(`Mark ${item}`).click();
  });
  await capture(browser, base, "mobile", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, async page => {
    await page.getByRole("button", { name: "Photos", exact: true }).tap();
    for (const item of ["2026 Iceland", "aurora-timelapse.mp4"]) await page.getByLabel(`Mark ${item}`).tap();
  });
} finally {
  await browser.close();
  await vite.close();
}
