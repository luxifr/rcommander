import { useEffect, useState } from "react";
import { api, bytes } from "./client";
import { EvaSwitch } from "./controls";
import { Confirm } from "./Dialog";
import { useTransferDefaults } from "./FileDialogs";
import type { DialogProps } from "./modal";
import { address, join, type Entry, type Place } from "./model";
import type { Picked, PickedFolder } from "./picked";
import type { Sending } from "./uploads";

interface Found {
  // What is at each path below the destination, and whether it is a folder.
  there: Map<string, boolean>;
  error?: string;
}

// Lists the destination, and inside the folders that are to be merged into it.
async function look(place: Place, folders: PickedFolder[]): Promise<Found> {
  const there = new Map<string, boolean>();
  const add = (entries: Entry[]) => {
    for (const { path, dir } of entries) there.set(place.path ? path.slice(place.path.length + 1) : path, dir);
  };
  try {
    add(await api<Entry[]>("list", place));
    for (const { name } of folders) {
      if (there.get(name)) add(await api<Entry[]>("list", { ...place, path: join(place.path, name), recursive: true }));
    }
    return { there };
  } catch (err) {
    return { there, error: String(err) };
  }
}

function useExisting(place: Place, folders: PickedFolder[]) {
  const [found, set] = useState<Found>();
  useEffect(() => {
    let live = true;
    void look(place, folders).then(result => { if (live) set(result); });
    return () => { live = false; };
  }, [place, folders]);
  return found;
}

// Splits what was picked by what is already there under the same names.
function sort({ files, folders }: Picked, there: Found["there"], overwrite: boolean) {
  const conflicts: string[] = [];
  const blocked: string[] = [];
  function wanted(path: string) {
    const dir = there.get(path);
    if (dir) blocked.push(path);
    else if (dir === false) conflicts.push(path);
    return dir === undefined || !dir && overwrite;
  }
  const sent: Sending[] = files.filter(file => wanted(file.name)).map(file => ({ file }));
  for (const folder of folders) {
    if (there.get(folder.name) === false) {
      blocked.push(folder.name);
      continue;
    }
    const members = folder.files.filter(({ path }) => wanted(path));
    const empty = folder.empty.filter(path => !there.has(path));
    if (members.length || empty.length) sent.push({ name: folder.name, files: members, empty });
  }
  return { conflicts, blocked, sent };
}

// How many files and bytes a selection holds.
function measure(uploads: Sending[]) {
  const files = uploads.flatMap(upload => "file" in upload ? [upload.file] : upload.files.map(({ file }) => file));
  return { files: files.length, bytes: files.reduce((n, f) => n + f.size, 0) };
}

function Names({ names, children }: { names: string[]; children: string }) {
  return !!names.length && <details>
    <summary className="alarm">{names.length} {children}</summary>
    <ul className="conflict-paths">{names.map(name => <li key={name}>{name}</li>)}</ul>
  </details>;
}

function Summary({ picked, sorted: { conflicts, blocked, sent }, overwrite, existing }: {
  picked: Picked; sorted: ReturnType<typeof sort>; overwrite: boolean; existing: Found | undefined;
}) {
  const total = picked.files.length + picked.folders.reduce((n, folder) => n + folder.files.length, 0);
  const chosen = measure(sent);
  return <div className="preflight" role="status">
    {!existing ? "Checking the folder…" : <strong>{chosen.files} of {total} files to upload · {bytes(chosen.bytes)}</strong>}
    {picked.folders.length > 0 && <div>Folders: {picked.folders.map(folder => folder.name).join(", ")}</div>}
    {existing?.error && <div className="problem">Could not check ahead: {existing.error}</div>}
    <Names names={conflicts}>{overwrite ? "existing files will be replaced" : "existing files will be skipped"}</Names>
    <Names names={blocked}>skipped, because a file and a folder have the same name</Names>
    {picked.unreadable.length > 0 && <div className="alarm">Could not be read, so skipped: {picked.unreadable.join(", ")}</div>}
  </div>;
}

export function UploadDialog({ modal: { place, picked }, app }: DialogProps<"Upload">) {
  const [options, setOptions] = useTransferDefaults(app.fail);
  const existing = useExisting(place, picked.folders);
  const overwrite = !!options?.overwrite;
  const sorted = sort(picked, existing?.there ?? new Map(), overwrite);
  const label = "Overwrite existing files";
  return <>
    <h3>To · {address(place)}/</h3>
    <Summary picked={picked} sorted={sorted} overwrite={overwrite} existing={existing} />
    {options && <div className="transfer-options">
      <label className="transfer-overwrite">
        <EvaSwitch label={label} value={overwrite} change={value => setOptions({ ...options, overwrite: value })} />
        {label}
      </label>
    </div>}
    <p>Closing or reloading this tab stops the upload.</p>
    <Confirm busy={false} disabled={!options || !existing || !sorted.sent.length} cancel={() => app.show()} confirm={() => {
      app.upload(sorted.sent, place, overwrite);
      app.show();
    }}>Confirm Upload</Confirm>
  </>;
}
