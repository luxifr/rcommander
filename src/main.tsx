import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeftRight, ChevronRight, CircleHelp, GitCompareArrows, Settings2 } from "lucide-react";
import { EvaShell } from "./components/evangelion/shell";
import { playSfx, setSfxEnabled } from "./components/evangelion/sfx";
import { address, defaults, hostList, type Config, type Entry, type Settings, type Source } from "./model";
import { api, download, useJobs, useMobile } from "./client";
import { Pane, usePane, type PaneState } from "./Pane";
import { Bookmarks, useBookmarks } from "./Bookmarks";
import { readExplorer, useSaveExplorer } from "./explorerState";
import { keys, type Action, type Modal } from "./modal";
import { ModalDialog } from "./ModalDialog";
import { Monitor } from "./Monitor";
import { HostAlert } from "./HostAlert";
import { useUploads } from "./uploads";
import { UploadStatus } from "./UploadStatus";
import { useShortcuts } from "./shortcuts";
import { useCompare } from "./useCompare";
import { IconButton, TipButton, TipProvider } from "./Tip";
import "./style.css";

function Load() {
  const [data, set] = useState<[Config, string[]]>();
  const [error, fail] = useState("");
  useEffect(() => {
    Promise.all([api<Config>("config"), api<string[]>("remotes")]).then(set).catch(e => fail(String(e)));
  }, []);
  if (!data) return <EvaShell theme={defaults.theme}><div className="message">
    {error || "Connecting to rclone…"}{error && <button className="eu-btn" onClick={() => location.reload()}>Reconnect</button>}
  </div></EvaShell>;
  return <Commander initial={data[0]} remotes={data[1]} />;
}

// Both panes, which one is active, and what is selected there.
function useExplorer(remotes: string[], initial: Settings, opts: Settings, mobile: boolean) {
  const [saved] = useState(() => readExplorer(remotes, initial));
  const [side, focus] = useState<number>(saved?.side ?? 0);
  const [revision, setRevision] = useState(0);
  const pick = (wanted: string, index: number) => remotes.includes(wanted) ? wanted : remotes[index] || remotes[0] || "";
  const left = usePane(pick(opts.leftRemote, 0), opts.showHidden, revision, initial.leftRemote, saved?.left);
  const right = usePane(pick(opts.rightRemote, 1), opts.showHidden, revision, initial.rightRemote, saved?.right);
  const saveScroll = useSaveExplorer(left.snapshot, right.snapshot, side);
  const panes = [left, right];
  const current = panes[side];
  const other = panes[1 - side];
  function switchPane() {
    focus(1 - side);
    other.list.current?.focus();
  }
  function swapPanes() {
    left.go(right.place.path, right.place.remote);
    right.go(left.place.path, left.place.remote);
    switchPane();
  }
  return {
    panes, side, focus, current, other, saveScroll, switchPane, swapPanes,
    refresh: useCallback(() => setRevision(n => n + 1), []),
    ...selection(current, mobile),
  };
}
type Explorer = ReturnType<typeof useExplorer>;

// Phones show no cursor, so only what is ticked counts there.
function selection(pane: PaneState, mobile: boolean) {
  if (!mobile) return { sources: pane.sources, single: pane.current };
  return { sources: pane.selected, single: pane.selected.length === 1 ? pane.selected[0] : undefined };
}

function useAppearance(opts: Settings) {
  useEffect(() => { setSfxEnabled(opts.sound); }, [opts.sound]);
  useEffect(() => {
    const shell = document.querySelector<HTMLElement>(".eu-shell")!;
    shell.style.setProperty("--text", `${opts.fontSize}px`);
    shell.style.setProperty("--history-width", opts.historyWidth ? `${opts.historyWidth}px` : "100vw");
    shell.style.setProperty("--eu-accent", opts.accent);
    shell.dataset.density = opts.density;
  }, [opts]);
}

