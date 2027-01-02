import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { defaults, settings, type Config, type Job } from "../src/model.ts";
import { finished, setup } from "./harness.ts";

const destination = { remote: "to", path: "" };
const file = { remote: "from", path: "two words.txt", dir: false };

test("the history width accepts zero for full width but not unusably small values", () => {
  for (const historyWidth of [0, 400, 1600]) assert.ok(settings.safeParse({ ...defaults, historyWidth }).success);
  for (const historyWidth of [-1, 5, 399]) assert.ok(!settings.safeParse({ ...defaults, historyWidth }).success);
});

test("environment settings always win, even over overrides saved by earlier versions", async t => {
  const { api, restart } = await setup(t, { env: { RCMD_THEME: "mono" },
    settings: "theme:\n  value: modern\n  overrideEnv: true\ntransfers: 2\n" });
  const config: Config = await api("config");
  assert.equal(config.values.theme, "mono");
  assert.equal(config.file.theme, "modern");
  assert.equal(config.values.transfers, 2);
  await api("config", { file: { ...config.file, transfers: 3 } }, "PUT");
  await restart();
  const { file, values }: Config = await api("config");
  assert.deepEqual([file.theme, values.theme, values.transfers], ["modern", "mono", 3]);
});

test("bookmarks are validated, replaced by location and kept across restarts", async t => {
  const { api, restart } = await setup(t);
  const mark = { ...destination, name: "Archive", pinned: false };
  const renamed = { ...mark, name: "Backup", pinned: true };
  await api("bookmarks", { action: "save", item: mark });
  assert.deepEqual(await api("bookmarks", { action: "save", item: renamed }), [renamed]);
  await assert.rejects(api("bookmarks", { action: "save", item: { ...mark, path: "../bad" } }));
  await assert.rejects(api("bookmarks", { action: "save", item: { ...mark, remote: "missing" } }));
  await restart();
  assert.deepEqual(await api("bookmarks"), [renamed]);
  assert.deepEqual(await api("bookmarks", { action: "remove", item: renamed }), []);
});

test("files can be viewed and copied, but unsafe requests are rejected", async t => {
  const { root, api, until } = await setup(t);
  writeFileSync(join(root, "from", file.path), "original");
  assert.deepEqual(await api("view", file), { text: "original", truncated: false, binary: false });
  await assert.rejects(api("delete", [{ ...file, path: "" }]));
  await assert.rejects(api("list", { ...file, path: "../" }));
  await assert.rejects(api("list", { ...file, remote: "unknown" }));
  const transfer = { action: "copy", sources: [file], destination };
  await assert.rejects(api("transfer", { ...transfer, destination: { remote: "from", path: "" } }));
  const [copy] = await api("transfer", transfer);
  const copied = await until(copy, finished);
  assert.equal(copied.state, "done", copied.errors.join("\n"));
  assert.equal((await api("list", destination))[0].name, file.path);
});

test("a partly failed move survives a restart and can be retried", async t => {
  const { root, api, until, restart } = await setup(t);
  const folder = { remote: "from", path: "folder", dir: true };
  await api("mkdir", folder);
  writeFileSync(join(root, "from/folder/ok"), "content");
  writeFileSync(join(root, "from/folder/conflict"), "new content");
  mkdirSync(join(root, "to/folder"));
  writeFileSync(join(root, "to/folder/conflict"), "old");
  const [id] = await api("transfer", { action: "move", sources: [folder], destination });
  const failed = await until(id, finished);
  assert.equal(failed.state, "failed", JSON.stringify(failed));
  assert.match(failed.errors.join(" "), /conflict/);
  assert.equal(readFileSync(join(root, "to/folder/conflict"), "utf8"), "old");
  assert.equal(readFileSync(join(root, "to/folder/ok"), "utf8"), "content");
  await restart();
  assert.equal((await api("jobs"))[0].state, "failed");
  rmSync(join(root, "to/folder/conflict"));
  const [retry] = await api(`jobs/${id}/retry`, {});
  const retried = await until(retry, finished);
  assert.equal(retried.state, "done", JSON.stringify(retried));
  assert.equal(existsSync(join(root, "from/folder/conflict")), false);
  assert.equal(readFileSync(join(root, "to/folder/conflict"), "utf8"), "new content");
  assert.equal((await api(`jobs/${id}`)).acknowledged, true);
});

