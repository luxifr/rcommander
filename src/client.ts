import { useEffect, useRef, useState } from "react";
import { type Job, type JobStatus, type TransferFile } from "./model";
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

type Status = JobStatus & { revision: number };
export function useJobs(interval: number) {
  const [status, setStatus] = useState<Status>({ revision: 0, total: 0, queued: 0, failed: 0 });
  const [offline, setOffline] = useState("");
  const [generation, reload] = useState(0);
  const known = useRef<{ job: string; since: number; files: Map<string, TransferFile> } | undefined>(undefined);
  useEffect(() => {
    let live = true;
    let timer: number;
    async function poll() {
      try {
        const held = known.current;
        const next = await api<Status>(held ? `status?job=${held.job}&since=${held.since}` : "status");
        if (!live) return;
        const { latest, files } = next;
        if (latest?.stats && files) {
          const merged = new Map(held?.job === latest.id ? held.files : []);
          for (const file of files.changed) merged.set(file.name, file);
          known.current = { job: latest.id, since: files.revision, files: merged };
          latest.stats.files = [...merged.values()];
        } else known.current = undefined;
        setStatus(next);
        setOffline("");
      } catch (err) {
        if (live) setOffline(String(err));
      }
      if (live) timer = window.setTimeout(poll, interval);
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

export function useHistory({ revision, latest, offline }: ReturnType<typeof useJobs>) {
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
  return { jobs: jobs?.map(job => job.id === latest?.id ? latest : job), error };
}

export function bytes(n: number) {
  if (n < 0) return "—";
  const i = Math.min(5, Math.floor(Math.log2(Math.max(1, n)) / 10));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${["B", "KiB", "MiB", "GiB", "TiB", "PiB"][i]}`;
}

export function formatEta(eta: number) {
  const seconds = Math.floor(eta);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  const parts = [];
  if (days) parts.push(`${days}d`);
  if (hours) parts.push(`${hours % 24}h`);
  if (minutes) parts.push(`${minutes % 60}m`);
  parts.push(`${seconds % 60}s`);
  return parts.join(" ");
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
