import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeftRight, ChevronRight, CircleHelp, Settings2, ShoppingBasket, X } from "lucide-react";
import { EvaShell } from "./components/evangelion/shell";
import { playSfx, setSfxEnabled } from "./components/evangelion/sfx";
import { address, basename, defaults, join, type Config, type Entry, type Job, type Place, type Settings, type Source } from "./model";
import { api, useJobs, useMobile } from "./client";
import { Pane, usePane } from "./Pane";
import { Bookmarks, useBookmarks } from "./Bookmarks";
import { readExplorer, useSaveExplorer } from "./explorerState";
import { History, Monitor, RetryAll } from "./Monitor";
import { PreflightSummary } from "./PreflightSummary";
import { SettingsForm } from "./Settings";
import { Help } from "./Help";
import { IconButton, TipButton, TipProvider } from "./Tip";
import { Input } from "@ui-sdk/react/input";
import "./style.css";

const keys = ["Help", "Basket", "View", "Rename", "Copy", "Move", "Mkdir", "Delete", "Settings", "History"] as const;
type Action = typeof keys[number];
type Modal =
  | { title: "Help" | "Basket" | "Settings" | "History" }
  | { title: "Clear history" | "Stop all" | "Retry all"; jobs: Job[] }
  | { title: "View"; item: Source }
  | { title: "Mkdir" | "Rename"; place: Place; item?: Source }
  | { title: "Copy" | "Move" | "Delete"; sources: Source[]; destination?: Place; basket: boolean }
  | { title: "Retry" | "Stop"; job: Job };

function Dialog({ title, close, children, error }: {
  title: string; close: () => void; children: ReactNode; error: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pressedOutside = useRef(false);
  // The backdrop belongs to the dialog element, so only the position tells them apart.
  function outside(e: MouseEvent) {
    const box = e.currentTarget.getBoundingClientRect();
    return e.target === e.currentTarget &&
      (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom);
  }
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    // Browsers would focus the close button and may draw a focus ring on it.
    (element.querySelector<HTMLElement>("[data-autofocus]") ?? element).focus();
  }, []);
  return <dialog ref={dialog} tabIndex={-1} onCancel={e => { e.preventDefault(); close(); }} aria-label={title}
    onPointerDown={e => { pressedOutside.current = outside(e); }}
    onClick={e => { if (pressedOutside.current && outside(e)) close(); }}>
    <TipProvider>
      <header><h2>{title}</h2><IconButton tip="Close (Esc)" onClick={close}><X /></IconButton></header>
      {error && <div role="alert" className="problem">{error}</div>}
      <div className="body">{children}</div>
    </TipProvider>
  </dialog>;
}

function Preview({ item }: { item: Source }) {
  const [text, set] = useState("Loading…");
  useEffect(() => {
    api<string>("view", item).then(set).catch(e => set(String(e)));
  }, [item]);
  return <><h3>{address(item)}</h3>Text preview · first 64 KiB<pre>{text}</pre></>;
}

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

