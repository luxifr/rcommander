import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import { type Job } from "../src/model.ts";

const size = 3 * 1024 ** 2;

// Stands in for rclone on PATH and forwards to the real one. While the file
// "fault" exists, connections for the endpoint it names are dropped, after
// rclone has handled them.
const proxy = (rclone: string, root: string) => `#!${process.execPath}
const http = require("node:http"), fs = require("node:fs"), { spawn } = require("node:child_process");
const args = process.argv.slice(2), i = args.indexOf("--rc-addr") + 1;
const front = args[i], socketPath = args[i] = front + ".real";
const child = spawn(${JSON.stringify(rclone)}, args, { stdio: "inherit" });
process.on("SIGTERM", () => { child.kill(); fs.rmSync(socketPath, { force: true }); process.exit(); });
const fault = ${JSON.stringify(join(root, "fault"))}, log = ${JSON.stringify(join(root, "dropped"))};
const timer = setInterval(() => {
  if (!fs.existsSync(socketPath)) return;
  clearInterval(timer);
  http.createServer((req, res) => {
    req.pipe(http.request({ socketPath, path: req.url, method: req.method, headers: req.headers }, up => {
      if (fs.existsSync(fault) && req.url === "/" + fs.readFileSync(fault, "utf8")) {
        fs.appendFileSync(log, req.url + "\\n");
        up.resume();
        return req.socket.destroy();
      }
      res.writeHead(up.statusCode, up.headers);
      up.pipe(res);
    }));
  }).listen(front);
}, 20);
`;

