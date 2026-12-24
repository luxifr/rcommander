import { useState } from "react";
import { createTooltipController, Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useOverflowTooltip } from "./OverflowTooltip";
import { Activity, AlertTriangle, Check, ChevronDown, ChevronUp, RotateCw, Square, Trash2 } from "lucide-react";
import { EvaProgress } from "./components/evangelion/progress";
import { address, isActive, isFlagged, retryable, type Job, type TransferFile } from "./model";
import { api, bytes, formatEta, useHistory, type useJobs } from "./client";

type Feed = ReturnType<typeof useJobs>;
function transferRoute(job: Job) {
  return `${job.action.toUpperCase()} ${address(job.source)}${job.target ? ` → ${address(job.target)}` : ""}`;
}

function percent(done: number, total: number) {
  return total > 0 ? Math.min(100, Math.max(0, 100 * done / total)) : null;
}

function filePercent(file: TransferFile) {
  if (file.state === "pending") return 0;
  if (file.state === "done") return 100;
  return percent(file.bytes, file.size);
}

function FileProgress({ files }: { files: TransferFile[] }) {
  const [controller] = useState(() => createTooltipController<string>());
  // Bound the total space taken by separators and tiny files, not just each one.
  const spacing = `min(3px, ${1 / files.length}%)`;
  return <div className="file-progress" style={{ gap: spacing }} onClick={e => e.stopPropagation()}>
    {files.map(file => <TooltipTrigger key={file.name} controller={controller} payload={file.name}
      style={{ flexGrow: Math.max(1, file.size), minWidth: spacing }}
      aria-label={file.name}>
      <EvaProgress aria-label={file.name} value={filePercent(file)}
        tone={file.state === "failed" ? "red" : file.state === "done" ? "mint" : "amber"} />
    </TooltipTrigger>)}
    <Tooltip controller={controller} delay={200} toggleable>
      <TooltipContent<string> className="eu-tooltip overflow-tooltip" sideOffset={8} collisionPadding={8}>
        {({ payload }) => {
          const file = files.find(f => f.name === payload);
          if (!file) return null;
          const value = filePercent(file);
          return <>{file.name}
            <div className="readout">
              {file.state} · {bytes(file.bytes)} / {bytes(file.size)}{value !== null && ` · ${Math.floor(value)}%`}
            </div>
          </>;
        }}
      </TooltipContent>
    </Tooltip>
  </div>;
}

function JobLine({ job, stop, tooltip }: { job: Job; stop: (job: Job) => void; tooltip?: ReturnType<typeof useOverflowTooltip> }) {
  const s = job.stats;
  const running = job.state === "running";
  const files = s?.files ?? s?.transferring?.map(f => ({ ...f, state: "active" as const }));
  const active = s?.transferring?.length;
  const route = transferRoute(job);
  const heading = <>
    <b>{job.stopping ? "stopping" : job.state}</b>
    <span data-truncate>{route}</span>
    <time>{new Date(job.finished || job.created).toLocaleString()}</time>
  </>;
  return <div className={`job ${job.state}`}>
    <div className="job-head">{tooltip ? <TooltipTrigger className="job-info" controller={tooltip.controller} payload={route}>
      {heading}
    </TooltipTrigger> : <div className="job-info">{heading}</div>}
      {(running || job.state === "queued") && <button className="eu-btn" disabled={job.stopping}
        aria-label={`Stop ${route}`} onClick={e => { e.stopPropagation(); stop(job); }}><Square /> Stop</button>}
    </div>
    {running && <EvaProgress aria-label="Transfer progress" size="sm"
      value={s ? percent(s.bytes, s.totalBytes) : null} />}
    {running && !s?.progressError && !!files?.length && <FileProgress files={files} />}
    {running && job.source.dir && job.target && job.action !== "rename" && !s && <div className="readout">Scanning files…</div>}
    {running && s?.progressError && <div className="problem">{s.progressError}</div>}
    {s && (running || s.totalBytes > 0) && <div className="readout">
      {bytes(s.bytes)} / {bytes(s.totalBytes)} · {s.transfers}/{s.totalTransfers} files
      {!!active && ` · ${active} active`}
      {running && ` · ${bytes(s.speed)}/s`}
      {running && s.eta != null && s.eta >= 0 && <> · <span className="eta">ETA {formatEta(s.eta)}</span></>}
    </div>}
    {job.state === "failed" && <div className="problem">{job.errors[0]}</div>}
  </div>;
}

