import { z } from "zod";

export const transfersRange = { min: 1, max: 64 };

// A host name or IP address as browsers send it, without the port. Empty if it is neither.
export function hostname(value: string) {
  const host = value.split(":").length > 2 && !value.startsWith("[") ? `[${value}]` : value;
  if (/[\s/\\?#@*]/.test(host)) return "";
  try {
    return new URL(`http://${host}`).hostname;
  } catch {
    return "";
  }
}
export const hostList = (value: string) => value.split(",").map(host => host.trim()).filter(Boolean);

export const settings = z.strictObject({
  theme: z.enum(["original", "modern", "mono"]),
  accent: z.string().regex(/^$|^#[\da-fA-F]{6}$/, "Use #RRGGBB or leave blank"),
  glow: z.boolean(),
  sound: z.boolean(),
  density: z.enum(["auto", "compact", "comfortable"]),
  fontSize: z.int().min(12).max(20),
  historyWidth: z.int().max(9999).refine(n => n === 0 || n >= 400, "Use 0 for full width, or 400–9999"),
  leftRemote: z.string(),
  rightRemote: z.string(),
  showHidden: z.boolean(),
  parallelJobs: z.int().min(1).max(16),
  transfers: z.int().min(transfersRange.min).max(transfersRange.max),
  retries: z.int().min(1).max(10),
  overwrite: z.boolean(),
  pollMs: z.int().min(500).max(30000),
  allowedHosts: z.string().refine(value => hostList(value).every(hostname),
    "Use host names or IP addresses, separated by commas"),
});
export type Settings = z.infer<typeof settings>;
export type Key = keyof Settings;
export const defaults: Settings = {
  theme: "original", accent: "", glow: true, sound: false,
  density: "auto", fontSize: 15, historyWidth: 900, leftRemote: "", rightRemote: "",
  showHidden: true, parallelJobs: 1, transfers: 4, retries: 3, overwrite: false, pollMs: 1500,
  allowedHosts: "",
};
export const keys = Object.keys(defaults) as Key[];
export const envName = (key: Key) => `RCMD_${key.replace(/[A-Z]/g, c => `_${c}`).toUpperCase()}`;
export interface Config {
  values: Settings;
  file: Settings;
  environment: Partial<Record<Key, string>>;
}

export const filename = z.string().min(1).refine(
  name => ![".", ".."].includes(name) && !/[/\\\0]/.test(name),
  "Expected a single file or folder name",
);
export const location = z.object({
  remote: z.string().min(1).regex(/^[^:,/\\\0]+$/),
  path: z.string().refine(p => !p || p.split("/").every(n => filename.safeParse(n).success), "Invalid path"),
});
export const bookmark = location.extend({
  name: z.string().trim().min(1),
  pinned: z.boolean(),
});
export type Bookmark = z.infer<typeof bookmark>;
export type BookmarkChange = { action: "save" | "remove"; item: Bookmark };
export const source = location.extend({ path: location.shape.path.nonempty(), dir: z.boolean() });
export const transfer = z.object({
  action: z.enum(["copy", "move"]),
  sources: z.array(source).min(1),
  destination: location,
  overwrite: z.boolean().optional(),
  transfers: settings.shape.transfers.optional(),
});
export type Place = z.infer<typeof location>;
export type Source = z.infer<typeof source>;
export type Transfer = z.infer<typeof transfer>;
// The files a browser may be able to show, by extension. Everything else is
// previewed as text. Whether a format really plays is up to the browser.
const mediaTypes: Record<string, string> = {
  apng: "image/apng", avif: "image/avif", bmp: "image/bmp", gif: "image/gif", heic: "image/heic",
  ico: "image/x-icon", jpeg: "image/jpeg", jpg: "image/jpeg", png: "image/png", svg: "image/svg+xml",
  tif: "image/tiff", tiff: "image/tiff", webp: "image/webp",
  avi: "video/x-msvideo", m4v: "video/mp4", mkv: "video/x-matroska", mov: "video/quicktime", mp4: "video/mp4",
  ogv: "video/ogg", webm: "video/webm",
  aac: "audio/aac", flac: "audio/flac", m4a: "audio/mp4", mp3: "audio/mpeg", oga: "audio/ogg",
  ogg: "audio/ogg", opus: "audio/ogg", wav: "audio/wav",
  pdf: "application/pdf",
};
export function mediaType(path: string) {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return Object.hasOwn(mediaTypes, extension) ? mediaTypes[extension] : undefined;
}

// How much of a text file the preview reads at first, and at most.
export const textLimit = { first: 64 * 1024, most: 4 * 1024 * 1024 };
export interface TextPreview { text: string; truncated: boolean; binary: boolean }

export const join = (path: string, name: string) => path ? `${path}/${name}` : name;
export const address = (item: Place) => `${item.remote}:${item.path}`;
export const basename = (item: Place) => item.path.split("/").at(-1)!;
export interface Entry extends Source { name: string; size: number; modified: string }
// Everything inside a folder. Some remotes do not know the size of every file.
export interface FolderSize { count: number; bytes: number; sizeless?: number }
export interface ActiveFile { name: string; size: number; bytes: number }
export interface TransferFile extends ActiveFile {
  state: "pending" | "active" | "done" | "failed";
  revision?: number;
}
export interface Stats {
  bytes: number; totalBytes: number; speed: number; transfers: number;
  totalTransfers: number; errors: number; eta: number | null;
  transferring?: ActiveFile[];
  files?: TransferFile[];
  progressError?: string;
}
export interface Job {
  id: string;
  // An upload's source is the file it writes. The browser sends the content.
  action: "copy" | "move" | "delete" | "rename" | "upload";
  // Where an upload collects the file before renaming it.
  partial?: string;
  source: Source;
  target?: Place;
  state: "queued" | "running" | "done" | "failed" | "stopped";
  stopping?: boolean;
  created: number;
  finished?: number;
  stats?: Stats;
  errors: string[];
  acknowledged?: boolean;
  retryOf?: string;
  options: Pick<Settings, "overwrite" | "retries" | "transfers">;
}

export interface JobStatus {
  total: number;
  queued: number;
  failed: number;
  completed?: string;
  running: Job[];
  files: Record<string, { revision: number; changed: TransferFile[] }>;
}
export const isActive = (job: Job) => job.state === "queued" || job.state === "running";
export const isFlagged = (job: Job) => job.state === "failed" && !job.acknowledged;
export const isUnfinished = (job: Job) => job.state === "failed" || job.state === "stopped";
// Only the browser that sent an upload has its content.
export const isRetryable = (job: Job) => isUnfinished(job) && job.action !== "upload";
export function retryable(jobs: Job[]) {
  const retried = new Set(jobs.map(job => job.retryOf));
  return jobs.filter(job => isRetryable(job) && !retried.has(job.id));
}
export const brief = ({ stats, ...job }: Job): Job => {
  if (stats) {
    const { files, ...rest } = stats;
    stats = rest;
  }
  return { ...job, stats, errors: job.errors.slice(0, 1) };
};

const changedFiles = (files: TransferFile[], since = 0) => ({
  revision: files.reduce((max, f) => Math.max(max, f.revision ?? 0), 0),
  changed: files.filter(f => (f.revision ?? Infinity) > since),
});

function lastFinished(jobs: Job[]) {
  let last: Job | undefined;
  for (const job of jobs) if (job.finished && job.finished > (last?.finished ?? 0)) last = job;
  return last;
}

// What the monitor needs on every poll: the running jobs, oldest first, and
// their files. Those are limited to the ones changed since the revision the
// client already holds for each job.
export function summarize(newestFirst: Job[], known: Record<string, number> = {}): JobStatus {
  const running = newestFirst.filter(j => j.state === "running").reverse();
  const files: JobStatus["files"] = {};
  for (const { id, stats } of running) if (stats?.files) files[id] = changedFiles(stats.files, known[id]);
  return {
    total: newestFirst.length,
    queued: newestFirst.filter(j => j.state === "queued").length,
    failed: newestFirst.filter(isFlagged).length,
    completed: lastFinished(newestFirst)?.id,
    running: running.map(brief),
    files,
  };
}

export interface Preflight {
  files: number;
  bytes: number;
  unknownSizes: number;
  same: number;
  conflicts: number;
  examples: string[];
  conflictPaths: string[];
  missing: string[];
  overwrite: boolean;
}
