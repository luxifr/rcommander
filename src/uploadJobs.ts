import type { Readable } from "node:stream";
import { config } from "./config.ts";
import { begin, Conflict, settle } from "./jobs.ts";
import { address, join, type Job, type Place, type Source } from "./model.ts";
import { discard, params, rc, stat, write } from "./rclone.ts";

const parent = (path: string) => path.split("/").slice(0, -1).join("/");

async function checkTarget(file: Place, overwrite: boolean) {
  const found = await stat(file);
  if (found?.IsDir) throw new Conflict(`A folder already exists at ${address(file)}`);
  if (found && !overwrite) throw new Conflict(`Already exists: ${address(file)}`);
}

function count(job: Job, body: Readable) {
  const started = Date.now();
  const stats = job.stats!;
  body.on("data", (chunk: Buffer) => {
    stats.bytes += chunk.length;
    stats.speed = stats.bytes / Math.max(1, (Date.now() - started) / 1000);
    stats.eta = (stats.totalBytes - stats.bytes) / stats.speed;
  });
}

// Collects the file under a temporary name, so that an upload that breaks off
// never touches what is already there.
async function store(job: Job, body: Readable, signal: AbortSignal) {
  const { remote } = job.source;
  const { retries, overwrite } = job.options;
  const partial = { remote, path: job.partial! };
  try {
    const written = write(partial, body, job.stats!.totalBytes, retries, signal);
    count(job, body);
    await written;
    signal.throwIfAborted();
    await rc("operations/movefile", {
      srcFs: `${remote}:`, srcRemote: partial.path, dstFs: params(job.source).fs, dstRemote: job.source.path,
      _config: { Immutable: !overwrite, IgnoreTimes: overwrite, LowLevelRetries: retries },
    });
    delete job.partial;
  } catch (err) {
    await discard(partial).then(() => { delete job.partial; },
      left => console.error(`Could not remove ${address(partial)}: ${left}`));
    throw err;
  }
}

// Receives one file and records it in the history. Resolves once it is settled.
export async function receive(id: string, file: Source, size: number, overwrite: boolean, body: Readable) {
  await checkTarget(file, overwrite);
  const { retries, transfers } = config.values;
  const job: Job = {
    id, action: "upload", source: file, state: "running", created: Date.now(), errors: [],
    partial: join(parent(file.path), `.rcommander-upload-${id}.part`),
    options: { retries, transfers, overwrite },
    stats: { bytes: 0, totalBytes: size, speed: 0, transfers: 0, totalTransfers: 1, errors: 0, eta: null },
  };
  const signal = begin(job);
  try {
    await store(job, body, signal);
    job.stats!.transfers = 1;
    job.state = "done";
  } catch (err) {
    job.state = signal.aborted ? "stopped" : "failed";
    if (!signal.aborted) job.errors.push(body.readableAborted ? "The browser stopped sending the file." : String(err));
  }
  settle(job);
  return job;
}
