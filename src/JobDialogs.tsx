import { api } from "./client";
import { Confirm } from "./Dialog";
import { overwriteWarning, type DialogProps } from "./modal";
import { address, type Job } from "./model";
import { History, RetryAll } from "./Monitor";

const ids = (jobs: Job[]) => jobs.map(job => job.id);

export function HistoryDialog({ app: { feed, show, submit } }: DialogProps<"History">) {
  return <History feed={feed} retry={job => show({ title: "Retry", job })}
    stop={job => show({ title: "Stop", job })}
    retryAll={jobs => show({ title: "Retry all", jobs })}
    ackAll={jobs => submit(() => api("jobs/ack", { ids: ids(jobs) }), true)}
    stopAll={jobs => show({ title: "Stop all", jobs })}
    clear={jobs => show({ title: "Clear history", jobs })}
    ack={job => submit(() => api(`jobs/${job.id}/ack`, {}), true)} />;
}

export function ClearHistoryDialog({ modal: { jobs }, app }: DialogProps<"Clear history">) {
  return <>
    <p>Permanently remove {jobs.length} finished {jobs.length === 1 ? "operation" : "operations"} from the shared history?</p>
    <p>This includes failed operations ({jobs.filter(j => j.state === "failed").length}),
      their error reports and retry options. Files, running transfers and queued jobs are unaffected.</p>
    <Confirm danger busy={app.busy} cancel={() => app.show({ title: "History" })}
      confirm={() => app.submit(() => api("jobs/clear", { ids: ids(jobs) }))}>Confirm clear</Confirm>
  </>;
}

export function RetryAllDialog({ modal: { jobs }, app }: DialogProps<"Retry all">) {
  return <>
    <p>Retry these sources with current settings. {overwriteWarning(app.overwrite)} Folder operations recheck the remaining contents.</p>
    <RetryAll jobs={jobs} busy={app.busy} submit={ids => app.submit(() => api("jobs/retry", { ids }))} />
  </>;
}

export function StopAllDialog({ modal: { jobs }, app }: DialogProps<"Stop all">) {
  return <>
    <p>Stop {jobs.length} running and queued operations? This includes work queued from other browsers.</p>
    <p>Changes already made are kept, including finished files. Each job can be retried from the history,
      except uploads, which have to be started again.</p>
    <Confirm danger busy={app.busy} cancelLabel="Keep going" cancel={() => app.show({ title: "History" })}
      confirm={() => app.submit(() => api("jobs/stop", { ids: ids(jobs) }))}>Confirm stop all</Confirm>
  </>;
}

function stopNote({ action, source }: Job) {
  if (action !== "upload") return "Changes already made are kept, including finished files. You can retry from the history. Other queued jobs continue.";
  return source.dir
    ? "Files already uploaded are kept. To retry, upload the folder again. Other queued jobs continue."
    : "The file is discarded. To retry, upload it again. Other queued jobs continue.";
}

export function StopDialog({ modal: { job }, app }: DialogProps<"Stop">) {
  return <>
    <h3>{job.action} · {address(job.source)}</h3>
    {job.target && <p>To {address(job.target)}</p>}
    <p>{stopNote(job)}</p>
    <Confirm danger busy={app.busy} cancelLabel="Keep going" cancel={() => app.show()}
      confirm={() => app.submit(() => api(`jobs/${job.id}/stop`, {}))}>Confirm stop</Confirm>
  </>;
}

export function RetryDialog({ modal: { job }, app }: DialogProps<"Retry">) {
  return <>
    <h3>{job.action} · {address(job.source)}</h3>
    {job.target && <p>To {address(job.target)}. {overwriteWarning(app.overwrite)}</p>}
    <p>Retry the source with current settings. Folder operations recheck the remaining contents.</p>
    <div className="actions"><button className="eu-btn" data-variant="primary" disabled={app.busy}
      onClick={() => app.submit(() => api(`jobs/${job.id}/retry`, {}))}>Confirm retry</button></div>
  </>;
}
