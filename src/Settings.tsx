import { useState } from "react";
import { envName, keys, type Config, type Key } from "./model";

const labels: Record<Key, string> = {
  theme: "EVA theme", accent: "Accent · #RRGGBB", glow: "Halation", sound: "Sound cues",
  fontSize: "Text size · px", historyWidth: "History max width · px, 0 = full", density: "Row density", showHidden: "Show dotfiles",
  leftRemote: "Startup · A", rightRemote: "Startup · B",
  parallelJobs: "Parallel transfers · 1–16", transfers: "Files at once per transfer · 1–64", retries: "Low-level retries · 1–10", overwrite: "Allow overwrite",
  pollMs: "Refresh · 500–30000 ms",
};

export function SettingsForm({ config, save, remotes, busy }: {
  config: Config; save: (next: Config) => void; remotes: string[]; busy: boolean;
}) {
  const [file, setFile] = useState(config.file);
  const [overrides, setOverrides] = useState(config.overrides);
  const choices: Partial<Record<Key, string[]>> = {
    theme: ["original", "modern", "mono"], density: ["auto", "compact", "comfortable"],
    leftRemote: ["", ...remotes], rightRemote: ["", ...remotes],
  };
  return <form onSubmit={e => { e.preventDefault(); save({ ...config, file, overrides }); }}>
    <p>Server-wide settings. Environment values win unless you enable “Override env”.</p>
    {keys.map(key => {
      const value = file[key];
      const env = config.environment[key];
      const override = overrides.includes(key);
      const update = (next: string | number | boolean) => setFile({ ...file, [key]: next });
      return <div className="setting" key={key}>
        <label title={envName(key)}>{labels[key]}
          {choices[key] ? <select value={String(value)} onChange={e => update(e.target.value)}>
            {choices[key].map(opt => <option value={opt} key={opt}>{opt || "Automatic"}</option>)}
          </select> : typeof value === "boolean" ?
            <input type="checkbox" checked={value} onChange={e => update(e.target.checked)} /> :
            <input type={typeof value === "number" ? "number" : "text"} placeholder="Theme default"
              value={value} onChange={e => update(typeof value === "number" ? Number(e.target.value) : e.target.value)} />}
        </label>
        <label className="override" title={envName(key)}>
          <input type="checkbox" checked={override} onChange={() => setOverrides(
            override ? overrides.filter(k => k !== key) : [...overrides, key],
          )} /> Override env
        </label>
        {env !== undefined && <small className={override ? "" : "mint"}>{envName(key)}={String(env)} {override ? "(ignored)" : "(active)"}</small>}
      </div>;
    })}
    <div className="actions"><button className="eu-btn" data-variant="primary" disabled={busy}>Save YAML</button></div>
  </form>;
}
