import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createTooltipController, Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useOverflowTooltip } from "./OverflowTooltip";
import { Activity, AlertTriangle, Check, ChevronDown, ChevronUp, RotateCw, Square, Trash2 } from "lucide-react";
import { Toggle } from "@ui-sdk/react/toggle";
import { EvaCheckbox } from "./controls";
import { EvaProgress } from "./components/evangelion/progress";
import { address, basename, isActive, isFlagged, isRetryable, isUnfinished, retryable, type Job, type Place, type Stats, type TransferFile } from "./model";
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
  return <div className="file-progress" onClick={e => e.stopPropagation()}>
    {files.map(file => <TooltipTrigger key={file.name} controller={controller} payload={file.name}
      style={{ flexGrow: Math.max(1, file.size) }}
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

function JobRoute({ job, tooltip }: { job: Job; tooltip: OverflowTooltip }) {
  const mobile = useMobile();
  return <TooltipTrigger className="job-route" controller={tooltip.controller} payload={transferRoute(job)}>
    {mobile ? <BriefRoute job={job} /> : <>
      <PathLine place={job.source} />
      {job.target && <PathLine place={job.target}><span className="place">→ </span></PathLine>}
    </>}
  </TooltipTrigger>;
}

// What a job that is no longer active has transferred.
function JobTotals({ job }: { job: Job }) {
  const s = job.stats;
  if (!s || isActive(job) || s.totalBytes <= 0) return null;
  return <div className="readout">
    <div>{s.bytes < s.totalBytes && `${bytes(s.bytes)} / `}{bytes(s.totalBytes)}</div>
    <div>{s.transfers}/{s.totalTransfers} files</div>
  </div>;
}

// History entries give the status a row of its own. The monitor puts it beside the route.
function JobHead({ job, tooltip, history, children }: {
  job: Job; tooltip: OverflowTooltip; history?: boolean; children: ReactNode;
}) {
  const when = new Date(job.finished || job.created);
  const status = <div className="job-status">
    <b>{job.stopping ? "stopping" : job.state}</b> <span>{job.action}</span>
    {history && <time>{when.toLocaleString()}</time>}
  </div>;
  return <>
    {history && status}
    <div className="job-head">
      {!history && status}
      <JobRoute job={job} tooltip={tooltip} />
      <div className="job-side">
        {!history && <time><div>{when.toLocaleDateString()}</div><div>{when.toLocaleTimeString()}</div></time>}
        <JobTotals job={job} />
        {children}
      </div>
    </div>
  </>;
}

function LiveStats({ stats: s }: { stats: Stats }) {
  const active = s.transferring?.length;
  return <div className="readout live-stats">
    {[
      `${bytes(s.bytes)} / ${bytes(s.totalBytes)}`,
      `${s.transfers}/${s.totalTransfers} files`,
      !!active && `${active} active`,
      `${bytes(s.speed)}/s`,
      s.eta != null && s.eta >= 0 && `ETA ${formatEta(s.eta)}`,
    ].filter(Boolean).map((text, i) => <span key={i}>{i > 0 && " · "}{text}</span>)}
  </div>;
}

function LiveFiles({ stats: s }: { stats: Stats }) {
  const files = s.files ?? s.transferring?.map(f => ({ ...f, state: "active" as const }));
  if (s.progressError) return <div className="problem">{s.progressError}</div>;
  return !!files?.length && <FileProgress files={files} />;
}

function LiveProgress({ job: { action, source, target, stats } }: { job: Job }) {
  const scanning = !stats && source.dir && target && action !== "rename";
  return <>
    <EvaProgress aria-label="Transfer progress" size="sm" value={stats ? percent(stats.bytes, stats.totalBytes) : null} />
    {scanning && <div className="readout">Scanning files…</div>}
    {stats && <><LiveFiles stats={stats} /><LiveStats stats={stats} /></>}
  </>;
}

function JobLine({ job, stop, tooltip, history, children }: {
  job: Job; stop: (job: Job) => void; tooltip: OverflowTooltip; history?: boolean; children?: ReactNode;
}) {
  return <div className={`job ${job.state}`}>
    <JobHead job={job} tooltip={tooltip} history={history}>
      {isActive(job) && <button className="eu-btn" disabled={job.stopping} aria-label={`Stop ${transferRoute(job)}`}
        onClick={e => { e.stopPropagation(); stop(job); }}><Square /> <span className="label">Stop</span></button>}
      {children}
    </JobHead>
    {job.state === "running" && <LiveProgress job={job} />}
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

interface HistoryActions {
  stop: (job: Job) => void;
  retry: (job: Job) => void;
  ack: (job: Job) => void;
  clear: (jobs: Job[]) => void;
  stopAll: (jobs: Job[]) => void;
  retryAll: (jobs: Job[]) => void;
  ackAll: (jobs: Job[]) => void;
}

function HistoryTools({ jobs, offline, failedOnly, filter, clear, stopAll, retryAll, ackAll }: {
  jobs: Job[]; offline: boolean; failedOnly: boolean; filter: (failedOnly: boolean) => void;
} & Pick<HistoryActions, "clear" | "stopAll" | "retryAll" | "ackAll">) {
  const finished = jobs.filter(j => !isActive(j));
  // An acknowledged failure was set aside on purpose. It can still be retried by itself.
  const again = retryable(jobs).filter(job => !job.acknowledged);
  // Worth a button only for more than one job.
  const bulk = [
    { icon: <Square />, label: "Stop all", jobs: jobs.filter(isActive), act: stopAll },
    { icon: <RotateCw />, label: "Retry all", jobs: again, act: retryAll },
    { icon: <Check />, label: "Acknowledge all", jobs: jobs.filter(isFlagged), act: ackAll },
  ].filter(action => action.jobs.length > 1);
  return <div className="history-tools">
    <Toggle className="eu-toggle" pressed={failedOnly} onPressedChange={filter}>Failures only</Toggle>
    {bulk.map(({ icon, label, jobs, act }) => <button key={label} className="eu-btn" disabled={offline} onClick={() => act(jobs)}>
      {icon} {label} ({jobs.length})
    </button>)}
    <button className="eu-btn" disabled={!finished.length || offline} onClick={() => clear(finished)}>
      <Trash2 /> Clear history
    </button>
  </div>;
}

function HistoryEntry({ job, retried, tooltip, stop, ack, retry }: {
  job: Job; retried: boolean; tooltip: OverflowTooltip;
} & Pick<HistoryActions, "stop" | "ack" | "retry">) {
  return <article>
    <JobLine job={job} stop={stop} tooltip={tooltip} history>
      {job.state === "failed" && (job.acknowledged ? <span>Reviewed</span> : <button className="eu-btn" onClick={() => ack(job)}><Check /> <span className="label">Acknowledge</span></button>)}
      {isRetryable(job) && (retried ? <span>Retried</span> :
        <button className="eu-btn" onClick={() => retry(job)}><RotateCw /> <span className="label">Retry</span></button>)}
    </JobLine>
    {isUnfinished(job) && !!job.errors.length && <Report id={job.id} error={job.errors[0]} />}
  </article>;
}

const page = 100;
export function History({ feed, retry, ack, stop, ...bulk }: HistoryActions & { feed: Feed }) {
  const tooltip = useOverflowTooltip({ toggleable: true });
  const [failedOnly, filter] = useState(false);
  const [limit, setLimit] = useState(page);
  const { jobs = [], error } = useHistory(feed);
  const retried = new Set(jobs.map(j => j.retryOf));
  const shown = jobs.filter(j => !failedOnly || j.state === "failed");
  return <>
    <HistoryTools jobs={jobs} offline={!!feed.offline} failedOnly={failedOnly} filter={filter} {...bulk} />
    {error && <div className="problem">{error}</div>}
    {!jobs.length && !error && <p>{feed.total ? "Loading…" : "No operations yet."}</p>}
    {shown.slice(0, limit).map(job => <HistoryEntry key={job.id} job={job} retried={retried.has(job.id)}
      tooltip={tooltip} stop={stop} ack={ack} retry={retry} />)}
    {shown.length > limit && <div className="actions">
      <button className="eu-btn" onClick={() => setLimit(limit + page)}>Show older ({shown.length - limit})</button>
    </div>}
    {tooltip.content}
  </>;
}