test("clearing history removes only the chosen jobs and never touches files", async t => {
  const { root, data, api, until } = await setup(t);
  const missing = { ...file, path: "missing" };
  writeFileSync(join(root, "from", file.path), "original");
  const [failed, kept] = await api("transfer", { action: "copy", sources: [missing, file], destination });
  assert.equal((await until(failed, finished)).state, "failed");
  assert.equal((await until(kept, finished)).state, "done");
  await api("jobs/clear", { ids: [failed] });
  assert.deepEqual((await api("jobs")).map((job: Job) => job.id), [kept]);
  await assert.rejects(api(`jobs/${failed}`), /Job not found/);
  await api("jobs/clear", { ids: [kept] });
  assert.deepEqual(await api("jobs"), []);
  assert.deepEqual(JSON.parse(readFileSync(join(data, "jobs.json"), "utf8")), []);
  assert.equal(readFileSync(join(root, "to", file.path), "utf8"), "original");
});

test("folder progress lists pending, active and completed files together", async t => {
  const { root, api, until } = await setup(t, { env: { RCMD_TRANSFERS: "1" } });
  mkdirSync(join(root, "from/batch/sub"), { recursive: true });
  mkdirSync(join(root, "to/batch"));
  for (const dir of ["from", "to"]) writeFileSync(join(root, dir, "batch/same.txt"), "unchanged");
  writeFileSync(join(root, "from/batch/a.bin"), Buffer.alloc(2 * 1024 ** 2));
  writeFileSync(join(root, "from/batch/sub/a.bin"), Buffer.alloc(3 * 1024 ** 2));
  writeFileSync(join(root, "from/batch/b.bin"), Buffer.alloc(4 * 1024 ** 2));
  const [batch] = await api("transfer", {
    action: "copy", destination, sources: [{ remote: "from", path: "batch", dir: true }], transfers: 2,
  });
  let sawPending = false;
  let sawCompleted = false;
  for (let i = 0; i < 70; i++) {
    const job: Job = await api(`jobs/${batch}`);
    const files = job.stats?.files;
    if (files && job.stats?.transferring?.length) {
      assert.deepEqual(files.map(f => [f.name, f.size]), [
        ["a.bin", 2 * 1024 ** 2], ["b.bin", 4 * 1024 ** 2], ["sub/a.bin", 3 * 1024 ** 2],
      ]);
      assert.equal(job.stats.totalBytes, 9 * 1024 ** 2);
      assert.equal(job.stats.bytes, files.reduce((total, f) => total + f.bytes, 0));
      if (files.filter(f => f.state === "active" && f.bytes > 0 && f.bytes < f.size).length === 2) {
        sawPending ||= files.some(f => f.state === "pending" && f.bytes === 0);
      }
      sawCompleted ||= files.some(f => f.state === "done" && f.bytes === f.size);
      if (sawPending && sawCompleted) break;
    }
    if (job.finished) break;
    await wait(100);
  }
  assert.ok(sawPending, "Expected pending and active files together");
  assert.ok(sawCompleted, "Expected completed and active files together");
  const completed = await until(batch, finished);
  assert.equal(completed.state, "done");
  assert.equal(completed.stats?.transferring, undefined);
  assert.equal(completed.stats?.files, undefined);
});

test("folder progress accounts for bursts beyond rclone's completion log and polls only changes", async t => {
  const { root, api, until } = await setup(t, { env: { RCMD_TRANSFERS: "2" } });
  mkdirSync(join(root, "from/burst"));
  for (let i = 0; i < 140; i++) writeFileSync(join(root, `from/burst/${i}.txt`), "x");
  writeFileSync(join(root, "from/burst/z.bin"), Buffer.alloc(2 * 1024 ** 2));
  const [burst] = await api("transfer", { action: "copy", destination, sources: [{ remote: "from", path: "burst", dir: true }] });
  for (let i = 0; i < 40; i++) {
    const job: Job = await api(`jobs/${burst}`);
    const files = job.stats?.files;
    if (files?.filter(f => f.state === "done").length === 140) {
      assert.equal(files.find(f => f.name === "z.bin")?.state, "active");
      break;
    }
    assert.ok(!job.finished && i < 39, `Only ${job.stats?.transfers} small files accounted for`);
    await wait(100);
  }
  const { files } = await api("status");
  assert.equal(files[burst].changed.length, 141);
  const known = encodeURIComponent(JSON.stringify({ [burst]: files[burst].revision }));
  const { changed } = (await api(`status?known=${known}`)).files[burst];
  assert.ok(changed.length <= 1, JSON.stringify(changed));
  assert.equal((await api("jobs"))[0].stats.files, undefined);
  assert.equal((await until(burst, finished)).state, "done");
});

