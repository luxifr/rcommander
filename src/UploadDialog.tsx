import { useEffect, useState } from "react";
import { api, bytes } from "./client";
import { EvaSwitch } from "./controls";
import { Confirm } from "./Dialog";
import { useTransferDefaults } from "./FileDialogs";
import type { DialogProps } from "./modal";
import { address, type Entry, type Place } from "./model";

// What is already in the folder, as far as it can be read.
function useExisting(place: Place) {
  const [found, set] = useState<{ entries: Entry[]; error?: string }>();
  useEffect(() => {
    let live = true;
    api<Entry[]>("list", place)
      .then(entries => { if (live) set({ entries }); })
      .catch(err => { if (live) set({ entries: [], error: String(err) }); });
    return () => { live = false; };
  }, [place]);
  return found;
}

// Splits the files by what is already there under their names.
function sort(files: File[], entries: Entry[], overwrite: boolean) {
  const there = new Map(entries.map(entry => [entry.name, entry.dir]));
  const folders = files.filter(file => there.get(file.name) === true);
  const conflicts = files.filter(file => there.get(file.name) === false);
  const skipped = new Set(overwrite ? folders : [...folders, ...conflicts]);
  return { folders, conflicts, sent: files.filter(file => !skipped.has(file)) };
}

function Names({ files, children }: { files: File[]; children: string }) {
  return !!files.length && <details>
    <summary className="alarm">{files.length} {children}</summary>
    <ul className="conflict-paths">{files.map(file => <li key={file.name}>{file.name}</li>)}</ul>
  </details>;
}

function Summary({ total, sorted: { folders, conflicts, sent }, overwrite, existing, folderCount }: {
  total: number; sorted: ReturnType<typeof sort>; overwrite: boolean;
  existing: ReturnType<typeof useExisting>; folderCount: number;
}) {
  return <div className="preflight" role="status">
    {!existing ? "Checking the folder…" : <strong>{sent.length} of {total} files to upload · {bytes(sent.reduce((n, f) => n + f.size, 0))}</strong>}
    {existing?.error && <div className="problem">Could not check ahead: {existing.error}</div>}
    <Names files={conflicts}>{overwrite ? "existing files will be replaced" : "existing files will be skipped"}</Names>
    <Names files={folders}>skipped, because a folder has the same name</Names>
    {folderCount > 0 && <div className="alarm">Folders cannot be uploaded yet. Skipped: {folderCount}</div>}
  </div>;
}

export function UploadDialog({ modal: { place, files, folderCount }, app }: DialogProps<"Upload">) {
  const [options, setOptions] = useTransferDefaults(app.fail);
  const existing = useExisting(place);
  const overwrite = !!options?.overwrite;
  const { folders, conflicts, sent } = sort(files, existing?.entries ?? [], overwrite);
  const label = "Overwrite existing files";
  return <>
    <h3>To · {address(place)}/</h3>
    <Summary total={files.length} sorted={{ folders, conflicts, sent }} overwrite={overwrite}
      existing={existing} folderCount={folderCount} />
    {options && <div className="transfer-options">
      <label className="transfer-overwrite">
        <EvaSwitch label={label} value={overwrite} change={value => setOptions({ ...options, overwrite: value })} />
        {label}
      </label>
    </div>}
    <p>Closing or reloading this tab stops the upload.</p>
    <Confirm busy={false} disabled={!options || !existing || !sent.length} cancel={() => app.show()} confirm={() => {
      app.upload(sent, place, overwrite);
      app.show();
    }}>Confirm Upload</Confirm>
  </>;
}
