import { useEffect, useState } from "react";
import { EvaProgress } from "./components/evangelion/progress";
import { api, bytes } from "./client";
import type { Preflight, Transfer } from "./model";

const count = (n: number, what: string) => `${n.toLocaleString()} ${what}${n === 1 ? "" : "s"}`;

export function PreflightSummary({ action, sources, destination, overwrite }: Transfer & { overwrite: boolean }) {
  const [report, setReport] = useState<Preflight>();
  const [error, setError] = useState("");
  useEffect(() => {
    const closed = new AbortController();
    api<Preflight>("preflight", { action, sources, destination, overwrite }, "POST", closed.signal)
      .then(next => { if (!closed.signal.aborted) setReport(next); })
      .catch(err => { if (!closed.signal.aborted) setError(String(err)); });
    return () => closed.abort();
  }, [action, sources, destination, overwrite]);
  if (error) return <div className="problem preflight">Could not check ahead: {error}</div>;
  if (!report) return <div className="preflight" role="status">
    Checking both sides: counting files and adding up sizes…
    <EvaProgress aria-label="Checking both sides" size="sm" indeterminate />
    <small>You can confirm without waiting.</small>
  </div>;
  const { files, same, conflicts, conflictPaths, missing, unknownSizes } = report;
  return <div className="preflight" role="status">
    <strong>{count(files, "file")} to {action} · {bytes(report.bytes)}{unknownSizes > 0 && ` + ${unknownSizes} of unknown size`}</strong>
    {same > 0 && <div>{count(same, "identical file")} already there</div>}
    {conflicts > 0 && <details>
      <summary className="alarm">{count(conflicts, "existing file")} {overwrite ? "will be replaced" : "will be kept and reported as failed"}</summary>
      <ul className="conflict-paths" aria-label="Conflicting paths" tabIndex={0}>
        {conflictPaths.map(path => <li key={path}>{path}</li>)}
      </ul>
    </details>}
    {missing.length > 0 && <div className="alarm">No longer at the source: {missing.join(", ")}</div>}
  </div>;
}