async function setup(t: TestContext, port: number) {
  const root = mkdtempSync(join(tmpdir(), "rc-life-"));
  t.after(() => rmSync(root, { recursive: true }));
  for (const dir of ["bin", "data", "from", "to"]) mkdirSync(join(root, dir));
  const rclone = execFileSync("sh", ["-c", "command -v rclone"], { encoding: "utf8" }).trim();
  writeFileSync(join(root, "bin/rclone"), proxy(rclone, root));
  chmodSync(join(root, "bin/rclone"), 0o755);
  writeFileSync(join(root, "rclone.conf"), ["from", "to"].map(name =>
    `[${name}]\ntype = alias\nremote = ${join(root, name)}\n`).join("\n"));
  const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: {
      PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}`, HOME: root, PORT: String(port), HOST: "127.0.0.1",
      RCMD_DATA: join(root, "data"), RCLONE_CONFIG: join(root, "rclone.conf"), RCLONE_BWLIMIT_FILE: "1M",
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  t.after(async () => { if (server.exitCode === null && server.kill()) await once(server, "exit"); });
  await Promise.race([once(server.stdout, "data"), once(server, "exit").then(() => {
    throw new Error("API exited before ready");
  })]);
  async function api(path: string, body?: unknown) {
    const res = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method: body ? "POST" : "GET", body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error);
    return payload;
  }
  async function until(id: string, ready: (job: Job) => unknown): Promise<Job> {
    for (let n = 0; n < 150; n++) {
      const job = await api(`jobs/${id}`);
      if (ready(job)) return job;
      await wait(100);
    }
    throw new Error(`Timeout: ${JSON.stringify(await api(`jobs/${id}`))}`);
  }
  const copy = (...names: string[]): Promise<string[]> => {
    for (const name of names) writeFileSync(join(root, "from", name), Buffer.alloc(size));
    return api("transfer", {
      action: "copy", destination: { remote: "to", path: "" },
      sources: names.map(path => ({ remote: "from", path, dir: false })),
    });
  };
  const finished = (job: Job) => job.finished;
  return { root, api, until, copy, finished };
}

test("stopping ends running and queued jobs, lets the rest continue and allows retry", async t => {
  const { root, api, until, copy, finished } = await setup(t, 18790);
  const [first, second, third] = await copy("a", "b", "c");
  await until(first, job => job.stats?.bytes);
  await api(`jobs/${second}/stop`, {});
  await api(`jobs/${first}/stop`, {});
  const stopped = await until(first, finished);
  assert.equal(stopped.state, "stopped");
  assert.equal(stopped.stopping, undefined);
  assert.deepEqual(stopped.errors, []);
  assert.equal(existsSync(join(root, "to/a")), false);
  assert.equal((await until(third, finished)).state, "done");
  const skipped = await api(`jobs/${second}`);
  assert.equal(skipped.state, "stopped");
  assert.equal(skipped.stats, undefined);
  assert.equal(existsSync(join(root, "to/b")), false);
  await assert.rejects(api(`jobs/${third}/stop`, {}), /Already finished/);
  const [retry] = await api(`jobs/${first}/retry`, {});
  assert.equal((await until(retry, finished)).state, "done");
  assert.equal(readFileSync(join(root, "to/a")).length, size);
});

test("stopping everything never starts a queued job", async t => {
  const { root, api, until, copy, finished } = await setup(t, 18794);
  const ids = await copy("a", "b", "c");
  await until(ids[0], job => job.stats?.bytes);
  const { revision } = await api("status");
  await api("jobs/stop", { ids });
  for (const id of ids) assert.equal((await until(id, finished)).state, "stopped");
  for (const name of ["a", "b", "c"]) assert.equal(existsSync(join(root, "to", name)), false);
  const status = await api("status");
  assert.equal(status.queued, 0);
  assert.ok(status.revision > revision);
  await assert.rejects(api("jobs/stop", { ids }), /Already finished/);

  const retries = await api("jobs/retry", { ids: [ids[2], ids[0]] });
  assert.equal(retries.length, 2);
  const attempts = await Promise.all(retries.map((id: string) => api(`jobs/${id}`)));
  assert.deepEqual(attempts.map(job => job.retryOf), [ids[0], ids[2]]);
  await assert.rejects(api("jobs/retry", { ids: [ids[0], ids[2]] }), /Nothing to retry/);
  for (const id of retries) assert.equal((await until(id, finished)).state, "done");
  assert.equal(existsSync(join(root, "to/b")), false);
});

test("bulk acknowledge clears flags for the selected failures only", async t => {
  const { api, until, finished } = await setup(t, 18795);
  const ids: string[] = await api("delete", ["x", "y", "z"].map(path => ({ remote: "from", path, dir: false })));
  for (const id of ids) assert.equal((await until(id, finished)).state, "failed");
  await api("jobs/ack", { ids: ids.slice(0, 2) });
  assert.equal((await api("status")).failed, 1);
  assert.equal((await api(`jobs/${ids[2]}`)).acknowledged, undefined);
});

test("losing contact with rclone neither fails a live transfer nor starts the next one", async t => {
  const { root, until, copy, finished } = await setup(t, 18791);
  const [first, second] = await copy("a", "b");
  await until(first, job => job.stats?.bytes);
  writeFileSync(join(root, "fault"), "job/status");
  const waiting = await until(first, job => job.stats?.progressError);
  assert.equal(waiting.state, "running");
  assert.equal((await until(second, () => true)).state, "queued");
  rmSync(join(root, "fault"));
  const done = await until(first, finished);
  assert.equal(done.state, "done", done.errors.join("\n"));
  assert.equal(done.stats?.progressError, undefined);
  assert.equal((await until(second, finished)).state, "done");
});

test("a transfer whose start reply is lost is stopped before it is reported failed", async t => {
  const { root, until, copy, finished } = await setup(t, 18792);
  writeFileSync(join(root, "fault"), "operations/copyfile");
  const [id] = await copy("a");
  assert.equal((await until(id, finished)).state, "failed");
  assert.match(readFileSync(join(root, "dropped"), "utf8"), /copyfile/);
  await wait(size / 1024 ** 2 * 1000 + 1000);
  assert.equal(existsSync(join(root, "to/a")), false);
});

test("an unwritable journal keeps the server up and does not start unrecorded jobs", async t => {
  const { root, api, until, copy, finished } = await setup(t, 18793);
  const [first, second] = await copy("a", "b");
  await until(first, job => job.stats?.bytes);
  const blocker = join(root, "data/jobs.json.tmp");
  mkdirSync(blocker);
  assert.equal((await until(first, finished)).state, "done");
  const failed = await until(second, finished);
  assert.equal(failed.state, "failed");
  assert.match(failed.errors.join(), /Not started/);
  assert.equal(existsSync(join(root, "to/b")), false);
  await assert.rejects(api(`jobs/${second}/retry`, {}));
  rmSync(blocker, { recursive: true });
  for (let n = 0; n < 80; n++) {
    const states = JSON.parse(readFileSync(join(root, "data/jobs.json"), "utf8")).map((j: Job) => j.state);
    if (states.join() === "done,failed") return;
    await wait(100);
  }
  assert.fail("Journal was not rewritten after the disk recovered");
});

test("preflight predicts what the transfer then does, including immutable timestamp conflicts", async t => {
  const { root, api, until, finished } = await setup(t, 18796);
  const odd = "a [1] {x}*?.txt";
  const put = (path: string, content: string, seconds = 1e9) => {
    writeFileSync(join(root, path), content);
    utimesSync(join(root, path), seconds, seconds);
  };
  for (const dir of ["from/set/sub", "to/set/sub"]) mkdirSync(join(root, dir), { recursive: true });
  for (const side of ["from", "to"]) {
    put(`${side}/set/same`, "same");
    put(`${side}/${odd}`, "same");
    put(`${side}/set/sub/touched`, "same", side === "from" ? 1e9 : 1.1e9);
    put(`${side}/set/differs`, side);
  }
  put("from/set/sub/new", "12345");
  put("from/loose", "123");
  const file = (path: string) => ({ remote: "from", path, dir: false });
  const request = { action: "copy", destination: { remote: "to", path: "" },
    sources: [{ remote: "from", path: "set", dir: true }, file(odd), file("loose"), file("gone")] };
  const report = await api("preflight", request);
  assert.deepEqual({ ...report, examples: report.examples.sort() }, {
    files: 2, bytes: 8, unknownSizes: 0, same: 2, conflicts: 2, missing: ["from:gone"], overwrite: false,
    examples: ["set/differs", "set/sub/touched"],
  });
  assert.equal(existsSync(join(root, "to/loose")), false);
  assert.equal(existsSync(join(root, "to/set/sub/new")), false);
  await assert.rejects(api("preflight", { ...request, destination: { remote: "from", path: "" } }), /overlaps/);
  const fresh = await api("preflight", { ...request, sources: [file("loose")], destination: { remote: "to", path: "not/yet" } });
  assert.deepEqual([fresh.files, fresh.conflicts], [1, 0]);

  const [folder, single] = await api("transfer", { ...request, sources: request.sources.slice(0, 2) });
  const done = await until(folder, finished);
  assert.equal(done.state, "failed");
  assert.match(done.errors.join("\n"), /differs/);
  assert.match(done.errors.join("\n"), /touched/);
  assert.doesNotMatch(done.errors.join("\n"), /set\/same|: same/);
  assert.equal(readFileSync(join(root, "to/set/sub/new"), "utf8"), "12345");
  assert.equal((await until(single, finished)).state, "done");

  const { file: values } = await api("config");
  await fetch("http://127.0.0.1:18796/api/config", { method: "PUT", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ file: { ...values, overwrite: true }, overrides: [] }) });
  const replacing = await api("preflight", { ...request, sources: request.sources.slice(0, 1) });
  assert.deepEqual([replacing.files, replacing.same, replacing.conflicts, replacing.examples], [1, 3, 1, ["set/differs"]]);
});
