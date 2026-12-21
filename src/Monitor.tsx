import { useState } from "react";
import { TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useOverflowTooltip } from "./OverflowTooltip";
import { Activity, AlertTriangle, Check, ChevronDown, ChevronUp, RotateCw, Trash2 } from "lucide-react";
import { EvaProgress } from "./components/evangelion/progress";
import { address, type Job } from "./model";
import { api, bytes, formatEta, type useJobs } from "./client";

type Feed = ReturnType<typeof useJobs>;
function transferRoute(job: Job) {
  return `${job.action.toUpperCase()} ${address(job.source)}${job.target ? ` → ${address(job.target)}` : ""}`;
}

export function JobLine({ job }: { job: Job }) {
  const s = job.stats;
  const running = job.state === "running";
  return <div className={`job ${job.state}`}>
    <div className="job-info">
      <b>{job.state}</b>
      <span data-truncate>{transferRoute(job)}</span>
      <time>{new Date(job.finished || job.created).toLocaleString()}</time>
    </div>
    {running && <EvaProgress aria-label="Transfer progress" size="sm"
      value={s?.totalBytes ? Math.min(100, 100 * s.bytes / s.totalBytes) : null} />}
    {s && (running || s.totalBytes > 0) && <div className="readout">
      {bytes(s.bytes)} / {bytes(s.totalBytes)} · {s.transfers}/{s.totalTransfers} files
      {running && ` · ${bytes(s.speed)}/s`}
      {running && s.eta != null && s.eta >= 0 && <> · <span className="eta">ETA {formatEta(s.eta)}</span></>}
    </div>}
    {job.state === "failed" && <div className="problem">{job.errors[0]}</div>}
  </div>;
}

export function Monitor({ feed, expand }: { feed: Feed; expand: () => void }) {
  const tooltip = useOverflowTooltip();
  const { jobs, failures, offline } = feed;
  const active = jobs.find(j => j.state === "running");
  const queued = jobs.filter(j => j.state === "queued").length;
  const latest = active || failures[0] || jobs[0];
  return <>
    <TooltipTrigger controller={tooltip.controller} payload={latest && transferRoute(latest)}
      className="monitor" onClick={expand} aria-keyshortcuts="F10">
      <div className="monitor-bar">
        <strong><Activity /> Transfers</strong>
        {offline ? <b className="alarm">Offline · stale status</b> : <b className="mint">{active ? "Running" : "Idle"}</b>}
        <span>{queued} queued</span>
        <span className={failures.length ? "alarm" : ""}>{failures.length > 0 && <AlertTriangle />}{failures.length} failed</span>
        <span className="history">History ({jobs.length}) <ChevronUp /></span>
      </div>
      {offline && <div className="problem">{offline}</div>}
      {latest && <JobLine job={latest} />}
    </TooltipTrigger>
    {tooltip.content}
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

export function History({ feed, retry, ack, clear }: {
  feed: Feed; retry: (job: Job) => void; ack: (job: Job) => void; clear: (jobs: Job[]) => void;
}) {
  const [failedOnly, filter] = useState(false);
  const retried = new Set(feed.jobs.map(j => j.retryOf));
  const finished = feed.jobs.filter(j => j.state === "done" || j.state === "failed");
  return <>
    <div className="history-tools">
      <label className="check"><input type="checkbox" checked={failedOnly} onChange={e => filter(e.target.checked)} /> Failures only</label>
      <button className="eu-btn" disabled={!finished.length || !!feed.offline} onClick={() => clear(finished)}>
        <Trash2 /> Clear history
      </button>
    </div>
    {!feed.jobs.length && <p>No operations yet.</p>}
    {feed.jobs.filter(j => !failedOnly || j.state === "failed").map(job => <article key={job.id}>
      <JobLine job={job} />
      {job.state === "failed" && <>
        <Report id={job.id} />
        <div className="actions">
          {job.acknowledged ? <span>Reviewed</span> : <button className="eu-btn" onClick={() => ack(job)}><Check /> Acknowledge</button>}
          {retried.has(job.id) ? <span>Retried</span> : <button className="eu-btn" onClick={() => retry(job)}><RotateCw /> Retry</button>}
        </div>
      </>}
    </article>)}
  </>;
}