// fetch does not let callers set Host, so this asks with node:http.
function status(port: number, path: string, host: string) {
  return new Promise<number>((resolve, reject) => {
    request({ port, path, host: "127.0.0.1", headers: { host } }, res => {
      res.resume();
      resolve(res.statusCode!);
    }).on("error", reject).end();
  });
}

test("only listed hosts and loopback are served once allowed hosts are set", async t => {
  const { api, port } = await setup(t);
  assert.equal(await status(port, "/api/config", "evil.example"), 200);
  const { file }: Config = await api("config");
  for (const allowedHosts of ["http://nas", "nas/", "*.lan", "a b"]) {
    await assert.rejects(api("config", { file: { ...file, allowedHosts } }, "PUT"));
  }
  await api("config", { file: { ...file, allowedHosts: "NAS.lan, fd00::1" } }, "PUT");
  for (const host of ["nas.lan", "NAS.LAN:8787", "[fd00::1]:8787", "localhost:1", "127.0.0.1", "[::1]:8787"]) {
    assert.equal(await status(port, "/api/config", host), 200, host);
  }
  for (const path of ["/api/config", "/"]) {
    for (const host of ["evil.example", "nas.lan.evil.example", "nas.lan@evil.example"]) {
      assert.equal(await status(port, path, host), 403, `${path} ${host}`);
    }
  }
});

const downloadUrl = (port: number, path: string, remote = "from") =>
  `http://127.0.0.1:${port}/api/download?${new URLSearchParams({ remote, path })}`;

test("a file downloads as an attachment, whole or in part", async t => {
  const { root, port } = await setup(t);
  const name = "odd #%? näme.html";
  writeFileSync(join(root, "from", name), "0123456789");
  const whole = await fetch(downloadUrl(port, name));
  assert.equal(await whole.text(), "0123456789");
  assert.equal(whole.headers.get("content-type"), "application/octet-stream");
  assert.match(whole.headers.get("content-disposition")!, /^attachment; .*n%C3%A4me\.html/);
  assert.equal(whole.headers.get("content-length"), "10");
  const part = await fetch(downloadUrl(port, name), { headers: { Range: "bytes=2-4" } });
  assert.deepEqual([part.status, await part.text()], [206, "234"]);
  assert.equal((await fetch(downloadUrl(port, "missing"))).status, 404);
  assert.equal((await fetch(downloadUrl(port, "../rclone.conf"))).status, 400);
  assert.equal((await fetch(downloadUrl(port, ""))).status, 400);
  assert.equal((await fetch(downloadUrl(port, name, "unknown"))).status, 409);
});

test("a download that breaks off fails instead of ending early", async t => {
  const { root, port } = await setup(t, { faults: true });
  writeFileSync(join(root, "from/big"), "x".repeat(100000));
  writeFileSync(join(root, "cut"), "");
  const response = await fetch(downloadUrl(port, "big"));
  await assert.rejects(response.arrayBuffer());
});

let uploads = 0;
const uploadId = () => String(++uploads).padStart(32, "0");

function put(port: number, path: string, body: string, overwrite = false, id = uploadId()) {
  const query = new URLSearchParams({ id, remote: "to", path, overwrite: String(overwrite) });
  return fetch(`http://127.0.0.1:${port}/api/upload?${query}`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body,
  });
}

// Announces more than it sends, and then waits.
function stalled(port: number, path: string, id = uploadId()) {
  const query = new URLSearchParams({ id, remote: "to", path, overwrite: "true" });
  const req = request({ port, host: "127.0.0.1", method: "PUT", path: `/api/upload?${query}`,
    headers: { "Content-Type": "application/octet-stream", "Content-Length": 1000000 } });
  req.on("error", () => {});
  req.write("x".repeat(100000));
  return req;
}

