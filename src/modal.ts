import type { Config, Job, Place, Settings, Source } from "./model";
import type { useJobs } from "./client";
import type { Picked } from "./picked";
import type { Sending } from "./uploads";

export const keys = {
  F1: "Help", F2: "Download", F3: "View", F4: "Rename", F5: "Copy", F6: "Move", F7: "Mkdir", F8: "Delete", F9: "Settings", F10: "History",
} as const;
export type Action = typeof keys[keyof typeof keys];

interface Jobs { jobs: Job[] }
interface Transfer { sources: Source[]; destination: Place }
// The title of each dialog, and what it needs to know.
interface Modals {
  Help: object;
  Settings: object;
  History: object;
  "Clear history": Jobs;
  "Stop all": Jobs;
  "Retry all": Jobs;
  Stop: { job: Job };
  Retry: { job: Job };
  View: { item: Source & { size?: number } };
  Mkdir: { place: Place; item?: undefined };
  Rename: { place: Place; item: Source };
  Copy: Transfer;
  Move: Transfer;
  Delete: { sources: Source[] };
  Upload: { place: Place; picked: Picked };
}
export type Title = keyof Modals;
export type Modal<T extends Title = Title> = { [K in T]: { title: K } & Modals[K] }[T];

// What dialogs can use of the app around them.
export interface App {
  config: Config;
  remotes: string[];
  mobile: boolean;
  feed: ReturnType<typeof useJobs>;
  // The folder in the active pane.
  place: Place;
  // The saved default, which retries and renames follow.
  overwrite: boolean;
  busy: boolean;
  error: string;
  show: (next?: Modal) => void;
  fail: (error: string) => void;
  // Runs the work, then closes the dialog unless told to stay.
  submit: (work: () => Promise<unknown>, stay?: boolean) => void;
  setConfig: (config: Config) => void;
  preview: (change: Partial<Settings>) => void;
  refresh: () => void;
  unmark: () => void;
  upload: (uploads: Sending[], place: Place, overwrite: boolean) => void;
}
export interface DialogProps<T extends Title> { modal: Modal<T>; app: App }

export const overwriteWarning = (overwrite: boolean) => overwrite
  ? "Existing files may be overwritten." : "Existing files are protected against changes.";