// A file dropped beside the panes would otherwise replace the app with it.
function useRefuseFiles() {
  useEffect(() => {
    const refuse = (e: DragEvent) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); };
    window.addEventListener("dragover", refuse);
    window.addEventListener("drop", refuse);
    return () => {
      window.removeEventListener("dragover", refuse);
      window.removeEventListener("drop", refuse);
    };
  }, []);
}

// The open dialog, and the request it is waiting for.
function useModal(closed: () => void, submitted: () => void) {
  const [modal, setModal] = useState<Modal>();
  const [error, fail] = useState("");
  const [busy, lock] = useState(false);
  function show(next?: Modal) {
    fail(""); setModal(next);
    if (next) playSfx("select");
    else closed();
  }
  async function run(work: () => Promise<unknown>, stay: boolean) {
    lock(true); fail("");
    try {
      await work();
      if (!stay) show();
      playSfx("confirm");
      submitted();
    } catch (err) {
      fail(String(err));
      playSfx("alert");
    } finally { lock(false); }
  }
  function submit(work: () => Promise<unknown>, stay = false) {
    if (!busy) void run(work, stay);
  }
  return { modal, error, busy, show, fail, submit };
}

const always: Action[] = ["Settings", "History", "Help"];
const onSources: Action[] = ["Copy", "Move", "Delete"];

function isDisabled(action: Action, { current, sources, single }: Explorer) {
  if (always.includes(action)) return false;
  if (!current.place.remote) return true;
  if (action === "Mkdir") return false;
  if (onSources.includes(action)) return !sources.length;
  // Folders cannot be downloaded.
  return !single || action === "Download" && single.dir;
}

function modalFor(title: Exclude<Action, "View" | "Download">, { current, other, sources, single }: Explorer): Modal {
  switch (title) {
    case "Rename": return { title, item: single!, place: current.place };
    case "Mkdir": return { title, place: current.place };
    case "Delete": return { title, sources };
    case "Copy": case "Move": return { title, sources, destination: other.place };
    default: return { title };
  }
}

function TopBar({ explorer: { current, other, switchPane }, invoke, compare }: {
  explorer: Explorer; invoke: (action: Action) => void; compare: () => void;
}) {
  return <div className="top">
    <h1>R<span>COMMANDER</span></h1>
    <TipButton className="route" tip="Switch active pane (Tab)" onClick={switchPane}>
      <ArrowLeftRight /> <span>{current.place.remote}:</span><ChevronRight /><span>{other.place.remote}:</span>
    </TipButton>
    <IconButton tip="Compare panes (Shift+F2)" disabled={!current.place.remote} onClick={compare}><GitCompareArrows /></IconButton>
    <IconButton className="help" tip="Help (F1)" onClick={() => invoke("Help")}><CircleHelp /></IconButton>
    <IconButton tip="Settings (F9)" onClick={() => invoke("Settings")}><Settings2 /></IconButton>
  </div>;
}

function Panes({ explorer: { panes, side, focus, saveScroll }, remotes, mobile, open, show }: {
  explorer: Explorer; remotes: string[]; mobile: boolean;
  open: (pane: PaneState, item: Entry) => void; show: (next: Modal) => void;
}) {
  const bookmarks = useBookmarks();
  const dragging = useRef<Source[]>([]);
  if (!remotes.length) return <div className="message empty">No remotes found. Configure a remote with rclone config and restart RCommander.</div>;
  return <>
    {mobile && <nav className="tabs">{panes.map((p, i) =>
      <button key={i} aria-pressed={side === i} onClick={() => focus(i)}>{i ? "B" : "A"} · {p.place.remote}:</button>)}</nav>}
    <main>{panes.map((pane, i) => (!mobile || i === side) &&
      <Pane key={i} label={i ? "B" : "A"} pane={pane} active={i === side} activate={() => focus(i)} saveScroll={saveScroll}
        remotes={remotes} mobile={mobile} open={item => open(pane, item)}
        upload={picked => show({ title: "Upload", place: pane.place, picked })}
        drag={items => { dragging.current = items; }} drop={(destination, move) => {
          if (dragging.current.length) show({ title: move ? "Move" : "Copy", sources: dragging.current, destination });
        }}>
        <Bookmarks store={bookmarks} active={side === i} place={pane.place} remotes={remotes} mobile={mobile}
          focusList={() => pane.list.current?.focus()}
          jump={(item, opposite) => {
            const target = opposite ? panes[1 - i] : pane;
            if (address(target.place) !== address(item)) target.go(item.path, item.remote);
          }} />
      </Pane>)}
    </main>
  </>;
}