async function latest(api: (path: string) => Promise<Job[]>, ready: (job: Job) => unknown) {
  for (let n = 0; n < 100; n++) {
    const [job] = await api("jobs");
    if (job && ready(job)) return job;
    await wait(100);
  }
  throw new Error("Timeout");
}

test("uploads are stored, recorded, and replace files only when asked to", async t => {
  const { root, port, api } = await setup(t);
  const read = (name: string) => readFileSync(join(root, "to", name), "utf8");
  assert.equal((await put(port, "new folder/a #?.txt", "first")).status, 200);
  assert.equal(read("new folder/a #?.txt"), "first");
  assert.equal((await put(port, "empty", "")).status, 200);
  assert.equal(read("empty"), "");
  assert.equal((await put(port, "new folder/a #?.txt", "second")).status, 409);
  assert.equal(read("new folder/a #?.txt"), "first");
  assert.equal((await put(port, "new folder/a #?.txt", "second", true)).status, 200);
  assert.equal(read("new folder/a #?.txt"), "second");
  assert.equal((await put(port, "new folder", "file", true)).status, 409);
  assert.equal((await put(port, "../outside", "x")).status, 400);
  assert.deepEqual(readdirSync(join(root, "to/new folder")), ["a #?.txt"]);
  const jobs: Job[] = await api("jobs");
  assert.deepEqual(jobs.map(j => [j.action, j.state]), Array(3).fill(["upload", "done"]));
});

test("uploads cannot be sent the way another website could send them", async t => {
  const { port } = await setup(t);
  const url = `http://127.0.0.1:${port}/api/upload?id=${uploadId()}&remote=to&path=a&overwrite=true`;
  const form = new FormData();
  form.set("file", new Blob(["x"]), "a");
  assert.equal((await fetch(url, { method: "POST", body: form })).status, 415);
  assert.equal((await fetch(url, { method: "PUT", body: "x" })).status, 415);
  assert.equal((await fetch(url, { method: "POST", body: "x", headers: { "Content-Type": "application/octet-stream" } })).status, 415);
});

test("an upload that breaks off or is stopped leaves the existing file alone", async t => {
  const { root, port, api, until } = await setup(t);
  writeFileSync(join(root, "to/keep"), "original");
  const unchanged = () => {
    assert.deepEqual(readdirSync(join(root, "to")), ["keep"]);
    assert.equal(readFileSync(join(root, "to/keep"), "utf8"), "original");
  };
  const cut = stalled(port, "keep");
  const first = await latest(api, job => job.state === "running" && job.stats!.bytes > 0);
  // Other work on the same path waits, and a second upload is refused.
  const [removal] = await api("delete", [{ remote: "to", path: "keep", dir: false }]);
  assert.equal((await api(`jobs/${removal}`)).state, "queued");
  assert.equal((await put(port, "keep", "other", true)).status, 409);
  await api(`jobs/${removal}/stop`, {});
  cut.destroy();
  const broken = await until(first.id, finished);
  assert.equal(broken.state, "failed");
  assert.match(broken.errors[0], /stopped sending/);
  unchanged();
  await assert.rejects(api(`jobs/${first.id}/retry`, {}), /Nothing to retry/);
  const id = uploadId();
  const halted = stalled(port, "keep", id);
  const second = await latest(api, job => job.action === "upload" && job.state === "running");
  await api(`jobs/${second.id}/stop`, {});
  assert.equal((await until(second.id, finished)).state, "stopped");
  halted.destroy();
  // A browser that sends the stopped upload again is turned away.
  assert.equal((await put(port, "keep", "resent", true, id)).status, 409);
  unchanged();
});

test("a restart removes what an interrupted upload left behind", async t => {
  const { root, port, api, restart } = await setup(t);
  const req = stalled(port, "big");
  await latest(api, job => job.stats!.bytes > 0);
  for (let n = 0; n < 100 && !readdirSync(join(root, "to")).length; n++) await wait(100);
  assert.equal(readdirSync(join(root, "to")).length, 1);
  await restart();
  req.destroy();
  for (let n = 0; n < 100 && readdirSync(join(root, "to")).length; n++) await wait(100);
  assert.deepEqual(readdirSync(join(root, "to")), []);
  assert.equal((await api("jobs"))[0].state, "failed");
});

