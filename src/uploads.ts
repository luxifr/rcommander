import { useEffect, useRef, useState } from "react";
import { api } from "./client";
import { join, type Job, type Place } from "./model";
import type { PickedFolder } from "./picked";

// A file by itself, or a folder with what is to be sent of it.
export interface Upload { file: File }
export type Sending = Upload | PickedFolder;
type Queued = Sending & { place: Place; overwrite: boolean };

// Unlike crypto.randomUUID, this also works without HTTPS.
const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, "0")).join("");

// The history knows how a job ended, if the server heard of it.
const lookUp = (id: string) => api<Job>(`jobs/${id}`).catch(() => undefined);

// Sends one file as the body of a request.
async function put(url: string, file: File) {
  const response = await fetch(url, {
    method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: file,
  });
  const result: { state?: string; error?: string } = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

// The server closes the connection on an upload it gave up on, often before the
// browser has read why.
async function sendFile({ file, place, overwrite }: Upload & { place: Place; overwrite: boolean }) {
  const id = newId();
  const query = new URLSearchParams({ id, remote: place.remote, path: join(place.path, file.name), overwrite: String(overwrite) });
  try {
    await put(`/api/upload?${query}`, file);
  } catch (err) {
    const job = await lookUp(id);
    if (job?.state === "stopped" || job?.state === "done") return;
    throw job?.errors.length ? new Error(job.errors[0]) : err;
  }
}

interface Progress {
  // Called before each file. False drops what is left.
  next: (path: string) => boolean;
  report: (message: string) => void;
}

// Sends one of a folder's files. False once the server has ended the job.
async function sendMember(id: string, place: Place, { path, file }: PickedFolder["files"][number], report: Progress["report"]) {
  const query = new URLSearchParams({ remote: place.remote, path: join(place.path, path) });
  try {
    return (await put(`/api/upload/folder/${id}?${query}`, file)).state !== "stopped";
  } catch (err) {
    const job = await lookUp(id);
    if (job?.state === "stopped") return false;
    report(`${path}: ${(err as Error).message}`);
    return !job || job.state === "running";
  }
}

async function sendFolder({ name, files, empty, place, overwrite }: PickedFolder & { place: Place; overwrite: boolean }, { next, report }: Progress) {
  const id = newId();
  await api("upload/folder", {
    id, remote: place.remote, path: join(place.path, name), overwrite,
    files: files.length, bytes: files.reduce((n, { file }) => n + file.size, 0),
    empty: empty.map(path => join(place.path, path)),
  });
  let cancelled = false;
  for (const member of files) {
    cancelled = !next(member.path);
    if (cancelled || !await sendMember(id, place, member, report)) break;
  }
  await api(`upload/folder/${id}/end`, { cancelled });
}

const filesIn = (upload: Queued) => "file" in upload ? 1 : upload.files.length;

// What this tab still has to send, one after another. Closing it drops them.
export function useUploads(sent: () => void) {
  const queue = useRef<Queued[]>([]);
  const busy = useRef(false);
  // Files left of the folder being sent, and whether to drop them.
  const rest = useRef(0);
  const cancelled = useRef(false);
  const done = useRef(sent);
  done.current = sent;
  const [waiting, setWaiting] = useState(0);
  const [current, setCurrent] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const report = (message: string) => setErrors(old => [...old, message]);
  const count = () => setWaiting(queue.current.reduce((n, upload) => n + filesIn(upload), rest.current));

  function next(path: string) {
    if (cancelled.current) return false;
    rest.current--;
    setCurrent(path);
    count();
    return true;
  }

  async function send(upload: Queued) {
    cancelled.current = false;
    if ("file" in upload) {
      setCurrent(upload.file.name);
      count();
      await sendFile(upload);
    } else {
      rest.current = upload.files.length;
      setCurrent(upload.name);
      count();
      await sendFolder(upload, { next, report });
    }
  }

  async function work() {
    busy.current = true;
    for (let upload = queue.current.shift(); upload; upload = queue.current.shift()) {
      const name = "file" in upload ? upload.file.name : upload.name;
      await send(upload).catch(err => report(`${name}: ${err.message}`));
      rest.current = 0;
      done.current();
    }
    busy.current = false;
    setCurrent("");
    count();
  }

  useEffect(() => {
    if (!current) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [current]);

  return {
    current, waiting, errors,
    add(uploads: Sending[], place: Place, overwrite: boolean) {
      queue.current.push(...uploads.map(upload => ({ ...upload, place, overwrite })));
      count();
      if (!busy.current) void work();
    },
    cancelWaiting() {
      queue.current = [];
      cancelled.current = true;
      rest.current = 0;
      setWaiting(0);
    },
    dismiss: () => setErrors([]),
  };
}
