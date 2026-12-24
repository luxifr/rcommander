import { z } from "zod";

export const settings = z.strictObject({
  theme: z.enum(["original", "modern", "mono"]),
  accent: z.string().regex(/^$|^#[\da-fA-F]{6}$/, "Use #RRGGBB or leave blank"),
  glow: z.boolean(),
  sound: z.boolean(),
  density: z.enum(["auto", "compact", "comfortable"]),
  fontSize: z.int().min(12).max(20),
  leftRemote: z.string(),
  rightRemote: z.string(),
  showHidden: z.boolean(),
  transfers: z.int().min(1).max(64),
  retries: z.int().min(1).max(10),
  overwrite: z.boolean(),
  pollMs: z.int().min(500).max(30000),
});
export type Settings = z.infer<typeof settings>;
export type Key = keyof Settings;
export const defaults: Settings = {
  theme: "original", accent: "", glow: true, sound: false,
  density: "auto", fontSize: 15, leftRemote: "", rightRemote: "",
  showHidden: true, transfers: 4, retries: 3, overwrite: false, pollMs: 1500,
};
export const keys = Object.keys(defaults) as Key[];
export const envName = (key: Key) => `RCMD_${key.replace(/[A-Z]/g, c => `_${c}`).toUpperCase()}`;
export interface Config {
  values: Settings;
  file: Settings;
  overrides: Key[];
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
});
export type Place = z.infer<typeof location>;
export type Source = z.infer<typeof source>;
export type Transfer = z.infer<typeof transfer>;
export const join = (path: string, name: string) => path ? `${path}/${name}` : name;
export const address = (item: Place) => `${item.remote}:${item.path}`;
export const basename = (item: Place) => item.path.split("/").at(-1)!;
export interface Entry extends Source { name: string; size: number; modified: string }
export interface ActiveFile { name: string; size: number; bytes: number }
export interface TransferFile extends ActiveFile {
  state: "pending" | "active" | "done" | "failed";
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
  action: "copy" | "move" | "delete" | "rename";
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