const mobileActions: Action[] = ["Download", "Rename", "Copy", "Move", "Mkdir", "Delete"];
function KeyBar({ explorer, mobile, invoke }: {
  explorer: Explorer; mobile: boolean; invoke: (action: Action) => void;
}) {
  return <nav className="keys">
    {Object.entries(keys).filter(([, action]) => !mobile || mobileActions.includes(action)).map(([key, action]) =>
      <button key={action} disabled={isDisabled(action, explorer)} onClick={() => invoke(action)}>
        {!mobile && <kbd>{key}</kbd>}{action}
      </button>)}
  </nav>;
}

function Commander({ initial, remotes }: { initial: Config; remotes: string[] }) {
  const [config, setConfig] = useState(initial);
  // Unsaved appearance settings, shown while the settings dialog is open.
  const [preview, setPreview] = useState<Partial<Settings>>();
  const opts = useMemo(() => ({ ...config.values, ...preview }), [config, preview]);
  const mobile = useMobile();
  const feed = useJobs(opts.pollMs);
  const explorer = useExplorer(remotes, initial.values, opts, mobile);
  const { current, refresh } = explorer;
  const uploads = useUploads(() => { feed.refresh(); refresh(); });
  useRefuseFiles();
  const comparison = useCompare(explorer.panes);
  const dialog = useModal(() => {
    setPreview(undefined);
    current.list.current?.focus();
  }, feed.refresh);
  const { modal, show } = dialog;
  useEffect(() => { if (feed.completed) refresh(); }, [feed.completed, refresh]);
  useAppearance(opts);

  function open(pane: PaneState, item: Entry) {
    if (item.dir) pane.go(item.path);
    else show({ title: "View", item });
  }
  // Enter already opens a folder, so viewing one counts its size instead.
  function view(item: Entry) {
    if (item.dir) current.measure(item);
    else show({ title: "View", item });
  }
  function invoke(action: Action) {
    if (isDisabled(action, explorer)) return;
    if (action === "View") view(explorer.single!);
    else if (action === "Download") download(explorer.single!);
    else show(modalFor(action, explorer));
  }
  useShortcuts(!modal, {
    current, invoke, open: item => open(current, item),
    switchPane: explorer.switchPane, swapPanes: explorer.swapPanes, compare: comparison.compare,
  });
  return <EvaShell theme={opts.theme} postProcessing={opts.glow} className="console"><TipProvider>
    <TopBar explorer={explorer} invoke={invoke} compare={comparison.compare} />
    {!hostList(config.values.allowedHosts).length && <HostAlert config={config} saved={setConfig} />}
    <Panes explorer={explorer} remotes={remotes} mobile={mobile} open={open} show={show} />
    <Monitor feed={feed} expand={() => invoke("History")} stop={job => show({ title: "Stop", job })} />
    <UploadStatus uploads={uploads} />
    {comparison.result && <div className="upload-status"><div role="status">
      <span>{comparison.result}</span><button className="eu-btn" onClick={comparison.dismiss}>Dismiss</button>
    </div></div>}
    <KeyBar explorer={explorer} mobile={mobile} invoke={invoke} />
    {modal && <ModalDialog modal={modal} app={{
      ...dialog, config, setConfig, remotes, mobile, feed, refresh,
      place: current.place, overwrite: opts.overwrite, unmark: () => current.mark([]),
      upload: uploads.add,
      preview: change => setPreview(old => ({ ...old, ...change })),
    }} />}
  </TipProvider></EvaShell>;
}

createRoot(document.getElementById("root")!).render(<Load />);
