import { existsSync, readFileSync } from "node:fs";
import { join as diskPath } from "node:path";
import { randomUUID } from "node:crypto";
import { atomicWrite, config, data } from "./config.ts";
import { address, basename, join, type Job, type Place, type Transfer } from "./model.ts";
import { execute } from "./rclone.ts";

const journal = diskPath(data, "jobs.json");
export let jobs: Job[] = existsSync(journal) ? JSON.parse(readFileSync(journal, "utf8")) : [];
const save = (records = jobs) => atomicWrite(journal, JSON.stringify(records, (key, value) =>
  key === "files" || key === "transferring" ? undefined : value));
export class Conflict extends Error {}

export function clearHistory(ids: Set<string>) {
  const kept = jobs.filter(job => !ids.has(job.id) || job.state === "queued" || job.state === "running");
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

let busy = false;
async function drain() {
  if (busy) return;
  busy = true;
  // Clearing history can replace the journal while execute() is pending.
  while (true) {
    const job = jobs.find(j => j.state === "queued");
    if (!job) break;
    job.state = "running";
    save();
    try {
      await execute(job);
      job.state = "done";
    } catch (err) {
      job.state = "failed";
      job.errors.push(String(err));
    }
    delete job.stats?.files;
    delete job.stats?.transferring;
    job.finished = Date.now();
    save();
  }
  busy = false;
}

export function enqueue(requests: Request[], previous?: Job) {
  const { transfers, retries, overwrite } = config.values;
  const added: Job[] = requests.map(request => ({
    ...request, id: randomUUID(), created: Date.now(), state: "queued", errors: [],
    options: { transfers, retries, overwrite },
  }));
  jobs.push(...added);
  const wasAcknowledged = previous?.acknowledged;
  if (previous) previous.acknowledged = true;
  try {
    save();
  } catch (err) {
    jobs.splice(-added.length);
    if (previous) previous.acknowledged = wasAcknowledged;
    throw err;
  }
  void drain();
  return added.map(j => j.id);
}

export function acknowledge(job: Job) {
  const previous = job.acknowledged;
  job.acknowledged = true;
  try {
    save();
  } catch (err) {
    job.acknowledged = previous;
    throw err;
  }
}

export function recover() {
  for (const job of jobs) {
    if (job.state === "running") {
      job.state = "failed";
      job.finished = Date.now();
      job.errors.push("Server interrupted. Check destination before retrying.");
      save();
    }
  }
  void drain();
}
