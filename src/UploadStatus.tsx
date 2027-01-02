import type { useUploads } from "./uploads";

// What only this tab knows: the files still waiting, and those never accepted.
export function UploadStatus({ uploads: { current, waiting, errors, cancelWaiting, dismiss } }: {
  uploads: ReturnType<typeof useUploads>;
}) {
  if (!current && !errors.length) return null;
  return <div className="upload-status">
    {current && <div role="status">
      <span data-truncate>Uploading {current}{waiting > 0 && ` · ${waiting} waiting`}. Keep this tab open.</span>
      {waiting > 0 && <button className="eu-btn" onClick={cancelWaiting}>Cancel waiting</button>}
    </div>}
    {errors.length > 0 && <div className="problem" role="alert">
      <span>{errors.at(-1)}{errors.length > 1 && ` (and ${errors.length - 1} more)`}</span>
      <button className="eu-btn" onClick={dismiss}>Dismiss</button>
    </div>}
  </div>;
}