function Commander({ initial, remotes }: { initial: Config; remotes: string[] }) {
  const [config, setConfig] = useState(initial);
  // Unsaved appearance settings, shown while the settings dialog is open.
  const [preview, setPreview] = useState<Partial<Settings>>();
  const opts = useMemo(() => ({ ...config.values, ...preview }), [config, preview]);
  const mobile = useMobile();
  const [saved] = useState(() => readExplorer(remotes, initial.values));
  const [side, focus] = useState<number>(saved?.side ?? 0);
  const [revision, refresh] = useState(0);
  const [basket, setBasket] = useState<Source[]>(saved?.basket ?? []);
  const [modal, setModal] = useState<Modal>();
  const [error, fail] = useState("");
  const [busy, lock] = useState(false);
  const dragging = useRef<Source[]>([]);
  const feed = useJobs(opts.pollMs);
  const bookmarks = useBookmarks();
  const completed = feed.completed;
  const left = usePane(remotes.includes(opts.leftRemote) ? opts.leftRemote : remotes[0] || "",
    opts.showHidden, revision, initial.values.leftRemote, saved?.left);
  const right = usePane(remotes.includes(opts.rightRemote) ? opts.rightRemote : remotes[1] || remotes[0] || "",
    opts.showHidden, revision, initial.values.rightRemote, saved?.right);
  const saveScroll = useSaveExplorer(left.snapshot, right.snapshot, side, basket);
  const panes = [left, right];
  const current = panes[side];
  const other = panes[1 - side];
  useEffect(() => { if (completed) refresh(n => n + 1); }, [completed]);
  useEffect(() => { setSfxEnabled(opts.sound); }, [opts.sound]);
  useEffect(() => {
    const shell = document.querySelector<HTMLElement>(".eu-shell")!;
    shell.style.setProperty("--text", `${opts.fontSize}px`);
    shell.style.setProperty("--history-width", opts.historyWidth ? `${opts.historyWidth}px` : "100vw");
    shell.style.setProperty("--eu-accent", opts.accent);
    shell.dataset.density = opts.density;
  }, [opts]);

  function show(next?: Modal) {
    fail(""); setModal(next); setPreview(undefined);
    if (next) playSfx("select");
    else current.list.current?.focus();
  }
  async function submit(work: () => Promise<unknown>, stay = false) {
    if (busy) return;
    lock(true); fail("");
    try {
      await work();
      if (!stay) show();
      playSfx("confirm");
      feed.refresh();
    } catch (err) {
      fail(String(err));
      playSfx("alert");
    } finally { lock(false); }
  }
  function toggleBasket(item: Source) {
    setBasket(items => items.some(i => address(i) === address(item))
      ? items.filter(i => address(i) !== address(item)) : [...items, item]);
  }
  function addMarked() {
    setBasket(items => Array.from(new Map([...items, ...current.sources].map(i => [address(i), i])).values()));
    current.mark([]);
  }
  function open(item: Entry) {
    if (item.dir) current.go(item.path);
    else show({ title: "View", item });
  }
  function switchPane() {
    focus(1 - side);
    other.list.current?.focus();
  }
  function disabled(action: Action) {
    if (action === "Settings" || action === "History" || action === "Help" || action === "Basket") return false;
    if (!current.place.remote) return true;
    if (action === "Mkdir") return false;
    if (action === "Copy" || action === "Move" || action === "Delete") return mobile ? !basket.length : !current.sources.length;
    return !current.current;
  }
  function invoke(title: Action) {
    if (disabled(title)) return;
    switch (title) {
      case "View": open(current.current); break;
      case "Rename": show({ title, item: current.current, place: current.place }); break;
      case "Mkdir": show({ title, place: current.place }); break;
      case "Delete": show({ title, sources: mobile ? basket : current.sources, basket: mobile }); break;
      case "Copy": case "Move":
        show({ title, sources: mobile ? basket : current.sources, destination: mobile ? current.place : other.place, basket: mobile });
        break;
      default: show({ title });
    }
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest(".hotlist")) return;
      if (modal || e.altKey || e.metaKey || e.target instanceof HTMLInputElement) return;
      // The list of an open select, and the keys that open it.
      if (e.defaultPrevented || e.target instanceof Element && (e.target.closest(".eu-select-content") ||
        e.target.closest(".eu-select-trigger") && ["ArrowUp", "ArrowDown", "Enter", " "].includes(e.key))) return;
      if (e.ctrlKey) {
        if (e.key === "r") current.refresh();
        else if (e.key === "a") current.mark(current.rows.map(f => f.path));
        else if (e.key === "u") {
          left.go(right.place.path, right.place.remote);
          right.go(left.place.path, left.place.remote);
          switchPane();
        } else return;
      } else if (/^F([1-9]|10)$/.test(e.key)) {
        invoke(e.shiftKey && e.key === "F6" ? "Rename" : keys[Number(e.key.slice(1)) - 1]);
      } else if (e.key === "Tab") switchPane();
      else if (e.key === "/") current.search.current?.focus();
      else if (e.key === "Escape") { current.mark([]); current.filterBy(""); }
      else if (e.key === "Backspace" && current.place.path) current.up();
      else if (e.key === "Delete") invoke("Delete");
      else if (current.current) {
        const i = current.index;
        const steps: Record<string, number> = { ArrowDown: i + 1, ArrowUp: i - 1, PageDown: i + 10, PageUp: i - 10, Home: 0, End: current.rows.length - 1 };
        if (Object.hasOwn(steps, e.key)) {
          current.moveTo(Math.max(0, Math.min(current.rows.length - 1, steps[e.key])));
          current.list.current?.focus();
        } else if (e.key === "Enter") {
          if (e.target instanceof HTMLButtonElement && !e.target.closest(".listing")) return;
          open(current.current);
        } else if (e.key === "Insert" || e.key === " ") {
          if (mobile) toggleBasket(current.current);
          else current.toggle(current.current);
          if (e.key === "Insert") current.point(Math.min(i + 1, current.rows.length - 1));
        } else return;
      } else return;
      e.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const transferWarning = opts.overwrite ? "Existing files may be overwritten." : "Existing files are protected against changes.";
  return <EvaShell theme={opts.theme} postProcessing={opts.glow} className="console"><TipProvider>
    <div className="top">
      <h1>R<span>COMMANDER</span></h1>
      <TipButton className="route" tip="Switch active pane (Tab)" onClick={switchPane}>
        <ArrowLeftRight /> <span>{current.place.remote}:</span><ChevronRight /><span>{other.place.remote}:</span>
      </TipButton>
      <TipButton className="basket" tip="Basket (F2)" onClick={() => invoke("Basket")}><ShoppingBasket /><span>Basket</span> <b>{basket.length}</b></TipButton>
      <IconButton tip="Help (F1)" onClick={() => invoke("Help")}><CircleHelp /></IconButton>
      <IconButton tip="Settings (F9)" onClick={() => invoke("Settings")}><Settings2 /></IconButton>
    </div>
    {mobile && !!remotes.length && <nav className="tabs">{panes.map((p, i) =>
      <button key={i} aria-pressed={side === i} onClick={() => focus(i)}>{i ? "B" : "A"} · {p.place.remote}:</button>)}</nav>}
    {!remotes.length ? <div className="message empty">No remotes found. Configure a remote with rclone config and restart RCommander.</div> :
      <main>{panes.map((pane, i) => (!mobile || i === side) &&
        <Pane key={i} label={i ? "B" : "A"} pane={pane} active={i === side} activate={() => focus(i)} saveScroll={saveScroll}
          remotes={remotes} mobile={mobile} basket={basket} toggleBasket={toggleBasket}
          open={item => { if (item.dir) pane.go(item.path); else show({ title: "View", item }); }}
          drag={items => { dragging.current = items; }} drop={(destination, move) => {
            if (dragging.current.length) show({ title: move ? "Move" : "Copy", sources: dragging.current, destination, basket: false });
          }}>
          <Bookmarks store={bookmarks} active={side === i} place={pane.place} remotes={remotes} mobile={mobile}
            focusList={() => pane.list.current?.focus()}
            jump={(item, opposite) => {
              const target = opposite ? panes[1 - i] : pane;
              if (address(target.place) !== address(item)) target.go(item.path, item.remote);
            }} />
        </Pane>)}
      </main>}
    <Monitor feed={feed} expand={() => invoke("History")} stop={job => show({ title: "Stop", job })} />
    <nav className="keys">
      {keys.map((action, i) => (!mobile || ["Basket", "Copy", "Move", "Mkdir", "Delete"].includes(action)) &&
        <button key={action} disabled={disabled(action)} onClick={() => invoke(action)}>
          {!mobile && <kbd>F{i + 1}</kbd>}{action}{mobile && (action === "Copy" || action === "Move") && " here"}
        </button>)}
    </nav>
    {modal && <Dialog key={modal.title} title={modal.title} close={() => { if (!busy) show(); }} error={error}>
      {modal.title === "Help" && <Help mobile={mobile} actions={keys} />}
      {modal.title === "Settings" && <SettingsForm config={config} remotes={remotes} busy={busy}
        preview={change => setPreview(old => ({ ...old, ...change }))}
        save={file => submit(async () => setConfig(await api<Config>("config", { file }, "PUT")))} />}
      {modal.title === "History" && <History feed={feed} retry={job => show({ title: "Retry", job })}
        stop={job => show({ title: "Stop", job })}
        retryAll={jobs => show({ title: "Retry all", jobs })}
        ackAll={jobs => submit(() => api("jobs/ack", { ids: jobs.map(j => j.id) }), true)}
        stopAll={jobs => show({ title: "Stop all", jobs })}
        clear={jobs => show({ title: "Clear history", jobs })}
        ack={job => submit(() => api(`jobs/${job.id}/ack`, {}), true)} />}
      {modal.title === "Clear history" && <>
        <p>Permanently remove {modal.jobs.length} finished {modal.jobs.length === 1 ? "operation" : "operations"} from the shared history?</p>
        <p>This includes failed operations ({modal.jobs.filter(j => j.state === "failed").length}),
          their error reports and retry options. Files, running transfers and queued jobs are unaffected.</p>
        <div className="actions">
          <button className="eu-btn" disabled={busy} onClick={() => show({ title: "History" })}>Cancel</button>
          <button className="eu-btn" data-variant="emergency" disabled={busy} onClick={() =>
            submit(() => api("jobs/clear", { ids: modal.jobs.map(j => j.id) }))}>Confirm clear</button>
        </div>
      </>}
      {modal.title === "View" && <>
        <Preview item={modal.item} />
        <div className="actions">
          <button className="eu-btn" onClick={() => show({ title: "Rename", place: current.place, item: modal.item })}>Rename</button>
          <button className="eu-btn" onClick={() => toggleBasket(modal.item)}>{basket.some(i => address(i) === address(modal.item)) ? "Remove from" : "Add to"} basket</button>
        </div>
      </>}
      {modal.title === "Basket" && <>
        {!basket.length && <p>Basket empty. Mark sources, then navigate to the destination.</p>}
        {basket.map(item => <div className="basket-line" key={address(item)}>{address(item)}
          <IconButton tip="Remove from basket" onClick={() => toggleBasket(item)}><X /></IconButton>
        </div>)}
        <h3>Destination · {address(current.place)}</h3>
        <div className="actions">
          {!mobile && <button className="eu-btn" disabled={!current.sources.length} onClick={addMarked}>Add selection</button>}
          <button className="eu-btn" disabled={!basket.length} onClick={() => setBasket([])}>Clear</button>
          <button className="eu-btn" disabled={basket.length !== 1} onClick={() => {
            const item = basket[0];
            show({ title: "Rename", item, place: { remote: item.remote, path: item.path.split("/").slice(0, -1).join("/") } });
          }}>Rename</button>
          {(["Copy", "Move"] as const).map(title => <button key={title} className="eu-btn" disabled={!basket.length}
            onClick={() => show({ title, sources: basket, destination: current.place, basket: true })}>{title} here</button>)}
        </div>
      </>}
      {(modal.title === "Mkdir" || modal.title === "Rename") && <form onSubmit={e => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get("name"));
        void submit(async () => {
          if (modal.item) {
            const item = modal.item;
            await api("rename", { item, name });
            setBasket(items => items.filter(i => address(i) !== address(item)));
          }
          else {
            await api("mkdir", { ...modal.place, path: join(modal.place.path, name), dir: true });
            refresh(n => n + 1);
          }
        });
      }}>
        <p>{address(modal.place)}</p>
        <Input className="eu-input" data-autofocus required name="name" aria-label="Name" placeholder="Name" defaultValue={modal.item ? basename(modal.item) : ""} />
        {modal.item && <p>{transferWarning}</p>}
        <div className="actions"><button className="eu-btn" data-variant="primary" disabled={busy}>{modal.title}</button></div>
      </form>}
      {"sources" in modal && <>
        <h3>{modal.sources.length} selected</h3>
        {modal.sources.map(item => <div className="basket-line" key={address(item)}>{address(item)}</div>)}
        {modal.destination && <h3>To · {address(modal.destination)}/</h3>}
        {modal.destination && modal.title !== "Delete" && <PreflightSummary
          action={modal.title === "Move" ? "move" : "copy"} sources={modal.sources} destination={modal.destination} />}
        <p>{modal.title === "Delete" ? "Permanently delete these items and all their contents?" :
          `${transferWarning}${modal.title === "Move" ? " Transferred files will be removed from the source." : ""}`}</p>
        <div className="actions">
          <button className="eu-btn" disabled={busy} onClick={() => show()}>Cancel</button>
          <button className="eu-btn" data-variant={modal.title === "Delete" ? "emergency" : "primary"} disabled={busy}
            onClick={() => submit(async () => {
              if (modal.title === "Delete") await api("delete", modal.sources);
              else await api("transfer", { sources: modal.sources, action: modal.title.toLowerCase(), destination: modal.destination });
              if (modal.basket) setBasket([]);
              current.mark([]);
            })}>Confirm {modal.title}</button>
        </div>
      </>}
      {modal.title === "Retry all" && <>
        <p>Retry these sources with current settings. {transferWarning} Folder operations recheck the remaining contents.</p>
        <RetryAll jobs={modal.jobs} busy={busy} submit={ids => submit(() => api("jobs/retry", { ids }))} />
      </>}
      {modal.title === "Stop all" && <>
        <p>Stop {modal.jobs.length} running and queued operations? This includes work queued from other browsers.</p>
        <p>Changes already made are kept, including finished files. Each job can be retried from the history.</p>
        <div className="actions">
          <button className="eu-btn" disabled={busy} onClick={() => show({ title: "History" })}>Keep going</button>
          <button className="eu-btn" data-variant="emergency" disabled={busy} onClick={() =>
            submit(() => api("jobs/stop", { ids: modal.jobs.map(j => j.id) }))}>Confirm stop all</button>
        </div>
      </>}
      {modal.title === "Stop" && <>
        <h3>{modal.job.action} · {address(modal.job.source)}</h3>
        {modal.job.target && <p>To {address(modal.job.target)}</p>}
        <p>Changes already made are kept, including finished files. You can retry from the history. Other queued jobs continue.</p>
        <div className="actions">
          <button className="eu-btn" disabled={busy} onClick={() => show()}>Keep going</button>
          <button className="eu-btn" data-variant="emergency" disabled={busy} onClick={() =>
            submit(() => api(`jobs/${modal.job.id}/stop`, {}))}>Confirm stop</button>
        </div>
      </>}
      {modal.title === "Retry" && <>
        <h3>{modal.job.action} · {address(modal.job.source)}</h3>
        {modal.job.target && <p>To {address(modal.job.target)}. {transferWarning}</p>}
        <p>Retry the source with current settings. Folder operations recheck the remaining contents.</p>
        <div className="actions"><button className="eu-btn" data-variant="primary" disabled={busy} onClick={() =>
          submit(() => api(`jobs/${modal.job.id}/retry`, {}))}>Confirm retry</button></div>
      </>}
    </Dialog>}
  </TipProvider></EvaShell>;
}

createRoot(document.getElementById("root")!).render(<Load />);
