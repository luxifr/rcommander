import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { type Job } from "../src/model.ts";
import { finished, setup } from "./harness.ts";

const size = 3 * 1024 ** 2;

type Api = Awaited<ReturnType<typeof setup>>["api"];
const copier = (root: string, api: Api) => (...names: string[]): Promise<string[]> => {
  for (const name of names) writeFileSync(join(root, "from", name), Buffer.alloc(size));
  return api("transfer", {
    action: "copy", destination: { remote: "to", path: "" },
    sources: names.map(path => ({ remote: "from", path, dir: false })),
  });
};

test("stopping ends running and queued jobs, lets the rest continue and allows retry", async t => {
  const { root, api, until } = await setup(t);
  const copy = copier(root, api);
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
  const { root, api, until } = await setup(t);
  const copy = copier(root, api);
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

test("parallel jobs fill the free slots, follow the setting at once and stop separately", async t => {
  const { root, api, until } = await setup(t, { settings: "parallelJobs: 2\n" });
  const [first, second, third, fourth] = await copier(root, api)("a", "b", "c", "d");
  for (const id of [first, second]) await until(id, job => job.stats?.bytes);
  const { running, queued } = await api("status");
  assert.deepEqual([running.map((job: Job) => job.id), queued], [[first, second], 2]);
  const { file: values } = await api("config");
  await api("config", { file: { ...values, parallelJobs: 3 } }, "PUT");
  assert.equal((await api(`jobs/${third}`)).state, "running");
  assert.equal((await api(`jobs/${fourth}`)).state, "queued");
  await api(`jobs/${second}/stop`, {});
  assert.equal((await until(second, finished)).state, "stopped");
  for (const id of [first, third, fourth]) assert.equal((await until(id, finished)).state, "done");
  assert.equal(existsSync(join(root, "to/b")), false);
});

test("a job waits for earlier ones that use its paths while unrelated jobs overtake it", async t => {
  const { root, api, until } = await setup(t, { env: { RCMD_PARALLEL_JOBS: "4" } });
  mkdirSync(join(root, "from/set"));
  writeFileSync(join(root, "from/set/big"), Buffer.alloc(size));
  writeFileSync(join(root, "from/other"), "x");
  const [copy] = await api("transfer", { action: "copy", destination: { remote: "to", path: "" },
    sources: [{ remote: "from", path: "set", dir: true }] });
  const [remove] = await api("delete", [{ remote: "from", path: "set/big", dir: false }]);
  const [unrelated] = await api("delete", [{ remote: "from", path: "other", dir: false }]);
  assert.equal((await until(unrelated, finished)).state, "done");
  assert.equal((await api(`jobs/${copy}`)).state, "running");
  assert.equal((await api(`jobs/${remove}`)).state, "queued");
  assert.equal((await until(remove, finished)).state, "done");
  assert.equal((await api(`jobs/${copy}`)).state, "done");
  assert.equal(readFileSync(join(root, "to/set/big")).length, size);
  assert.equal(existsSync(join(root, "from/set/big")), false);
});

test("bulk acknowledge clears flags for the selected failures only", async t => {
  const { api, until } = await setup(t);
  const ids: string[] = await api("delete", ["x", "y", "z"].map(path => ({ remote: "from", path, dir: false })));
  for (const id of ids) assert.equal((await until(id, finished)).state, "failed");
  await api("jobs/ack", { ids: ids.slice(0, 2) });
  assert.equal((await api("status")).failed, 1);
  assert.equal((await api(`jobs/${ids[2]}`)).acknowledged, undefined);
});

test("losing contact with rclone neither fails a live transfer nor starts the next one", async t => {
  const { api, root, until } = await setup(t, { faults: true });
  const copy = copier(root, api);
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

test("a file that has not read any data yet does not blank the overall progress", async t => {
  const { api, root, until } = await setup(t, { faults: true });
  mkdirSync(join(root, "from/set"));
  writeFileSync(join(root, "from/set/a-small"), "x");
  writeFileSync(join(root, "from/set/b-big"), Buffer.alloc(size));
  writeFileSync(join(root, "unstarted"), "");
  const [id] = await api("transfer", { action: "copy", destination: { remote: "to", path: "" },
    sources: [{ remote: "from", path: "set", dir: true }] });
  const { stats } = await until(id, job => job.stats?.files?.[0].state === "done" && job.stats.transferring?.length);
  assert.equal(stats?.bytes, 1);
  assert.equal(stats?.totalBytes, size + 1);
  assert.deepEqual(stats?.files?.map(file => file.bytes), [1, 0]);
  await api(`jobs/${id}/stop`, {});
  await until(id, finished);
});

test("a transfer whose start reply is lost is stopped before it is reported failed", async t => {
  const { api, root, until } = await setup(t, { faults: true });
  const copy = copier(root, api);
  writeFileSync(join(root, "fault"), "operations/copyfile");
  const [id] = await copy("a");
  assert.equal((await until(id, finished)).state, "failed");
  assert.match(readFileSync(join(root, "dropped"), "utf8"), /copyfile/);
  await wait(size / 1024 ** 2 * 1000 + 1000);
  assert.equal(existsSync(join(root, "to/a")), false);
});

test("an unwritable journal keeps the server up and does not start unrecorded jobs", async t => {
  const { root, api, until } = await setup(t);
  const copy = copier(root, api);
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
  const { root, api, until } = await setup(t);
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
  const conflicts = ["set/differs", "set/sub/touched"];
  assert.deepEqual({ ...report, examples: report.examples.sort(), conflictPaths: report.conflictPaths.sort() }, {
    files: 2, bytes: 8, unknownSizes: 0, same: 2, conflicts: 2, missing: ["from:gone"], overwrite: false,
    examples: conflicts, conflictPaths: conflicts,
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
  await api("config", { file: { ...values, overwrite: true } }, "PUT");
  const replacing = await api("preflight", { ...request, sources: request.sources.slice(0, 1) });
  assert.deepEqual([replacing.files, replacing.same, replacing.conflicts, replacing.examples], [1, 3, 1, ["set/differs"]]);
});

for (const overwrite of [true, false]) test(`preflight and queued transfers honor overwrite=${overwrite}`, async t => {
  const { root, api, until } = await setup(t, { settings: `overwrite: ${!overwrite}` });
  const action = overwrite ? "copy" : "move";
  const request = { action, destination: { remote: "to", path: "" },
    sources: [{ remote: "from", path: "batch", dir: true }] };
  const paths = Array.from({ length: 24 }, (_, i) => `conflict-${i}`);
  const put = (side: string, name: string, content: string) => {
    const path = join(root, side, "batch", name);
    writeFileSync(path, content);
    utimesSync(path, 1e9, 1e9);
  };
  for (const side of ["from", "to"]) {
    mkdirSync(join(root, side, "batch"));
    put(side, "matching", "same");
    for (const name of paths) put(side, name, side === "from" ? "replacement" : "original");
  }
  put("from", "new", "new file");
  put("to", "destination-only", "keep");

  assert.equal((await api("preflight", request)).overwrite, !overwrite);
  const report = await api("preflight", { ...request, overwrite });
  assert.equal(report.overwrite, overwrite);
  assert.equal(report.same, 1);
  assert.equal(report.conflicts, paths.length);
  assert.equal(report.files, overwrite ? paths.length + 1 : 1);
  assert.deepEqual(report.conflictPaths.sort(), paths.map(name => `batch/${name}`).sort());
  for (const endpoint of ["preflight", "transfer"]) {
    await assert.rejects(api(endpoint, { ...request, overwrite: "true" }), /expected boolean/i);
  }

  const [blocker] = await copier(root, api)("blocker");
  const [id] = await api("transfer", { ...request, overwrite });
  const [omitted] = await api("transfer", request);
  const queued = await api(`jobs/${id}`);
  assert.equal(queued.state, "queued");
  assert.equal(queued.options.overwrite, report.overwrite);
  assert.equal((await api(`jobs/${omitted}`)).options.overwrite, !overwrite);
  const { file } = await api("config");
  assert.equal(file.overwrite, !overwrite);
  await api("config", { file: { ...file, overwrite } }, "PUT");
  await api("config", { file }, "PUT");
  await api("jobs/stop", { ids: [blocker, omitted] });

  assert.equal((await until(id, finished)).state, overwrite ? "done" : "failed");
  for (const name of paths) {
    assert.equal(readFileSync(join(root, "to/batch", name), "utf8"), overwrite ? "replacement" : "original");
    assert.equal(existsSync(join(root, "from/batch", name)), true);
  }
  assert.equal(readFileSync(join(root, "to/batch/destination-only"), "utf8"), "keep");
  assert.equal(readFileSync(join(root, "to/batch/new"), "utf8"), "new file");
  assert.equal(existsSync(join(root, "from/batch/new")), action === "copy");
});

test("queued transfers keep their concurrency override or the configured default", async t => {
  const { root, api, until } = await setup(t, { settings: "transfers: 5" });
  const request = {
    action: "copy", destination: { remote: "to", path: "" },
    sources: [{ remote: "from", path: "file.txt", dir: false }],
  };
  writeFileSync(join(root, "from/file.txt"), "file");
  for (const transfers of [0, 65, 1.5, "2"]) {
    await assert.rejects(api("transfer", { ...request, transfers }), /at transfers/);
  }

  const [blocker] = await copier(root, api)("blocker");
  const [overridden] = await api("transfer", { ...request, transfers: 2 });
  const [inherited] = await api("transfer", request);
  assert.equal((await api(`jobs/${overridden}`)).state, "queued");
  const { file } = await api("config");
  assert.equal(file.transfers, 5);
  await api("config", { file: { ...file, transfers: 9 } }, "PUT");
  await api(`jobs/${blocker}/stop`, {});

  for (const [id, transfers] of [[overridden, 2], [inherited, 5]] as const) {
    const job = await until(id, finished);
    assert.equal(job.state, "done");
    assert.equal(job.options.transfers, transfers);
  }
});
