import { useState } from "react";
import { Input, InputClear, InputGroup } from "@ui-sdk/react/input";
import { envName, keys, settings, transfersRange, type Config, type Key, type Settings } from "./model";
import { EvaSegments, EvaSelect, EvaSlider, EvaSwitch, type Option, type Range } from "./controls";
import { TipButton, TipProvider } from "./Tip";

const groups = ["Appearance", "Browsing", "Transfers", "Monitoring", "Security"] as const;
interface Field {
  group: typeof groups[number];
  label: string;
  hint: string;
  options?: Option[];
  range?: Range;
}

const widest = 3840;
const step = 20;
const fields: Record<Key, Field> = {
  theme: { group: "Appearance", label: "Theme", hint: "Colors and typography of the whole app.", options: [
    { value: "original", label: "Original" }, { value: "modern", label: "Modern" }, { value: "mono", label: "Mono" },
  ] },
  accent: { group: "Appearance", label: "Accent color", hint: "#RRGGBB, or empty for the theme's own accent." },
  glow: { group: "Appearance", label: "Glow", hint: "Halation around highlights. Mono always stays flat." },
  density: { group: "Appearance", label: "Row density", hint: "Height of the file rows. Touch screens always use tall rows.", options: [
    { value: "auto", label: "Auto" }, { value: "compact", label: "Compact" }, { value: "comfortable", label: "Comfortable" },
  ] },
  fontSize: { group: "Appearance", label: "Text size", hint: "Base size of all text.",
    range: { min: 12, max: 20, format: n => `${n} px` } },
  historyWidth: { group: "Appearance", label: "History width", hint: "Widest the history dialog may get. 0 fills the window.",
    range: { min: 400, max: widest + step, step, format: n => n === widest + step ? "Full" : `${n} px` } },
  leftRemote: { group: "Browsing", label: "Pane A starts at", hint: "Remote opened in pane A." },
  rightRemote: { group: "Browsing", label: "Pane B starts at", hint: "Remote opened in pane B." },
  showHidden: { group: "Browsing", label: "Show dotfiles", hint: "List files and folders whose name starts with a dot." },
  parallelJobs: { group: "Transfers", label: "Parallel transfers", hint: "Operations running side by side. Others wait in the queue.",
    range: { min: 1, max: 16 } },
  transfers: { group: "Transfers", label: "Files per transfer", hint: "Files copied at once within each transfer.",
    range: transfersRange },
  retries: { group: "Transfers", label: "Low-level retries", hint: "Attempts rclone makes for each failing request.",
    range: { min: 1, max: 10 } },
  overwrite: { group: "Transfers", label: "Overwrite files", hint: "Replace existing files. When off, they are kept and reported as failed." },
  pollMs: { group: "Monitoring", label: "Refresh interval", hint: "Milliseconds between progress updates.",
    range: { min: 500, max: 30000, step: 500, format: n => `${n / 1000} s` } },
  sound: { group: "Monitoring", label: "Sound cues", hint: "Play sounds for actions and failed transfers." },
  allowedHosts: { group: "Security", label: "Allowed hosts",
    hint: "Host names this server answers to, separated by commas. localhost always works. Empty allows every host." },
};

export function SettingsForm({ config, save, preview, remotes, busy }: {
  config: Config; save: (file: Settings) => void; preview: (change: Partial<Settings>) => void; remotes: string[]; busy: boolean;
}) {
  const [file, setFile] = useState(config.file);
  function control(key: Key) {
    const { label, options, range } = fields[key];
    const pinned = config.environment[key] !== undefined;
    const value = (pinned ? config.values : file)[key];
    const change = (next: string | number | boolean) => {
      setFile(old => ({ ...old, [key]: next }));
      // A color is invalid while it is being typed. Keep showing the last valid one.
      if (fields[key].group === "Appearance" && settings.shape[key].safeParse(next).success) preview({ [key]: next });
    };
    const common = { label, change, disabled: pinned };
    if (typeof value === "boolean") return <EvaSwitch {...common} value={value} />;
    if (typeof value === "number") return key === "historyWidth"
      ? <EvaSlider {...common} {...range!} value={value || widest + step} change={n => change(n > widest ? 0 : n)} />
      : <EvaSlider {...common} {...range!} value={value} />;
    if (options) return <EvaSegments {...common} options={options} value={value} />;
    if (key === "accent") return <InputGroup className="eu-input-group">
      <Input className="eu-input" aria-label={label} placeholder="Theme default" spellCheck={false}
        disabled={pinned} value={value} onValueChange={change} />
      <InputClear className="eu-input-clear" aria-label="Use the theme's accent">Reset</InputClear>
    </InputGroup>;
    if (key === "allowedHosts") return <InputGroup className="eu-input-group">
      <Input className="eu-input" aria-label={label} placeholder="All hosts" spellCheck={false} autoCapitalize="none"
        disabled={pinned} value={value} onValueChange={change} />
    </InputGroup>;
    return <EvaSelect {...common} value={value} options={[{ value: "", label: "Automatic" },
      ...Array.from(new Set([...remotes, value])).filter(Boolean).map(name => ({ value: name, label: name }))]} />;
  }
  return <TipProvider toggleable>
    <form className="settings" onSubmit={e => { e.preventDefault(); save(file); }}>
      <p>Shared by everyone using this server. Environment variables always win over settings saved here. Appearance changes show at once, but are only kept when you save.</p>
      {groups.map(group => <fieldset key={group}>
        <legend>{group}</legend>
        {keys.filter(key => fields[key].group === group).map(key => {
          const pinned = config.environment[key] !== undefined;
          const { label, hint } = fields[key];
          const value = (pinned ? config.values : file)[key];
          return <div className="setting" key={key}>
            <TipButton className="setting-name" tip={`${hint}\n\n${envName(key)}=${value}`}>{label}</TipButton>
            {control(key)}
            {pinned && <small className="mint">Set by {envName(key)}</small>}
          </div>;
        })}
      </fieldset>)}
      <div className="actions"><button className="eu-btn" data-variant="primary" disabled={busy}>Save YAML</button></div>
    </form>
  </TipProvider>;
}
