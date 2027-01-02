import { existsSync, readFileSync } from "node:fs";
import { join as diskPath } from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWrite, config, data } from "./config.ts";
import { address, basename, isActive, join, retryable, type Job, type Place, type Transfer } from "./model.ts";
import { discard, execute } from "./rclone.ts";

const journal = diskPath(data, "jobs.json");
export let jobs: Job[] = existsSync(journal) ? JSON.parse(readFileSync(journal, "utf8")) : [];
// Tells clients when to refetch the history. Starting from the clock keeps it
// from repeating after a restart.
export let revision = Date.now();
function save(records = jobs) {
  revision++;
  atomicWrite(journal, JSON.stringify(records, (key, value) =>
    key === "files" || key === "transferring" ? undefined : value));
}
export class Conflict extends Error {}

// Writes down what changed about a job that the caller carries out itself.
export const record = () => save();

export function clearHistory(ids: Set<string>) {
  const kept = jobs.filter(job => !ids.has(job.id) || isActive(job));
  save(kept);
  jobs = kept;
}

function contains(a: Place, b: Place) {
  return a.remote === b.remote && (a.path === b.path || b.path.startsWith(`${a.path}/`));
}
type Request = Pick<Job, "action" | "source" | "target" | "retryOf">;

export function plan({ sources, destination, action }: Transfer): Request[] {
  const targets = new Set<string>();
  return sources.map(source => {
    const target = { ...destination, path: join(destination.path, basename(source)) };
    if (targets.has(target.path)) throw new Conflict(`Duplicate destination: ${address(target)}`);
    targets.add(target.path);
    if (sources.some(other => other !== source && contains(other, source))) {
      throw new Conflict(`Already included: ${address(source)}`);
    }
    if (sources.some(other => contains(other, target) || contains(target, other))) {
      throw new Conflict(`Destination overlaps a source: ${address(target)}`);
    }
    return { action, source, target };
  });
}

// Keeps working from memory while the disk is unavailable. A restart before
// the retry succeeds flags the job as interrupted rather than replaying it.
function saveSoon() {
  try {
    save();
  } catch (err) {
    console.error(`Journal write failed, retrying: ${err}`);
    setTimeout(saveSoon, 5000).unref();
  }
}

const overlaps = (a: Place, b: Place) => contains(a, b) || contains(b, a);
const touched = ({ source, target }: Job): Place[] => target ? [source, target] : [source];
// A copy only reads its source. Everything else changes all the paths it names.
const changed = (job: Job) => job.action === "copy" && job.target ? [job.target] : touched(job);
const conflict = (a: Job, b: Job) =>
  changed(a).some(p => touched(b).some(q => overlaps(p, q))) ||
  changed(b).some(p => touched(a).some(q => overlaps(p, q)));

const running = new Map<string, AbortController>();
// Uploads run as long as the browser sends, and take no slot from the queue.
const uploads = new Map<string, AbortController>();

// Adds a job that the caller carries out itself, if its paths are free.
export function begin(job: Job) {
  // Browsers send a request again if the connection closes early, which would
  // restart an upload that was just stopped.
  if (jobs.some(other => other.id === job.id)) throw new Conflict("This upload was already received");
  if (jobs.some(other => isActive(other) && conflict(other, job))) {
    throw new Conflict(`In use by another operation: ${address(job.source)}`);
  }
  jobs.push(job);
  try {
    save();
  } catch (err) {
    jobs.pop();
    throw err;
  }
  const controller = new AbortController();
  uploads.set(job.id, controller);
  return controller.signal;
}

export function settle(job: Job) {
  delete job.stopping;
  delete job.stats?.files;
  delete job.stats?.transferring;
  delete job.stats?.progressError;
  job.finished = Date.now();
  running.delete(job.id);
  uploads.delete(job.id);
  saveSoon();
  drain();
}
async function run(job: Job) {
  const controller = new AbortController();
  running.set(job.id, controller);
  job.state = "running";
  try {
    try {
      save();
    } catch (err) {
      throw new Error(`Not started, could not write the journal: ${err}`);
    }
    await execute(job, controller.signal);
    job.state = "done";
  } catch (err) {
    if (controller.signal.aborted) job.state = "stopped";
    else {
      job.state = "failed";
      job.errors.push(String(err));
    }
  }
  settle(job);
}

// Starts queued jobs in order while there are free slots. One that shares
// paths with an earlier unfinished job waits, so the outcome is the same as
// running them one by one.
export function drain() {
  const earlier: Job[] = [];
  for (const job of jobs) {
    if (running.size >= config.values.parallelJobs) return;
    if (!isActive(job)) continue;
    if (job.state === "queued" && !earlier.some(other => conflict(other, job))) void run(job);
    earlier.push(job);
  }
}

export function stop(ids: Set<string>) {
  const active = jobs.filter(job => ids.has(job.id) && isActive(job));
  if (!active.length) throw new Conflict("Already finished");
  const queued = active.filter(job => job.state === "queued");
  // Settle the queue in this same tick, before the drain can pick from it.
  for (const job of active) {
    if (job.state === "running") {
      job.stopping = true;
      (running.get(job.id) ?? uploads.get(job.id))?.abort();
      revision++;
    }
  }
  if (!queued.length) return;
  for (const job of queued) {
    job.state = "stopped";
    job.finished = Date.now();
  }
  try {
    save();
  } catch (err) {
    for (const job of queued) {
      job.state = "queued";
      delete job.finished;
    }
    throw err;
  }
  drain();
}

export function enqueue(requests: Request[], {
  retried = [], overwrite = config.values.overwrite, transfers = config.values.transfers,
}: {
  retried?: Job[]; overwrite?: boolean; transfers?: number;
} = {}) {
  const { retries } = config.values;
  const added: Job[] = requests.map(request => ({
    ...request, id: randomUUID(), created: Date.now(), state: "queued", errors: [],
    options: { transfers, retries, overwrite },
  }));
  jobs.push(...added);
  try {
    acknowledge(retried);
  } catch (err) {
    jobs.splice(-added.length);
    throw err;
  }
  drain();
  return added.map(j => j.id);
}

export function acknowledge(reviewed: Job[]) {
  const previous = reviewed.map(job => job.acknowledged);
  for (const job of reviewed) job.acknowledged = true;
  try {
    save();
  } catch (err) {
    reviewed.forEach((job, i) => { job.acknowledged = previous[i]; });
    throw err;
  }
}

export function retry(ids: Set<string>) {
  const again = retryable(jobs).filter(job => ids.has(job.id));
  if (!again.length) throw new Conflict("Nothing to retry. See the latest attempts.");
  return enqueue(again.map(({ action, source, target, id }) => ({ action, source, target, retryOf: id })), { retried: again });
}

export function recover() {
  for (const job of jobs) {
    if (job.state === "running") {
      job.state = "failed";
      job.finished = Date.now();
      job.errors.push("Server interrupted. Check destination before retrying.");
      delete job.stopping;
      saveSoon();
    }
    if (job.partial) {
      const partial = { remote: job.source.remote, path: job.partial };
      discard(partial).then(() => { delete job.partial; saveSoon(); },
        err => console.error(`Could not remove ${address(partial)}: ${err}`));
    }
  }
  drain();
}
