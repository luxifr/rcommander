import { useEffect, useRef, useState } from "react";
import { type Job, type JobStatus, type Place, type TransferFile } from "./model";
import { playSfx } from "./components/evangelion/sfx";

export async function api<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST", signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`API unavailable (${response.status})`);
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error);
  return payload;
}

export const fileUrl = (kind: "download" | "preview", { remote, path }: Place) =>
  `/api/${kind}?${new URLSearchParams({ remote, path })}`;

// Hands the file to the browser, which saves it and shows its own progress.
export function download(place: Place) {
  const link = document.createElement("a");
  link.href = fileUrl("download", place);
  link.download = "";
  link.click();
}

type Status = JobStatus & { revision: number };
type KnownFiles = Map<string, { since: number; files: Map<string, TransferFile> }>;

// The server only sends files that changed. Completes the running jobs from
// what earlier polls returned, and returns what to hold for the next one.
function mergeFiles({ running, files: updates }: Status, held: KnownFiles) {
  const known: KnownFiles = new Map();
  for (const { id, stats } of running) {
    const update = updates[id];
    if (!stats || !update) continue;
    const files = new Map(held.get(id)?.files);
    for (const file of update.changed) files.set(file.name, file);
    known.set(id, { since: update.revision, files });
    stats.files = [...files.values()];
  }
  return known;
}

export function useJobs(interval: number) {
  const [status, setStatus] = useState<Status>({ revision: 0, total: 0, queued: 0, failed: 0, running: [], files: {} });
  const [offline, setOffline] = useState("");
  const [generation, reload] = useState(0);
  const known = useRef<KnownFiles>(new Map());
  useEffect(() => {
    let live = true;
    let timer: number;
    async function poll() {
      try {
        const held = known.current;
        const since = JSON.stringify(Object.fromEntries(Array.from(held, ([id, { since }]) => [id, since])));
        const next = await api<Status>(held.size ? `status?known=${encodeURIComponent(since)}` : "status");
        if (!live) return;
        known.current = mergeFiles(next, held);
        setStatus(next);
        setOffline("");
      } catch (err) {
        if (live) setOffline(String(err));
      }
      if (live) timer = window.setTimeout(() => void poll(), interval);
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [generation, interval]);
  useEffect(() => {
    document.title = `${status.failed ? `(${status.failed} failed) ` : ""}RCommander`;
    if (status.failed) playSfx("alert");
  }, [status.failed]);
  return { ...status, offline, refresh: () => reload(n => n + 1) };
}

export function useHistory({ revision, running, offline }: ReturnType<typeof useJobs>) {
  const [jobs, setJobs] = useState<Job[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api<Job[]>("jobs").then(list => {
      if (live) { setJobs(list); setError(""); }
    }).catch(err => { if (live) setError(String(err)); });
    return () => { live = false; };
  }, [revision, offline]);
  // Live progress comes from the status poll, not from the list.
  const live = new Map(running.map(job => [job.id, job]));
  return { jobs: jobs?.map(job => live.get(job.id) ?? job), error };
}

export function bytes(n: number) {
  if (n < 0) return "—";
  const i = Math.min(5, Math.floor(Math.log2(Math.max(1, n)) / 10));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${["B", "KiB", "MiB", "GiB", "TiB", "PiB"][i]}`;
}

export function formatEta(eta: number, units = 4) {
  const seconds = Math.floor(eta);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours % 24}h`);
  if (minutes) parts.push(`${minutes % 60}m`);
  parts.push(`${seconds % 60}s`);
  return parts.slice(0, units).join(" ");
}

export const narrow = matchMedia("(max-width: 800px)");
export function useMobile() {
  const [mobile, set] = useState(narrow.matches);
  useEffect(() => {
    const update = () => set(narrow.matches);
    narrow.addEventListener("change", update);
    return () => narrow.removeEventListener("change", update);
  }, []);
  return mobile;
}
