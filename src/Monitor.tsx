import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createTooltipController, Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useOverflowTooltip } from "./OverflowTooltip";
import { Activity, AlertTriangle, Check, ChevronDown, ChevronUp, RotateCw, Square, Trash2 } from "lucide-react";
import { Toggle } from "@ui-sdk/react/toggle";
import { EvaCheckbox } from "./controls";
import { EvaProgress } from "./components/evangelion/progress";
import { address, basename, isActive, isFlagged, retryable, type Job, type Place, type TransferFile } from "./model";
import { api, bytes, formatEta, useHistory, useMobile, type useJobs } from "./client";

type Feed = ReturnType<typeof useJobs>;
type OverflowTooltip = ReturnType<typeof useOverflowTooltip>;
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

// Marks the parts whose text is cut off, for the fades and the tooltip.
function useClipped() {
  const root = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const parts = Array.from(root.current!.querySelectorAll<HTMLElement>(".parents, .leaf"));
    // Text cut off on the left never counts towards scrollWidth, so compare the widths.
    const observer = new ResizeObserver(() => {
      for (const part of parts) part.toggleAttribute("data-clipped",
        part.firstElementChild!.getBoundingClientRect().width > part.getBoundingClientRect().width + .5);
    });
    for (const part of parts) {
      observer.observe(part);
      observer.observe(part.firstElementChild!);
    }
    return () => observer.disconnect();
  }, []);
  return root;
}

// The remote always shows. The parent folders give way first, then the name.
function PathLine({ place, children }: { place: Place; children?: ReactNode }) {
  const line = useClipped();
  const cut = place.path.lastIndexOf("/") + 1;
  return <span className="path-line" ref={line}>
    {children}<span className="place">{place.remote}:</span>
    <span className="parents" style={{ minWidth: `min(20%, ${cut}ch)` }}><span>{place.path.slice(0, cut)}</span></span>
    <span className="leaf"><span>{place.path.slice(cut)}</span></span>
  </span>;
}

// Narrow screens only have room for the name and the remotes.
function BriefRoute({ job: { action, source, target } }: { job: Job }) {
  const route = useClipped();
  const renamed = action === "rename" && target;
  const partial = source.path.includes("/") || !!target?.path.includes("/");
  return <span className="brief-route" ref={route} data-partial={partial || undefined}>
    <span className="path-line"><span className="leaf"><span>
      {basename(source)}{renamed && ` → ${basename(renamed)}`}
    </span></span></span>
    <span className="remotes" data-truncate>{source.remote}{target && !renamed && ` → ${target.remote}`}</span>
  </span>;
}

// History entries give the status a row of its own. The monitor puts it beside the route.
function JobHead({ job, tooltip, history, children }: {
  job: Job; tooltip: OverflowTooltip; history?: boolean; children: ReactNode;
}) {
  const mobile = useMobile();
  const s = job.stats;
  const when = new Date(job.finished || job.created);
  const status = <div className="job-status">
    <b>{job.stopping ? "stopping" : job.state}</b> <span>{job.action}</span>
    {history && <time>{when.toLocaleString()}</time>}
  </div>;
  return <>
    {history && status}
    <div className="job-head">
      {!history && status}
      <TooltipTrigger className="job-route" controller={tooltip.controller} payload={transferRoute(job)}>
        {mobile ? <BriefRoute job={job} /> : <>
          <PathLine place={job.source} />
          {job.target && <PathLine place={job.target}><span className="place">→ </span></PathLine>}
        </>}
      </TooltipTrigger>
      <div className="job-side">
        {!history && <time><div>{when.toLocaleDateString()}</div><div>{when.toLocaleTimeString()}</div></time>}
        {s && !isActive(job) && s.totalBytes > 0 && <div className="readout">
          <div>{s.bytes < s.totalBytes && `${bytes(s.bytes)} / `}{bytes(s.totalBytes)}</div>
          <div>{s.transfers}/{s.totalTransfers} files</div>
        </div>}
        {children}
      </div>
    </div>
  </>;
}