test("text previews are limited, decoded and recognise binary files", async t => {
  const { root, api } = await setup(t);
  const view = async (content: string | Buffer, limit?: number) => {
    writeFileSync(join(root, "from/file"), content);
    return api("view", { remote: "from", path: "file", dir: false, limit });
  };
  const shown = (text: string, truncated = false) => ({ text, truncated, binary: false });
  assert.deepEqual(await view(""), shown(""));
  assert.deepEqual(await view("abcdef", 6), shown("abcdef"));
  assert.deepEqual(await view("abcdef", 5), shown("abcde", true));
  // The limit falls inside the second character.
  assert.deepEqual(await view("aé", 2), shown("a", true));
  assert.deepEqual(await view(Buffer.from("\ufeffwide", "utf16le")), shown("wide"));
  assert.deepEqual(await view(Buffer.from([1, 0, 2])), { text: "", truncated: false, binary: true });
  assert.equal((await view("x".repeat(100000))).text.length, 65536);
  await assert.rejects(view("x", 5 * 1024 * 1024));
});

test("only known media types are served for showing, and without running scripts", async t => {
  const { root, port } = await setup(t);
  for (const name of ["a.SVG", "b.pdf", "c.mp4", "d.html"]) writeFileSync(join(root, "from", name), "0123456789");
  const get = (name: string, headers = {}) =>
    fetch(`http://127.0.0.1:${port}/api/preview?${new URLSearchParams({ remote: "from", path: name })}`, { headers });
  const svg = await get("a.SVG");
  assert.equal(svg.headers.get("content-type"), "image/svg+xml");
  assert.equal(svg.headers.get("content-disposition"), "inline");
  assert.match(svg.headers.get("content-security-policy")!, /^sandbox;/);
  assert.equal(svg.headers.get("x-content-type-options"), "nosniff");
  assert.equal(svg.headers.get("cross-origin-resource-policy"), "same-origin");
  const pdf = await get("b.pdf");
  assert.deepEqual([pdf.headers.get("content-type"), pdf.headers.get("content-security-policy")], ["application/pdf", null]);
  const part = await get("c.mp4", { Range: "bytes=4-" });
  assert.deepEqual([part.status, part.headers.get("content-type"), await part.text()], [206, "video/mp4", "456789"]);
  assert.equal((await get("d.html")).status, 415);
  assert.equal((await get("missing.png")).status, 404);
});

test("a folder's size counts everything inside it", async t => {
  const { root, api } = await setup(t);
  mkdirSync(join(root, "from/tree/deep"), { recursive: true });
  writeFileSync(join(root, "from/tree/a"), "123");
  writeFileSync(join(root, "from/tree/deep/b"), "45678");
  const { count, bytes } = await api("size", { remote: "from", path: "tree" });
  assert.deepEqual([count, bytes], [2, 8]);
  await assert.rejects(api("size", { remote: "from", path: "missing" }), /not found/);
  await assert.rejects(api("size", { remote: "nope", path: "" }), /Unknown remote/);
});

const openFolder = (api: (path: string, body: unknown) => Promise<unknown>, path: string, files: number,
  extra: { overwrite?: boolean; empty?: string[] } = {}) => {
  const id = uploadId();
  return api("upload/folder", { id, remote: "to", path, files, bytes: files * 3, overwrite: false, ...extra }).then(() => id);
};
const member = (port: number, id: string, path: string, body = "abc") =>
  fetch(`http://127.0.0.1:${port}/api/upload/folder/${id}?${new URLSearchParams({ remote: "to", path })}`, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body,
  });

