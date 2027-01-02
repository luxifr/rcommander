import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { request, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join as diskPath } from "node:path";
import { finished, type Readable } from "node:stream";
import { setTimeout as wait } from "node:timers/promises";
import { address, basename, join, type ActiveFile, type Entry, type FolderSize, type Job, type Place, type Stats, type TransferFile } from "./model.ts";

let socketPath: string;
// rclone processes that are receiving an upload.
const receiving = new Set<ChildProcess>();

// rclone answered with an error, as opposed to the request not getting through.
export class RcError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

export async function startDaemon() {
  const directory = mkdtempSync(diskPath(tmpdir(), "rcommander-"));
  socketPath = diskPath(directory, "rc.sock");
  const child = spawn("rclone", [
    "rcd", "--rc-addr", socketPath, "--rc-no-auth", "--rc-serve", "--ask-password=false",
  ], { stdio: "inherit" });
  process.on("exit", () => {
    child.kill();
    for (const upload of receiving) upload.kill("SIGKILL");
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

export function rc<T>(endpoint: string, body: object = {}, signal?: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath, path: `/${endpoint}`, method: "POST",
      headers: { "Content-Type": "application/json" }, timeout: 120000, signal,
    }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { text += chunk; });
      res.on("error", reject);
      res.on("end", () => {
        try {
          const response = JSON.parse(text);
          if (res.statusCode === 200) resolve(response);
          else reject(new RcError(response.error || `${endpoint}: HTTP ${res.statusCode}`, res.statusCode));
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

// Reads a file through rclone's object server, which passes it on as it arrives.
export function serve(place: Place, method: string, headers: IncomingHttpHeaders, signal: AbortSignal) {
  const path = [`[${place.remote}:]`, ...place.path.split("/")].map(encodeURIComponent).join("/");
  return new Promise<IncomingMessage>((resolve, reject) => {
    const { range } = headers;
    const req = request({ socketPath, path: `/${path}`, method, headers: range ? { range } : {}, signal }, resolve);
    req.on("error", reject);
    req.end();
  });
}

export const params = (place: Place) => ({ fs: `${place.remote}:`, remote: place.path });

export async function stat(place: Place) {
  return (await rc<{ item: Item | null }>("operations/stat", params(place))).item;
}

// Writes exactly size bytes of body to a new file. Knowing the size, rclone
// passes them on without buffering the file. It is killed if the body breaks
// off, because ending its input would make a short file look complete.
export function write(place: Place, body: Readable, size: number, retries: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const child = spawn("rclone", [
    "rcat", "--size", String(size), "--low-level-retries", String(retries), "--ask-password=false", address(place),
  ], { stdio: ["pipe", "ignore", "pipe"] });
  receiving.add(child);
  let log = "";
  child.stderr.on("data", chunk => { log = (log + chunk).slice(-2000); });
  // Reported by the exit code.
  child.stdin.on("error", () => {});
  const kill = () => child.kill("SIGKILL");
  signal.addEventListener("abort", kill);
  const unwatch = finished(body, err => { if (err) kill(); });
  body.pipe(child.stdin);
  return new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", code => {
      receiving.delete(child);
      signal.removeEventListener("abort", kill);
      unwatch();
      body.unpipe(child.stdin);
      if (code === 0) resolve();
      else reject(new RcError(log.trim().split("\n").at(-1) || "The upload broke off"));
    });
  });
}

// Removes what an unfinished upload left behind, if anything.
export async function discard(place: Place) {
  if (await stat(place)) await rc("operations/deletefile", params(place));
}
export async function remotes() {
  return (await rc<{ remotes: string[] }>("config/listremotes")).remotes ?? [];
}
interface Item { Path: string; Name: string; Size: number; IsDir: boolean; ModTime: string }
export async function list(place: Place, recurse = false): Promise<Entry[]> {
  const { list } = await rc<{ list: Item[] }>("operations/list", {
    ...params(place), opt: { noMimeType: true, recurse },
  });
  return list.map(item => ({
    remote: place.remote, path: item.Path, name: item.Name,
    size: item.Size, dir: item.IsDir, modified: item.ModTime,
  }));
}

// Walking a large folder can outlast a single request to rclone, so this one is
// polled. Giving up on it stops the walk.
export async function folderSize(place: Place, signal: AbortSignal): Promise<FolderSize> {
  const group = `size-${randomUUID()}`;
  const { jobid } = await rc<{ jobid: number }>("operations/size", { fs: address(place), _async: true, _group: group });
  try {
    for (let poll = 0; ; poll++) {
      const status = await rc<Status>("job/status", { jobid }, signal);
      if (status.finished) {
        if (!status.success) throw new RcError(status.error);
        return status.output as FolderSize;
      }
      await wait(poll === 0 ? 50 : 500, undefined, { signal });
    }
  } finally {
    if (signal.aborted) await rc("job/stop", { jobid }).catch(() => {});
  }
}

interface Status {
  finished: boolean;
  success: boolean;
  error: string;
  output?: Partial<FolderSize> & { error?: string[]; differ?: string[] };
}

async function inventory(source: Place, signal: AbortSignal) {
  const { list } = await rc<{ list: { Path: string; Size: number }[] }>("operations/list", {
    fs: address(source), remote: "", opt: { recurse: true, filesOnly: true, noMimeType: true, noModTime: true },
  }, signal);
  return new Map(list.map(item => [item.Path, item.Size]));
}

async function matchingFiles(source: Place, target: Place, signal: AbortSignal) {
  const { match } = await rc<{ match: string[] }>("sync/copy", {
    srcFs: address(source), dstFs: address(target), match: true,
    _config: { DryRun: true, Immutable: false },
  }, signal);
  return new Set(match);
}

async function planFiles(source: Place, target: Place, overwrite: boolean, signal: AbortSignal) {
  const sizes = await inventory(source, signal);
  const { item } = await rc<{ item: Item | null }>("operations/stat", params(target), signal);
  if (item?.IsDir) {
    // Immutable copies never replace existing paths. With overwrite enabled,
    // use rclone's own comparison rather than guessing from size or timestamp.
    const skip = overwrite ? await matchingFiles(source, target, signal) : (await inventory(target, signal)).keys();
    for (const name of skip) sizes.delete(name);
  }
  const files = new Map<string, TransferFile>();
  for (const [name, size] of [...sizes].sort(([a], [b]) => a.localeCompare(b))) {
    files.set(name, { name, size, bytes: 0, state: "pending" });
  }
  return files;
}

interface CompletedFile { name: string; size: number; bytes: number; checked: boolean; error: string }

async function reconcile(files: TransferFile[], job: Job, target: Place, signal: AbortSignal) {
  if (job.action === "move") {
    const remaining = await inventory(job.source, signal);
    return files.filter(file => !remaining.has(file.name));
  }
  if (job.options.overwrite) {
    const matches = await matchingFiles(job.source, target, signal);
    return files.filter(file => matches.has(file.name));
  }
  const copied = await inventory(target, signal);
  return files.filter(file => copied.get(file.name) === file.size);
}

function countDone(files: Iterable<TransferFile>) {
  let done = 0;
  for (const file of files) if (file.state === "done") done++;
  return done;
}

function completedFile({ name, size, bytes, error }: CompletedFile): TransferFile {
  if (error) return { name, size, bytes, state: "failed" };
  // A file of unknown size turned out to be as large as what was copied.
  const actual = size < 0 ? bytes : size;
  return { name, size: actual, bytes: actual, state: "done" };
}

const waiting = (files: Map<string, TransferFile>, { transferring = [] }: Stats) => {
  const active = new Set(transferring.map(file => file.name));
  return [...files.values()].filter(f => f.state === "pending" && !active.has(f.name));
};

// Moves files that rclone has finished with out of the pending state.
async function recordCompleted(files: Map<string, TransferFile>, job: Job, target: Place, stats: Stats, signal: AbortSignal) {
  const transferred = (await rc<{ transferred: CompletedFile[] | null }>("core/transferred", { group: job.id })).transferred ?? [];
  for (const file of transferred) {
    if (!file.checked && files.get(file.name)?.state !== "done") files.set(file.name, completedFile(file));
  }
  // core/transferred retains only the last ~100 records. Reconcile bursts
  // against the remotes instead of guessing which pending files finished.
  if (transferred.length < 100 || stats.transfers <= countDone(files.values())) return;
  for (const file of await reconcile(waiting(files, stats), job, target, signal)) {
    files.set(file.name, { ...file, state: "done", bytes: Math.max(0, file.size) });
  }
}

const unchanged = (a: TransferFile, b: TransferFile) =>
  a.state === b.state && a.bytes === b.bytes && a.size === b.size;

let revision = 0;
// Files that did not change since the last poll keep their revision.
function listFiles(files: Map<string, TransferFile>, active: Map<string, ActiveFile>, previous: TransferFile[] = []) {
  revision++;
  // Map order is stable, so an index refers to the same file on every poll.
  return Array.from(files.values(), (file, i) => {
    const current = active.get(file.name);
    const next: TransferFile = current ? { ...current, state: "active" } : file;
    const last = previous[i];
    return last && unchanged(last, next) ? last : { ...next, revision };
  });
}

async function updateFiles(files: Map<string, TransferFile>, job: Job, target: Place, stats: Stats, signal: AbortSignal) {
  if (stats.transfers > countDone(files.values()) || stats.errors) await recordCompleted(files, job, target, stats, signal);
  const active = new Map(stats.transferring?.map(file => [file.name, file]));
  for (const file of active.values()) {
    if (!files.has(file.name)) files.set(file.name, { ...file, state: "pending", bytes: 0 });
  }
  stats.files = listFiles(files, active, job.stats?.files);
  if (!stats.files.length) return;
  // rclone's totals can still be growing while it walks the source.
  stats.totalTransfers = files.size;
  stats.transfers = countDone(stats.files);
  stats.totalBytes = stats.files.some(f => f.size < 0) ? -1 : stats.files.reduce((n, f) => n + f.size, 0);
  stats.bytes = stats.files.reduce((n, f) => n + f.bytes, 0);
}

// Losing contact says nothing about the operation itself, so keep asking.
// If the daemon has died, its exit handler stops this process.
async function insist<T>(job: Job, endpoint: string, body: object): Promise<T> {
  while (true) {
    try {
      return await rc<T>(endpoint, body);
    } catch (err) {
      if (err instanceof RcError) throw err;
      const progressError = `Status unavailable, retrying: ${err}`;
      console.error(progressError);
      if (job.stats) job.stats = { ...job.stats, progressError };
      await wait(1000);
    }
  }
}

// The rclone call that carries out a job.
function command({ action, source, target, options }: Job): { method: string; body: object } {
  if (!target) return { method: source.dir ? "operations/purge" : "operations/deletefile", body: params(source) };
  const op = action === "copy" ? "copy" : "move";
  if (source.dir) return {
    method: `sync/${op}`,
    body: {
      srcFs: address(source), dstFs: address(target), error: true, differ: !options.overwrite,
      createEmptySrcDirs: true, deleteEmptySrcDirs: op === "move",
    },
  };
  return {
    method: `operations/${op}file`,
    body: {
      srcFs: `${source.remote}:`, srcRemote: source.path,
      dstFs: `${target.remote}:`, dstRemote: target.path,
    },
  };
}

interface Run {
  finished: boolean;
  // Only folder transfers track files, and only as long as that works.
  files?: Map<string, TransferFile>;
  progressError?: string;
}

function reportProgress(run: Run, problem: string) {
  run.progressError = problem;
  console.error(problem);
}

async function prepare({ action, source, target, options }: Job, signal: AbortSignal): Promise<Run> {
  const run: Run = { finished: false };
  if (!target || !source.dir || action === "rename") return run;
  try {
    run.files = await planFiles(source, target, options.overwrite, signal);
  } catch (err) {
    signal.throwIfAborted();
    reportProgress(run, `File inventory unavailable: ${err}`);
  }
  return run;
}

async function readStats(job: Job, short: boolean): Promise<Stats> {
  const { checking, ...stats } = await insist<Stats & { checking?: string[] }>(
    job, "core/stats", { group: job.id, short },
  );
  if (stats.transferring?.length) {
    // rclone leaves "bytes" out until it has read from a file, which would poison the byte total.
    stats.transferring = stats.transferring.map(({ name, size, bytes = 0 }) => ({
      name: job.source.dir ? name : basename(job.source), size, bytes,
    }));
  }
  return stats;
}

async function trackFiles(run: Run, job: Job, stats: Stats, signal: AbortSignal) {
  if (run.files && job.target) {
    try {
      await updateFiles(run.files, job, job.target, stats, signal);
    } catch (err) {
      // Keep monitoring the running RC job even if a progress-only read fails.
      if (!signal.aborted) reportProgress(run, `File progress unavailable: ${err}`);
      run.files = undefined;
    }
  }
  if (run.progressError) stats.progressError = run.progressError;
}

// Updates the job's stats until rclone is done with it.
async function follow(run: Run, job: Job, jobid: number, signal: AbortSignal) {
  let stopSent = false;
  for (let poll = 0; ; poll++) {
    if (signal.aborted && !stopSent) {
      await insist(job, "job/stop", { jobid });
      stopSent = true;
    }
    const status = await insist<Status>(job, "job/status", { jobid });
    run.finished = status.finished;
    const stats = await readStats(job, run.finished);
    if (!run.finished) await trackFiles(run, job, stats, signal);
    job.stats = stats;
    if (run.finished) return { status, stats };
    await wait(poll === 0 ? 50 : 500);
  }
}

async function fileErrors(job: Job, signal: AbortSignal) {
  const { transferred } = await insist<{ transferred: { name: string; error: string }[] | null }>(
    job, "core/transferred", { group: job.id },
  );
  // Stopping a job cancels its files, which is not worth reporting.
  const expected = (error: string) => signal.aborted && error.includes("context canceled");
  return (transferred ?? []).filter(({ error }) => error && !expected(error));
}

async function collectErrors(job: Job, { output }: Status, signal: AbortSignal) {
  for (const { name, error } of await fileErrors(job, signal)) job.errors.push(`${name}: ${error}`);
  if (!signal.aborted) for (const name of output?.error ?? []) job.errors.push(`Failed: ${name}`);
  for (const name of output?.differ ?? []) job.errors.push(`Existing file differs: ${name}`);
}

export async function execute(job: Job, signal: AbortSignal) {
  const { method, body } = command(job);
  const { overwrite, transfers, retries } = job.options;
  const run = await prepare(job, signal);
  signal.throwIfAborted();
  try {
    const { jobid } = await rc<{ jobid: number }>(method, {
      ...body, _async: true, _group: job.id,
      _config: { Transfers: transfers, Immutable: !overwrite, LowLevelRetries: retries },
    });
    const { status, stats } = await follow(run, job, jobid, signal);
    if (status.success && !stats.errors) return;
    await collectErrors(job, status, signal);
    throw new Error(status.error || `${stats.errors} rclone errors`);
  } catch (err) {
    // The start request may have reached rclone even if its reply did not.
    // Never free its slot, or the paths it uses, while it could still be running.
    if (!run.finished) await insist(job, "job/stopgroup", { group: job.id });
    throw err;
  }
}