function JobLine({ job, stop, tooltip, history, children }: {
  job: Job; stop: (job: Job) => void; tooltip: OverflowTooltip; history?: boolean; children?: ReactNode;
}) {
  const s = job.stats;
  const running = job.state === "running";
  const files = s?.files ?? s?.transferring?.map(f => ({ ...f, state: "active" as const }));
  const active = s?.transferring?.length;
  const route = transferRoute(job);
  const stopButton = isActive(job) && <button className="eu-btn" disabled={job.stopping}
    aria-label={`Stop ${route}`} onClick={e => { e.stopPropagation(); stop(job); }}><Square /> <span className="label">Stop</span></button>;
  return <div className={`job ${job.state}`}>
    <JobHead job={job} tooltip={tooltip} history={history}>{stopButton}{children}</JobHead>
    {running && <EvaProgress aria-label="Transfer progress" size="sm"
      value={s ? percent(s.bytes, s.totalBytes) : null} />}
    {running && !s?.progressError && !!files?.length && <FileProgress files={files} />}
    {running && job.source.dir && job.target && job.action !== "rename" && !s && <div className="readout">Scanning files…</div>}
    {running && s?.progressError && <div className="problem">{s.progressError}</div>}
    {s && running && <div className="readout live-stats">
      {[
        `${bytes(s.bytes)} / ${bytes(s.totalBytes)}`,
        `${s.transfers}/${s.totalTransfers} files`,
        !!active && `${active} active`,
        `${bytes(s.speed)}/s`,
        s.eta != null && s.eta >= 0 && `ETA ${formatEta(s.eta)}`,
      ].filter(Boolean).map((text, i) => <span key={i}>{i > 0 && " · "}{text}</span>)}
    </div>}
  </div>;
}

// One job is in view at a time. The others are a scroll or swipe away.
function RunningJobs({ jobs, stop, tooltip }: { jobs: Job[]; stop: (job: Job) => void; tooltip: OverflowTooltip }) {
  const list = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  const [viewed, setViewed] = useState(jobs[0].id);
  const ids = jobs.map(job => job.id).join();
  const index = jobs.findIndex(job => job.id === viewed);

  function track() {
    const { scrollTop, clientHeight } = list.current!;
    setViewed(jobs[Math.min(jobs.length - 1, Math.round(scrollTop / clientHeight))].id);
  }
  // Every job gets the height of the tallest, so scrolling never resizes the panes.
  // Whole pixels, because scroll positions are too.
  useLayoutEffect(() => {
    const cards = Array.from(list.current!.querySelectorAll(".job"));
    const measure = () => setHeight(Math.ceil(Math.max(...cards.map(card => card.getBoundingClientRect().height))));
    measure();
    const observer = new ResizeObserver(measure);
    for (const card of cards) observer.observe(card);
    return () => observer.disconnect();
  }, [ids]);
  // Stay on the same job when one before it finishes or the height changes.
  useLayoutEffect(() => {
    if (!height) return;
    if (index >= 0) list.current!.scrollTop = index * height;
    else track();
  }, [ids, height]);

  return <div className="running">
    <div className="running-list" ref={list} style={{ height }} onScroll={track}>
      {jobs.map(job => <div key={job.id} style={{ height }}><JobLine job={job} stop={stop} tooltip={tooltip} /></div>)}
    </div>
    {jobs.length > 1 && <div className="position" aria-hidden="true">
      {jobs.map((job, i) => <i key={job.id} className={i === Math.max(0, index) ? "current" : ""} />)}
    </div>}
  </div>;
}

