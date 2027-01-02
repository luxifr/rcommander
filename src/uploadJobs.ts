import type { Readable } from "node:stream";
import { config } from "./config.ts";
import { begin, Conflict, record, settle } from "./jobs.ts";
import { address, join, type Job, type Place, type Source } from "./model.ts";
import { discard, params, rc, stat, write } from "./rclone.ts";

const parent = (path: string) => path.split("/").slice(0, -1).join("/");
// How long a folder upload waits for its next file. The browser sends them back
// to back, so a longer silence means that it is gone.
const gapLimit = 2 * 60 * 1000;

const partialName = (id: string, path: string) => join(parent(path), `.rcommander-upload-${id}.part`);

async function checkTarget(file: Place, overwrite: boolean) {
  const found = await stat(file);
  if (found?.IsDir) throw new Conflict(`A folder already exists at ${address(file)}`);
  if (found && !overwrite) throw new Conflict(`Already exists: ${address(file)}`);
}

// Adds to the job's progress. A folder's files all count towards one total.
function count(job: Job, body: Readable) {
  const stats = job.stats!;
  body.on("data", (chunk: Buffer) => {
    stats.bytes += chunk.length;
    stats.speed = stats.bytes / Math.max(1, (Date.now() - job.created) / 1000);
    stats.eta = Math.max(0, stats.totalBytes - stats.bytes) / stats.speed;
  });
}

// Collects the file under a temporary name, so that an upload that breaks off
// never touches what is already there.
async function store(job: Job, file: Place, size: number, body: Readable, signal: AbortSignal) {
  const { retries, overwrite } = job.options;
  const partial = { remote: file.remote, path: job.partial! };
  try {
    const written = write(partial, body, size, retries, signal);
    count(job, body);
    await written;
    signal.throwIfAborted();
    await rc("operations/movefile", {
      srcFs: `${file.remote}:`, srcRemote: partial.path, dstFs: params(file).fs, dstRemote: file.path,
      _config: { Immutable: !overwrite, IgnoreTimes: overwrite, LowLevelRetries: retries },
    });
    delete job.partial;
  } catch (err) {
    await discard(partial).then(() => { delete job.partial; },
      left => console.error(`Could not remove ${address(partial)}: ${left}`));
    throw err;
  }
}

const reason = (err: unknown, body: Readable) =>
  body.readableAborted ? "The browser stopped sending the file." : String(err);

function uploadJob(id: string, source: Source, overwrite: boolean, totalTransfers: number, totalBytes: number): Job {
  const { retries, transfers } = config.values;
  return {
    id, action: "upload", source, state: "running", created: Date.now(), errors: [],
    options: { retries, transfers, overwrite },
    stats: { bytes: 0, totalBytes, speed: 0, transfers: 0, totalTransfers, errors: 0, eta: null },
  };
}

// Receives one file and records it in the history. Resolves once it is settled.
export async function receive(id: string, file: Source, size: number, overwrite: boolean, body: Readable) {
  await checkTarget(file, overwrite);
  const job = { ...uploadJob(id, file, overwrite, 1, size), partial: partialName(id, file.path) };
  const signal = begin(job);
  try {
    await store(job, file, size, body, signal);
    job.stats!.transfers = 1;
    job.state = "done";
  } catch (err) {
    job.state = signal.aborted ? "stopped" : "failed";
    if (!signal.aborted) job.errors.push(reason(err, body));
  }
  settle(job);
  return job;
}

// A folder arrives as one request per file, all under one job.
interface Folder {
  job: Job;
  signal: AbortSignal;
  // Files that were sent, whether or not they could be stored.
  received: Set<string>;
  busy: boolean;
  idle?: NodeJS.Timeout;
}
const folders = new Map<string, Folder>();

function finish({ job, idle }: Folder, state: "done" | "failed" | "stopped") {
  clearTimeout(idle);
  folders.delete(job.id);
  job.state = state;
  settle(job);
}

function awaitNext(folder: Folder) {
  folder.idle = setTimeout(() => {
    folder.job.errors.push("The browser stopped sending the folder.");
    finish(folder, "failed");
  }, gapLimit).unref();
}

interface FolderRequest {
  files: number;
  bytes: number;
  overwrite: boolean;
  // Folders without files, which no upload would create.
  empty: string[];
}

export async function openFolder(id: string, target: Source, { files, bytes, overwrite, empty }: FolderRequest) {
  const found = await stat(target);
  if (found && !found.IsDir) throw new Conflict(`A file already exists at ${address(target)}`);
  const job = uploadJob(id, target, overwrite, files, bytes);
  const folder: Folder = { job, signal: begin(job), received: new Set(), busy: false };
  folders.set(id, folder);
  // While a file arrives, its request settles the job. Deferred, so that
  // stopping several jobs finishes before the queue moves on.
  folder.signal.addEventListener("abort", () => queueMicrotask(() => {
    if (!folder.busy) finish(folder, "stopped");
  }));
  try {
    for (const path of empty) await rc("operations/mkdir", params({ remote: target.remote, path }));
  } catch (err) {
    job.errors.push(String(err));
    finish(folder, "failed");
    throw err;
  }
  awaitNext(folder);
}

function claim(id: string, path: string) {
  const folder = folders.get(id);
  if (!folder || folder.signal.aborted) throw new Conflict("This folder upload is no longer running");
  if (!path.startsWith(`${folder.job.source.path}/`)) throw new Conflict("This file is outside the folder");
  if (folder.busy) throw new Conflict("Another file of this folder is still arriving");
  if (folder.received.has(path)) throw new Conflict("This file was already received");
  clearTimeout(folder.idle);
  folder.busy = true;
  folder.received.add(path);
  return folder;
}

// Receives one of a folder's files. One that fails leaves the others to carry on.
export async function receiveMember(id: string, path: string, size: number, body: Readable) {
  const folder = claim(id, path);
  const { job, signal } = folder;
  const file = { remote: job.source.remote, path };
  const before = job.stats!.bytes;
  let error: string | undefined;
  try {
    job.partial = partialName(id, path);
    // A restart has to know what to remove.
    record();
    await checkTarget(file, job.options.overwrite);
    await store(job, file, size, body, signal);
    job.stats!.transfers++;
  } catch (err) {
    job.stats!.bytes = before;
    if (!signal.aborted) {
      error = reason(err, body);
      job.stats!.errors++;
      job.errors.push(`${path.slice(job.source.path.length + 1)}: ${error}`);
    }
  }
  folder.busy = false;
  if (signal.aborted) {
    finish(folder, "stopped");
    return { state: "stopped" as const };
  }
  awaitNext(folder);
  return error ? { state: "failed" as const, error } : { state: "done" as const };
}

// The browser has nothing more to send. Does nothing if the job already ended.
export function closeFolder(id: string, cancelled: boolean) {
  const folder = folders.get(id);
  if (!folder) return;
  if (folder.busy) throw new Conflict("A file of this folder is still arriving");
  const { job, received } = folder;
  const total = job.stats!.totalTransfers;
  const missing = total - received.size;
  if (cancelled) return finish(folder, "stopped");
  if (missing) job.errors.push(`${missing} of ${total} files were not sent`);
  finish(folder, job.errors.length ? "failed" : "done");
}