test("a folder is uploaded file by file under one job", async t => {
  const { root, port, api } = await setup(t);
  const id = await openFolder(api, "album", 2, { empty: ["album/none"] });
  assert.equal((await member(port, id, "album/a")).status, 200);
  assert.equal((await member(port, id, "outside")).status, 409);
  assert.equal((await member(port, id, "album/a")).status, 409);
  assert.equal((await member(port, id, "album/deep/er/b")).status, 200);
  await api(`upload/folder/${id}/end`, { cancelled: false });
  assert.equal(readFileSync(join(root, "to/album/deep/er/b"), "utf8"), "abc");
  assert.deepEqual(readdirSync(join(root, "to/album")).sort(), ["a", "deep", "none"]);
  const job = await api(`jobs/${id}`);
  assert.deepEqual([job.state, job.source.dir, job.stats.transfers, job.stats.bytes], ["done", true, 2, 6]);
  assert.equal((await api("jobs")).length, 1);
  // The dialog looks inside a folder that already exists.
  const inside = await api("list", { remote: "to", path: "album", recursive: true });
  assert.deepEqual(inside.map((entry: { path: string }) => entry.path).sort(),
    ["album/a", "album/deep", "album/deep/er", "album/deep/er/b", "album/none"]);
});

test("a folder upload carries on past a file that fails, and reports what is missing", async t => {
  const { root, port, api } = await setup(t);
  mkdirSync(join(root, "to/album"));
  writeFileSync(join(root, "to/album/a"), "original");
  const id = await openFolder(api, "album", 3);
  assert.equal((await member(port, id, "album/a")).status, 500);
  assert.equal((await member(port, id, "album/b")).status, 200);
  await api(`upload/folder/${id}/end`, { cancelled: false });
  const job = await api(`jobs/${id}`);
  assert.equal(job.state, "failed");
  assert.match(job.errors.join("\n"), /^a: .*Already exists.*\n1 of 3 files were not sent$/);
  assert.equal(readFileSync(join(root, "to/album/a"), "utf8"), "original");
  writeFileSync(join(root, "to/file"), "x");
  await assert.rejects(openFolder(api, "file", 1), /A file already exists/);
  await assert.rejects(openFolder(api, "album", 1, { empty: ["elsewhere"] }), /inside the folder/);
});

test("stopping a folder upload ends it between files and while one arrives", async t => {
  const { root, port, api, until } = await setup(t);
  const idle = await openFolder(api, "one", 2);
  // The whole folder is taken while it uploads.
  const [removal] = await api("delete", [{ remote: "to", path: "one", dir: true }]);
  assert.equal((await api(`jobs/${removal}`)).state, "queued");
  await api(`jobs/${idle}/stop`, {});
  assert.equal((await until(idle, finished)).state, "stopped");
  assert.equal((await member(port, idle, "one/a")).status, 409);
  await api(`upload/folder/${idle}/end`, { cancelled: false });

  const busy = await openFolder(api, "two", 2);
  const query = new URLSearchParams({ remote: "to", path: "two/big" });
  const req = request({ port, host: "127.0.0.1", method: "PUT", path: `/api/upload/folder/${busy}?${query}`,
    headers: { "Content-Type": "application/octet-stream", "Content-Length": 1000000 } });
  req.on("error", () => {});
  req.write("x".repeat(100000));
  await until(busy, job => job.stats!.bytes > 0);
  await assert.rejects(api(`upload/folder/${busy}/end`, { cancelled: true }), /still arriving/);
  await api(`jobs/${busy}/stop`, {});
  assert.equal((await until(busy, finished)).state, "stopped");
  req.destroy();
  assert.deepEqual(readdirSync(join(root, "to")).filter(name => name.endsWith(".part")), []);

  const cancelled = await openFolder(api, "three", 2);
  await api(`upload/folder/${cancelled}/end`, { cancelled: true });
  assert.equal((await api(`jobs/${cancelled}`)).state, "stopped");
});

test("a restart removes the file a folder upload was writing", async t => {
  const { root, port, api, restart, until } = await setup(t);
  const id = await openFolder(api, "album", 1);
  const query = new URLSearchParams({ remote: "to", path: "album/big" });
  const req = request({ port, host: "127.0.0.1", method: "PUT", path: `/api/upload/folder/${id}?${query}`,
    headers: { "Content-Type": "application/octet-stream", "Content-Length": 1000000 } });
  req.on("error", () => {});
  req.write("x".repeat(100000));
  await until(id, job => job.stats!.bytes > 0);
  await restart();
  req.destroy();
  const job = await until(id, job => !job.partial);
  assert.equal(job.state, "failed");
  assert.deepEqual(existsSync(join(root, "to/album")) ? readdirSync(join(root, "to/album")) : [], []);
});
