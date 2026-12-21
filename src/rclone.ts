import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join as diskPath } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { address, basename, join, type Entry, type Job, type Place, type Stats, type TransferFile } from "./model.ts";

let socketPath: string;

export async function startDaemon() {
  const directory = mkdtempSync(diskPath(tmpdir(), "rcommander-"));
  socketPath = diskPath(directory, "rc.sock");
  const child = spawn("rclone", [
    "rcd", "--rc-addr", socketPath, "--rc-no-auth", "--ask-password=false",
  ], { stdio: "inherit" });
  process.on("exit", () => {
    child.kill();
    rmSync(socketPath, { force: true });
    rmdirSync(directory);
  });
  process.on("SIGTERM", () => process.exit());
  process.on("SIGINT", () => process.exit());
  child.on("exit", (code, signal) => {
    console.error("rclone rcd stopped:", signal || code);
    process.exit(1);
  });
  for (let attempt = 0; attempt < 200 && !existsSync(socketPath); attempt++) await wait(50);
  await rc("rc/noop");
}

export function rc<T>(endpoint: string, body: object = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath, path: `/${endpoint}`, method: "POST",
      headers: { "Content-Type": "application/json" }, timeout: 120000,
    }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { text += chunk; });
      res.on("error", reject);
      res.on("end", () => {
        try {
          const response = JSON.parse(text);
          if (res.statusCode === 200) resolve(response);
          else reject(new Error(response.error || `${endpoint}: HTTP ${res.statusCode}`));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error(`${endpoint} timed out`)));
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

export const params = (place: Place) => ({ fs: `${place.remote}:`, remote: place.path });
export async function remotes() {
  return (await rc<{ remotes: string[] }>("config/listremotes")).remotes ?? [];
}
interface Item { Name: string; Size: number; IsDir: boolean; ModTime: string }
export async function list(place: Place): Promise<Entry[]> {
  const { list } = await rc<{ list: Item[] }>("operations/list", {
    ...params(place), opt: { noMimeType: true },
  });
  return list.map(item => ({
    remote: place.remote, path: join(place.path, item.Name), name: item.Name,
    size: item.Size, dir: item.IsDir, modified: item.ModTime,
  }));
}

interface Status {
  finished: boolean;
  success: boolean;
  error: string;
  output?: { error?: string[]; differ?: string[] };
}

async function inventory(source: Place) {
  const { list } = await rc<{ list: { Path: string; Size: number }[] }>("operations/list", {
    fs: address(source), remote: "", opt: { recurse: true, filesOnly: true, noMimeType: true, noModTime: true },
  });
  return new Map(list.map(item => [item.Path, item.Size]));
}

async function matchingFiles(source: Place, target: Place) {
  const { match } = await rc<{ match: string[] }>("sync/copy", {
    srcFs: address(source), dstFs: address(target), match: true,
    _config: { DryRun: true, Immutable: false },
  });
  return new Set(match);
}

async function planFiles(source: Place, target: Place, overwrite: boolean) {
  const sizes = await inventory(source);
  const { item } = await rc<{ item: Item | null }>("operations/stat", params(target));
  if (item?.IsDir) {
    // Immutable copies never replace existing paths. With overwrite enabled,
    // use rclone's own comparison rather than guessing from size or timestamp.
    const skip = overwrite ? await matchingFiles(source, target) : (await inventory(target)).keys();
    for (const name of skip) sizes.delete(name);
  }
  const files = new Map<string, TransferFile>();
  for (const [name, size] of [...sizes].sort(([a], [b]) => a.localeCompare(b))) {
    files.set(name, { name, size, bytes: 0, state: "pending" });
  }
  return files;
}

interface CompletedFile { name: string; size: number; bytes: number; checked: boolean; error: string }

async function reconcile(files: TransferFile[], job: Job, target: Place) {
  if (job.action === "move") {
    const remaining = await inventory(job.source);
    return files.filter(file => !remaining.has(file.name));
  }
  if (job.options.overwrite) {
    const matches = await matchingFiles(job.source, target);
    return files.filter(file => matches.has(file.name));
  }
  const copied = await inventory(target);
  return files.filter(file => copied.get(file.name) === file.size);
}

async function updateFiles(files: Map<string, TransferFile>, job: Job, target: Place, stats: Stats) {
  const active = new Map(stats.transferring?.map(file => [file.name, file]));
  let done = 0;
  for (const file of files.values()) if (file.state === "done") done++;
  if (stats.transfers > done || stats.errors) {
    const { transferred } = await rc<{ transferred: CompletedFile[] }>("core/transferred", { group: job.id });
    for (const { name, size, bytes, error, checked } of transferred ?? []) {
      if (checked || files.get(name)?.state === "done") continue;
      files.set(name, { name, size: size < 0 && !error ? bytes : size,
        bytes: error || size < 0 ? bytes : size, state: error ? "failed" : "done" });
      if (!error) done++;
    }
    // core/transferred retains only the last ~100 records. Reconcile bursts
    // against the remotes instead of guessing which pending files finished.
    if (stats.transfers > done && transferred?.length >= 100) {
      const pending = [...files.values()].filter(f => f.state === "pending" && !active.has(f.name));
      for (const file of await reconcile(pending, job, target)) {
        files.set(file.name, { ...file, state: "done", bytes: Math.max(0, file.size) });
      }
    }
  }
  for (const file of active.values()) {
    if (!files.has(file.name)) files.set(file.name, { ...file, state: "pending", bytes: 0 });
  }
  stats.files = Array.from(files.values(), file => {
    const current = active.get(file.name);
    return current ? { ...current, state: "active" } : file;
  });
  if (stats.files.length) {
    // rclone's totals can still be growing while it walks the source.
    stats.totalTransfers = files.size;
    stats.transfers = stats.files.filter(f => f.state === "done").length;
    stats.totalBytes = stats.files.some(f => f.size < 0) ? -1 : stats.files.reduce((n, f) => n + f.size, 0);
    stats.bytes = stats.files.reduce((n, f) => n + f.bytes, 0);
  }
}

export async function execute(job: Job) {
  const { action, source, target, options } = job;
  const op = action === "copy" ? "copy" : "move";
  let method: string;
  let body: object;
  if (!target) {
    method = source.dir ? "operations/purge" : "operations/deletefile";
    body = params(source);
  } else if (source.dir) {
    method = `sync/${op}`;
    body = {
      srcFs: address(source), dstFs: address(target), error: true, differ: !options.overwrite,
      createEmptySrcDirs: true, deleteEmptySrcDirs: op === "move",
    };
  } else {
    method = `operations/${op}file`;
    body = {
      srcFs: `${source.remote}:`, srcRemote: source.path,
      dstFs: `${target.remote}:`, dstRemote: target.path,
    };
  }
  let files: Map<string, TransferFile> | undefined;
  let progressError: string | undefined;
  if (target && source.dir && action !== "rename") {
    try {
      files = await planFiles(source, target, options.overwrite);
    } catch (err) {
      progressError = `File inventory unavailable: ${err}`;
      console.error(progressError);
    }
  }
  const { jobid } = await rc<{ jobid: number }>(method, {
    ...body, _async: true, _group: job.id,
    _config: { Transfers: options.transfers, Immutable: !options.overwrite, LowLevelRetries: options.retries },
  });
  for (let poll = 0; ; poll++) {
    const status = await rc<Status>("job/status", { jobid });
    const { checking, ...stats } = await rc<Stats & { checking?: string[] }>(
      "core/stats", { group: job.id, short: status.finished },
    );
    if (stats.transferring?.length) {
      stats.transferring = stats.transferring.map(({ name, size, bytes }) => ({
        name: source.dir ? name : basename(source), size, bytes,
      }));
    }
    if (files && target && !status.finished) {
      try {
        await updateFiles(files, job, target, stats);
      } catch (err) {
        // Keep monitoring the running RC job even if a progress-only read fails.
        progressError = `File progress unavailable: ${err}`;
        console.error(progressError);
        files = undefined;
      }
    }
    if (progressError && !status.finished) stats.progressError = progressError;
    job.stats = stats;
    if (status.finished) {
      if (!status.success || job.stats.errors) {
        const { transferred } = await rc<{ transferred: { name: string; error: string }[] }>(
          "core/transferred", { group: job.id },
        );
        for (const file of transferred ?? []) {
          if (file.error) job.errors.push(`${file.name}: ${file.error}`);
        }
        for (const name of status.output?.error ?? []) job.errors.push(`Failed: ${name}`);
        for (const name of status.output?.differ ?? []) job.errors.push(`Existing file differs: ${name}`);
        throw new Error(status.error || `${job.stats.errors} rclone errors`);
      }
      return;
    }
    await wait(poll === 0 ? 50 : 500);
  }
}