export function Monitor({ feed, expand, stop }: { feed: Feed; expand: () => void; stop: (job: Job) => void }) {
  const tooltip = useOverflowTooltip();
  const { total, queued, failed, latest, offline } = feed;
  return <>
    <div className="monitor" onClick={expand}>
      <button className="monitor-bar" aria-keyshortcuts="F10">
        <strong><Activity /> Transfers</strong>
        {offline ? <b className="alarm">Offline · stale status</b> : <b className="mint">{latest?.state === "running" ? "Running" : "Idle"}</b>}
        <span>{queued} queued</span>
        <span className={failed ? "alarm" : ""}>{failed > 0 && <AlertTriangle />}{failed} failed</span>
        <span className="history">History ({total}) <ChevronUp /></span>
      </button>
      {offline && <div className="problem">{offline}</div>}
      {latest && <JobLine job={latest} stop={stop} tooltip={tooltip} />}
    </div>
    {tooltip.content}
  </>;
}

export function RetryAll({ jobs, busy, submit }: { jobs: Job[]; busy: boolean; submit: (ids: string[]) => void }) {
  const [skipped, setSkipped] = useState<string[]>([]);
  const ids = jobs.map(job => job.id).filter(id => !skipped.includes(id));
  return <>
    {jobs.map(job => <label className="check retry-line" key={job.id}>
      <input type="checkbox" checked={!skipped.includes(job.id)} onChange={e =>
        setSkipped(e.target.checked ? skipped.filter(id => id !== job.id) : [...skipped, job.id])} />
      <b className={job.state === "failed" ? "alarm" : ""}>{job.state}</b> <span>{transferRoute(job)}</span>
    </label>)}
    <div className="actions"><button className="eu-btn" data-variant="primary" disabled={busy || !ids.length}
      onClick={() => submit(ids)}>Confirm retry ({ids.length})</button></div>
  </>;
}

function Report({ id }: { id: string }) {
  const [report, setReport] = useState("");
  return <details onToggle={e => {
    if (e.currentTarget.open) api<Job>(`jobs/${id}`).then(job => setReport(job.errors.join("\n"))).catch(e => setReport(String(e)));
  }}>
    <summary><ChevronDown /> Error report</summary>
    <pre>{report || "Loading…"}</pre>
  </details>;
}

const page = 100;
export function History({ feed, retry, ack, clear, stop, stopAll, retryAll, ackAll }: {
  feed: Feed; stop: (job: Job) => void; retry: (job: Job) => void; ack: (job: Job) => void; clear: (jobs: Job[]) => void;
  stopAll: (jobs: Job[]) => void;
  retryAll: (jobs: Job[]) => void;
  ackAll: (jobs: Job[]) => void;
}) {
  const [failedOnly, filter] = useState(false);
  const [limit, setLimit] = useState(page);
  const { jobs = [], error } = useHistory(feed);
  const retried = new Set(jobs.map(j => j.retryOf));
  const finished = jobs.filter(j => !isActive(j));
  const active = jobs.filter(isActive);
  const flagged = jobs.filter(isFlagged);
  // An acknowledged failure was set aside on purpose. It can still be retried by itself.
  const again = retryable(jobs).filter(job => !job.acknowledged);
  const shown = jobs.filter(j => !failedOnly || j.state === "failed");
  return <>
    <div className="history-tools">
      <label className="check"><input type="checkbox" checked={failedOnly} onChange={e => filter(e.target.checked)} /> Failures only</label>
      {active.length > 1 && <button className="eu-btn" disabled={!!feed.offline} onClick={() => stopAll(active)}>
        <Square /> Stop all ({active.length})
      </button>}
      {again.length > 1 && <button className="eu-btn" disabled={!!feed.offline} onClick={() => retryAll(again)}>
        <RotateCw /> Retry all ({again.length})
      </button>}
      {flagged.length > 1 && <button className="eu-btn" disabled={!!feed.offline} onClick={() => ackAll(flagged)}>
        <Check /> Acknowledge all ({flagged.length})
      </button>}
      <button className="eu-btn" disabled={!finished.length || !!feed.offline} onClick={() => clear(finished)}>
        <Trash2 /> Clear history
      </button>
    </div>
    {error && <div className="problem">{error}</div>}
    {!jobs.length && !error && <p>{feed.total ? "Loading…" : "No operations yet."}</p>}
    {shown.slice(0, limit).map(job => <article key={job.id}>
      <JobLine job={job} stop={stop} />
      {(job.state === "failed" || job.state === "stopped") && <>
        {!!job.errors.length && <Report id={job.id} />}
        <div className="actions">
          {job.state === "failed" && (job.acknowledged ? <span>Reviewed</span> : <button className="eu-btn" onClick={() => ack(job)}><Check /> Acknowledge</button>)}
          {retried.has(job.id) ? <span>Retried</span> : <button className="eu-btn" onClick={() => retry(job)}><RotateCw /> Retry</button>}
        </div>
      </>}
    </article>)}
    {shown.length > limit && <div className="actions">
      <button className="eu-btn" onClick={() => setLimit(limit + page)}>Show older ({shown.length - limit})</button>
    </div>}
  </>;
}
