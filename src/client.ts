import { useEffect, useState } from "react";
import { type Job } from "./model";
import { playSfx } from "./components/evangelion/sfx";

export async function api<T>(path: string, body?: unknown, method = body === undefined ? "GET" : "POST"): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`API unavailable (${response.status})`);
  }
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error);
  return payload;
}

export function useJobs(interval: number) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [offline, setOffline] = useState("");
  const [generation, reload] = useState(0);
  useEffect(() => {
    let live = true;
    let timer: number;
    async function poll() {
      try {
        const data = await api<Job[]>("jobs");
        if (!live) return;
        setJobs(data);
        setOffline("");
      } catch (err) {
        if (live) setOffline(String(err));
      }
      if (live) timer = window.setTimeout(poll, interval);
    }
    void poll();
    return () => { live = false; clearTimeout(timer); };
  }, [generation, interval]);
  const failures = jobs.filter(j => j.state === "failed" && !j.acknowledged);
  useEffect(() => {
    document.title = `${failures.length ? `(${failures.length} failed) ` : ""}RCommander`;
    if (failures.length) playSfx("alert");
  }, [failures.length]);
  return { jobs, failures, offline, refresh: () => reload(n => n + 1) };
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
