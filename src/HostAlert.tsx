import { useState } from "react";
import { api } from "./client";
import { envName, type Config } from "./model";

// Shown for as long as the server answers to every host name.
export function HostAlert({ config, saved }: { config: Config; saved: (config: Config) => void }) {
  const [busy, lock] = useState(false);
  const [error, fail] = useState("");
  const host = location.hostname;
  async function allow() {
    lock(true); fail("");
    try {
      saved(await api<Config>("config", { file: { ...config.file, allowedHosts: host } }, "PUT"));
    } catch (err) {
      fail(String(err));
      lock(false);
    }
  }
  return <div className="eu-alert host-alert" data-variant="emergency" role="alert">
    <div className="eu-alert-hazard" aria-hidden="true" />
    <div className="eu-alert-body">
      <div className="eu-alert-head">
        <span className="eu-alert-jp" aria-hidden="true">警告</span>
        <strong className="eu-alert-title">ALL HOSTS ALLOWED</strong>
      </div>
      <p className="eu-alert-desc">Other websites may be able to read and delete your files through your browser (DNS rebinding).</p>
      {config.environment.allowedHosts === undefined
        ? <button className="eu-btn" data-variant="emergency" disabled={busy} onClick={() => void allow()}>Allow only {host}</button>
        : <p className="eu-alert-desc">{envName("allowedHosts")} is set but empty. Give it a host name, such as {host}, or unset it.</p>}
      {error && <p className="problem">{error}</p>}
    </div>
  </div>;
}
