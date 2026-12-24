import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { type Job, type Config } from "../src/model.ts";

test("private RC: settings, browsing, transfers, persistent failure and retry", async t => {
  const root = mkdtempSync(join(tmpdir(), "rc-test-"));
  const env = {
    PATH: process.env.PATH, HOME: root, RCMD_DATA: root, PORT: "18789", HOST: "127.0.0.1",
    RCLONE_CONFIG: join(root, "rclone.conf"), RCMD_THEME: "mono",
    RCLONE_BWLIMIT_FILE: "1M", RCMD_TRANSFERS: "2",
  };
  for (const name of ["from", "to"]) mkdirSync(join(root, name));
  writeFileSync(env.RCLONE_CONFIG, ["from", "to"].map(name =>
    `[${name}]\ntype = alias\nremote = ${join(root, name)}\n`).join("\n"));
  writeFileSync(join(root, "settings.yaml"), "theme: modern\n");
  const start = async () => {
    const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      env, stdio: ["ignore", "pipe", "inherit"],
    });
    const stop = async () => {
      if (server.exitCode === null && server.kill()) await once(server, "exit");
    };
    t.after(stop);
    await Promise.race([once(server.stdout, "data"), once(server, "exit").then(() => {
      throw new Error("API exited before ready");
    })]);
    return stop;
  };
  t.after(() => rmSync(root, { recursive: true }));
  const stop = await start();
  async function api(path: string, body?: unknown, method = body ? "POST" : "GET") {
    const res = await fetch(`http://127.0.0.1:${env.PORT}/api/${path}`, {
      method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error);
    return payload;
  }
  async function finish(id: string): Promise<Job> {
    for (let n = 0; n < 80; n++) {
      const job = await api(`jobs/${id}`);
      if (job.finished) return job;
      await wait(100);
    }
    throw new Error(`Job timeout: ${id}`);
  }
  const config: Config = await api("config");
  assert.equal(config.values.theme, "mono");
  assert.equal(config.file.theme, "modern");
  await api("config", { file: config.file, overrides: ["theme"] }, "PUT");
  const file = { remote: "from", path: "two words.txt", dir: false };
  const destination = { remote: "to", path: "" };
  const mark = { ...destination, name: "Archive", pinned: false };
  const renamed = { ...mark, name: "Backup", pinned: true };
  await api("bookmarks", { action: "save", item: mark });
  assert.deepEqual(await api("bookmarks", { action: "save", item: renamed }), [renamed]);
  await assert.rejects(api("bookmarks", { action: "save", item: { ...mark, path: "../bad" } }));
  await assert.rejects(api("bookmarks", { action: "save", item: { ...mark, remote: "missing" } }));
  writeFileSync(join(root, "from", file.path), "original");
  assert.equal(await api("view", file), "original");
  await assert.rejects(api("delete", [{ ...file, path: "" }]));
  await assert.rejects(api("list", { ...file, path: "../" }));
  await assert.rejects(api("list", { ...file, remote: "unknown" }));
  const transfer = { action: "copy", sources: [file], destination };
  await assert.rejects(api("transfer", { ...transfer, destination: { remote: "from", path: "" } }));
  const [copy] = await api("transfer", transfer);
  const copied = await finish(copy);
  assert.equal(copied.state, "done", copied.errors.join("\n"));
  assert.equal((await api("list", destination))[0].name, file.path);
  const folder = { remote: "from", path: "folder", dir: true };
  await api("mkdir", folder);
  writeFileSync(join(root, "from/folder/ok"), "content");
  writeFileSync(join(root, "from/folder/conflict"), "new content");
  mkdirSync(join(root, "to/folder"));
  writeFileSync(join(root, "to/folder/conflict"), "old");
  const [id] = await api("transfer", { ...transfer, action: "move", sources: [folder] });
  const failed = await finish(id);
  assert.equal(failed.state, "failed", JSON.stringify(failed));
  assert.match(failed.errors.join(" "), /conflict/);
  assert.equal(readFileSync(join(root, "to/folder/conflict"), "utf8"), "old");
  assert.equal(readFileSync(join(root, "to/folder/ok"), "utf8"), "content");
  await stop();
  await start();
  assert.equal((await api("config")).values.theme, "modern");
  assert.deepEqual(await api("bookmarks"), [renamed]);
  assert.deepEqual(await api("bookmarks", { action: "remove", item: renamed }), []);
  assert.equal((await api("jobs"))[0].state, "failed");
  rmSync(join(root, "to/folder/conflict"));
  const [retry] = await api(`jobs/${id}/retry`, {});
  const retried = await finish(retry);
  assert.equal(retried.state, "done", JSON.stringify(retried));
  assert.equal(existsSync(join(root, "from/folder/conflict")), false);
  assert.equal(readFileSync(join(root, "to/folder/conflict"), "utf8"), "new content");
  assert.equal((await api(`jobs/${id}`)).acknowledged, true);
  await api("jobs/clear", { ids: [copy, id] });
  assert.deepEqual((await api("jobs")).map((job: Job) => job.id), [retry]);
  await assert.rejects(api(`jobs/${id}`), /Job not found/);
  await api("jobs/clear", { ids: [retry] });
  assert.deepEqual(await api("jobs"), []);
  assert.deepEqual(JSON.parse(readFileSync(join(root, "jobs.json"), "utf8")), []);
  assert.equal(readFileSync(join(root, "to/folder/conflict"), "utf8"), "new content");

  mkdirSync(join(root, "from/batch/sub"), { recursive: true });
  mkdirSync(join(root, "to/batch"));
  for (const dir of ["from", "to"]) writeFileSync(join(root, dir, "batch/same.txt"), "unchanged");
  writeFileSync(join(root, "from/batch/a.bin"), Buffer.alloc(2 * 1024 ** 2));
  writeFileSync(join(root, "from/batch/sub/a.bin"), Buffer.alloc(3 * 1024 ** 2));
  writeFileSync(join(root, "from/batch/b.bin"), Buffer.alloc(4 * 1024 ** 2));
  const [batch] = await api("transfer", { ...transfer, sources: [{ ...folder, path: "batch" }] });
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
  const completed = await finish(batch);
  assert.equal(completed.state, "done");
  assert.equal(completed.stats?.transferring, undefined);
  assert.equal(completed.stats?.files, undefined);

  mkdirSync(join(root, "from/burst"));
  for (let i = 0; i < 140; i++) writeFileSync(join(root, `from/burst/${i}.txt`), "x");
  writeFileSync(join(root, "from/burst/z.bin"), Buffer.alloc(2 * 1024 ** 2));
  const [burst] = await api("transfer", { ...transfer, sources: [{ ...folder, path: "burst" }] });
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
  assert.equal(files.changed.length, 141);
  const later = await api(`status?job=${burst}&since=${files.revision}`);
  assert.ok(later.files.changed.length <= 1, JSON.stringify(later.files.changed));
  assert.equal((await api("jobs"))[0].stats.files, undefined);
  assert.equal((await finish(burst)).state, "done");
});
