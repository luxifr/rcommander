import { useEffect, useState } from "react";
import { Input } from "@ui-sdk/react/input";
import { api, download } from "./client";
import { EvaSlider, EvaSwitch } from "./controls";
import { Confirm } from "./Dialog";
import { overwriteWarning, type DialogProps } from "./modal";
import { address, basename, join, transfersRange, type Config, type Source, type Transfer } from "./model";
import { PreflightSummary } from "./PreflightSummary";

export function ViewDialog({ modal: { item }, app }: DialogProps<"View">) {
  const [text, set] = useState("Loading…");
  useEffect(() => {
    api<string>("view", item).then(set).catch(e => set(String(e)));
  }, [item]);
  return <>
    <h3>{address(item)}</h3>Text preview · first 64 KiB<pre>{text}</pre>
    <div className="actions">
      <button className="eu-btn" onClick={() => download(item)}>Download</button>
      <button className="eu-btn" onClick={() => app.show({ title: "Rename", place: app.place, item })}>Rename</button>
    </div>
  </>;
}

export function NameDialog({ modal: { title, item, place }, app }: DialogProps<"Mkdir" | "Rename">) {
  async function save(name: string) {
    if (item) await api("rename", { item, name });
    else {
      await api("mkdir", { ...place, path: join(place.path, name), dir: true });
      app.refresh();
    }
  }
  return <form onSubmit={e => {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name"));
    app.submit(() => save(name));
  }}>
    <p>{address(place)}</p>
    <Input className="eu-input" data-autofocus required name="name" aria-label="Name" placeholder="Name" defaultValue={item ? basename(item) : ""} />
    {item && <p>{overwriteWarning(app.overwrite)}</p>}
    <div className="actions"><button className="eu-btn" data-variant="primary" disabled={app.busy}>{title}</button></div>
  </form>;
}

function SourceList({ sources }: { sources: Source[] }) {
  return <>
    <h3>{sources.length} selected</h3>
    {sources.map(item => <div className="source-line" key={address(item)}>{address(item)}</div>)}
  </>;
}

export function DeleteDialog({ modal: { sources }, app }: DialogProps<"Delete">) {
  return <>
    <SourceList sources={sources} />
    <p>Permanently delete these items and all their contents?</p>
    <Confirm danger busy={app.busy} cancel={() => app.show()} confirm={() => app.submit(async () => {
      await api("delete", sources);
      app.unmark();
    })}>Confirm Delete</Confirm>
  </>;
}

type TransferOptions = Required<Pick<Transfer, "overwrite" | "transfers">>;

function TransferControls({ request, change, busy }: {
  request: Transfer & TransferOptions; change: (options: TransferOptions) => void; busy: boolean;
}) {
  const { action, sources, destination, overwrite, transfers } = request;
  const overwriteLabel = "Overwrite existing files";
  const transfersLabel = "Files at once";
  return <>
    <div className="transfer-options">
      <label className="transfer-overwrite">
        <EvaSwitch label={overwriteLabel} value={overwrite} disabled={busy}
          change={value => change({ overwrite: value, transfers })} />
        {overwriteLabel}
      </label>
      <div className="transfer-concurrency">
        <span>{transfersLabel}</span>
        <EvaSlider label={transfersLabel} {...transfersRange} value={transfers} disabled={busy}
          change={value => change({ overwrite, transfers: value })} />
      </div>
    </div>
    <PreflightSummary key={Number(overwrite)} action={action} sources={sources} destination={destination} overwrite={overwrite} />
    <p>{overwriteWarning(overwrite)}
      {action === "move" && " Transferred files will be removed from the source."}</p>
  </>;
}

// Another client may have saved new defaults since this client loaded.
export function useTransferDefaults(fail: (error: string) => void) {
  const [options, setOptions] = useState<TransferOptions>();
  useEffect(() => {
    const closed = new AbortController();
    api<Config>("config", undefined, "GET", closed.signal).then(({ values: { overwrite, transfers } }) => {
      if (!closed.signal.aborted) setOptions({ overwrite, transfers });
    }).catch(err => {
      if (!closed.signal.aborted) fail(`Could not load transfer defaults: ${err}`);
    });
    return () => closed.abort();
  }, [fail]);
  return [options, setOptions] as const;
}

export function TransferDialog({ modal: { title, sources, destination }, app }: DialogProps<"Copy" | "Move">) {
  const [options, setOptions] = useTransferDefaults(app.fail);
  const request = options && { action: title === "Copy" ? "copy" as const : "move" as const, sources, destination, ...options };
  return <>
    <SourceList sources={sources} />
    <h3>To · {address(destination)}/</h3>
    {!request && !app.error && <p role="status">Loading transfer defaults…</p>}
    {request && <TransferControls request={request} busy={app.busy} change={setOptions} />}
    <Confirm busy={app.busy} disabled={!request} cancel={() => app.show()} confirm={() => app.submit(async () => {
      await api("transfer", request);
      app.unmark();
    })}>Confirm {title}</Confirm>
  </>;
}
