import { useEffect, useRef, useState } from "react";
import { api } from "./client";
import { join, type Job, type Place } from "./model";

interface Upload { file: File; place: Place; overwrite: boolean }

// Unlike crypto.randomUUID, this also works without HTTPS.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");

// The server closes the connection on an upload it gave up on, often before the
// browser has read why. The history knows.
async function explain(id: string, reason: Error) {
  const job = await api<Job>(`jobs/${id}`).catch(() => undefined);
  if (job?.state === "stopped" || job?.state === "done") return;
  throw job?.errors.length ? new Error(job.errors[0]) : reason;
}

async function send({ file, place, overwrite }: Upload) {
  const id = newId();
  const query = new URLSearchParams({ id, remote: place.remote, path: join(place.path, file.name), overwrite: String(overwrite) });
  try {
    const response = await fetch(`/api/upload?${query}`, {
      method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file,
    });
    if (!response.ok) throw new Error((await response.json()).error);
  } catch (err) {
    await explain(id, err as Error);
  }
}

// Files this tab still has to send, one after another. Closing it drops them.
export function useUploads(sent: () => void) {
  const queue = useRef<Upload[]>([]);
  const busy = useRef(false);
  const done = useRef(sent);
  done.current = sent;
  const [waiting, setWaiting] = useState(0);
  const [current, setCurrent] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  async function work() {
    busy.current = true;
    for (let next = queue.current.shift(); next; next = queue.current.shift()) {
      const { name } = next.file;
      setCurrent(name);
      setWaiting(queue.current.length);
      await send(next).catch(err => setErrors(old => [...old, `${name}: ${err.message}`]));
      done.current();
    }
    busy.current = false;
    setCurrent("");
  }

  useEffect(() => {
    if (!current) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [current]);

  return {
    current, waiting, errors,
    add(files: File[], place: Place, overwrite: boolean) {
      queue.current.push(...files.map(file => ({ file, place, overwrite })));
      setWaiting(queue.current.length);
      if (!busy.current) void work();
    },
    cancelWaiting() {
      queue.current = [];
      setWaiting(0);
    },
    dismiss: () => setErrors([]),
  };
}