// Covers the running jobs only, leaving out any without a known size or ETA.
function Overall({ jobs }: { jobs: Job[] }) {
  const stats = jobs.flatMap(job => job.stats && job.stats.totalBytes > 0 ? [job.stats] : []);
  const sum = (key: "bytes" | "totalBytes") => stats.reduce((n, s) => n + s[key], 0);
  const done = percent(sum("bytes"), sum("totalBytes"));
  // They run side by side, so the slowest one decides.
  const eta = Math.max(...stats.map(s => s.eta ?? -1));
  return done !== null && <span className="overall">
    {Math.floor(done)}%{eta >= 0 && <> · <span>ETA </span>{formatEta(eta, 2)}</>}
  </span>;
}

export function Monitor({ feed, expand, stop }: { feed: Feed; expand: () => void; stop: (job: Job) => void }) {
  const tooltip = useOverflowTooltip();
  const { total, queued, failed, running, offline } = feed;
  return <>
    <div className="monitor" onClick={expand}>
      <button className="monitor-bar" aria-keyshortcuts="F10">
        <strong><Activity /> <span>Transfers</span></strong>
        {offline ? <b className="alarm">Offline · stale status</b> : <b className="mint">{!running.length ? "Idle" : running.length > 1 ? `${running.length} running` : "Running"}</b>}
        <span className={queued ? "" : "zero"}>{queued} queued</span>
        <span className={failed ? "alarm" : "zero"}>{failed > 0 && <AlertTriangle />}{failed} <span className="word">failed</span></span>
        <Overall jobs={running} />
        <span className="history">History ({total}) <ChevronUp /></span>
      </button>
      {offline && <div className="problem">{offline}</div>}
      {!!running.length && <RunningJobs jobs={running} stop={stop} tooltip={tooltip} />}
    </div>
    {tooltip.content}
  </>;
}

export function RetryAll({ jobs, busy, submit }: { jobs: Job[]; busy: boolean; submit: (ids: string[]) => void }) {
  const [skipped, setSkipped] = useState<string[]>([]);
  const ids = jobs.map(job => job.id).filter(id => !skipped.includes(id));
  return <>
    {jobs.map(job => <label className="check retry-line" key={job.id}>
      <EvaCheckbox checked={!skipped.includes(job.id)} onCheckedChange={checked =>
        setSkipped(checked ? skipped.filter(id => id !== job.id) : [...skipped, job.id])} />
      <b className={job.state === "failed" ? "alarm" : ""}>{job.state}</b> <span>{transferRoute(job)}</span>
    </label>)}
    <div className="actions"><button className="eu-btn" data-variant="primary" disabled={busy || !ids.length}
      onClick={() => submit(ids)}>Confirm retry ({ids.length})</button></div>
  </>;
}

function Report({ id, error }: { id: string; error: string }) {
  const [report, setReport] = useState("");
  return <details className="report" onToggle={e => {
    if (e.currentTarget.open) api<Job>(`jobs/${id}`).then(job => setReport(job.errors.join("\n"))).catch(e => setReport(String(e)));
  }}>
    <summary><ChevronDown /> <b>Error report</b> <span className="problem">{error}</span></summary>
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
  const tooltip = useOverflowTooltip({ toggleable: true });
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
      <Toggle className="eu-toggle" pressed={failedOnly} onPressedChange={filter}>Failures only</Toggle>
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
      <JobLine job={job} stop={stop} tooltip={tooltip} history>
        {job.state === "failed" && (job.acknowledged ? <span>Reviewed</span> : <button className="eu-btn" onClick={() => ack(job)}><Check /> <span className="label">Acknowledge</span></button>)}
        {(job.state === "failed" || job.state === "stopped") && (retried.has(job.id) ? <span>Retried</span> :
          <button className="eu-btn" onClick={() => retry(job)}><RotateCw /> <span className="label">Retry</span></button>)}
      </JobLine>
      {(job.state === "failed" || job.state === "stopped") && !!job.errors.length && <Report id={job.id} error={job.errors[0]} />}
    </article>)}
    {shown.length > limit && <div className="actions">
      <button className="eu-btn" onClick={() => setLimit(limit + page)}>Show older ({shown.length - limit})</button>
    </div>}
    {tooltip.content}
  </>;
}
