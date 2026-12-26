import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import {
  ArrowDown, ArrowUp, ArrowUpLeft, Check, ChevronRight, ChevronsUp,
  File, FileArchive, FileCode2, FileImage, FileMusic, FileText, Film, Folder,
  FolderOpen, RefreshCw, Search, X,
} from "lucide-react";
import { address, type Entry, type Place, type Source } from "./model";
import { TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useOverflowTooltip } from "./OverflowTooltip";
import { IconButton } from "./Tip";
import { EvaSelect } from "./controls";
import { useVirtualRows } from "./virtualRows";
import { api, bytes } from "./client";
import type { PaneView } from "./explorerState";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export function usePane(remote: string, hidden: boolean, revision: number, startup: string, saved?: PaneView) {
  const [place, setPlace] = useState(saved?.place ?? { remote, path: "" });
  const [files, setFiles] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [cursor, point] = useState<number | string>(saved?.cursor || 0);
  const [marked, mark] = useState<string[]>(saved?.marked ?? []);
  const [filter, filterBy] = useState(saved?.filter ?? "");
  const [sort, setSort] = useState<PaneView["sort"]>(saved?.sort ?? { column: "name", sign: 1 });
  const [version, bump] = useState(0);
  const [steps, step] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const scrollTop = useRef(saved?.scrollTop ?? 0);
  useEffect(() => {
    if (!place.remote) { setLoading(false); return; }
    let live = true;
    setLoading(true);
    setError("");
    api<Entry[]>("list", place).then(result => {
      if (!live) return;
      setFiles(result);
      const paths = new Set(result.map(f => f.path));
      mark(old => old.filter(p => paths.has(p)));
    }).catch(err => {
      if (live) { setError(String(err)); setFiles([]); }
    }).finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [place, revision, version]);
  const rows = useMemo(() => {
    const { column, sign } = sort;
    return files.filter(f => (hidden || !f.name.startsWith(".")) &&
      f.name.toLowerCase().includes(filter.toLowerCase())).sort((a, b) => {
      const order = column === "size" ? a.size - b.size : collator.compare(a[column], b[column]);
      return Number(b.dir) - Number(a.dir) || order * sign || collator.compare(a.name, b.name);
    });
  }, [files, sort, hidden, filter]);
  const index = Math.max(0, typeof cursor === "string"
    ? rows.findIndex(f => f.path === cursor) : Math.min(cursor, rows.length - 1));
  const current = rows[index];
  const cursorPath = current?.path ?? (typeof cursor === "string" ? cursor : "");
  const snapshot = useCallback(() => ({
    startup, place, marked, filter, sort, cursor: cursorPath, scrollTop: scrollTop.current,
  }), [startup, place, marked, filter, sort, cursorPath]);
  const marks = useMemo(() => new Set(marked), [marked]);
  const selected = useMemo(() => rows.filter(f => marks.has(f.path)), [rows, marks]);
  const sources = selected.length ? selected : current ? [current] : [];
  function go(path: string, nextRemote = place.remote) {
    const prefix = path ? `${path}/` : "";
    const parent = nextRemote === place.remote && place.path.startsWith(prefix) && place.path.length > prefix.length;
    point(parent ? prefix + place.path.slice(prefix.length).split("/")[0] : 0);
    scrollTop.current = 0;
    setFiles([]); setLoading(true); mark([]); filterBy("");
    setPlace({ remote: nextRemote, path });
  }
  function toggle(file: Entry) {
    mark(old => old.includes(file.path) ? old.filter(p => p !== file.path) : [...old, file.path]);
  }
  return {
    place, rows, current, sources, selected, marks, toggle, mark, index, point, steps,
    // Scrolls to the cursor even if it was already on that row.
    moveTo: (row: number) => { point(row); step(n => n + 1); },
    filter, filterBy, sort, setSort, loading, error, list, search, go, snapshot, scrollTop,
    up: () => go(place.path.split("/").slice(0, -1).join("/")),
    refresh: () => bump(n => n + 1),
  };
}

function FileIcon({ item }: { item: Entry }) {
  if (item.dir) return <Folder className="folder" fill="currentColor" />;
  const ext = item.name.split(".").pop()?.toLowerCase();
  if (ext && /^(zip|tar|gz|7z|rar|xz)$/.test(ext)) return <FileArchive className="mint" />;
  if (ext && /^(jpg|png|webp|svg|jpeg|heic|gif)$/.test(ext)) return <FileImage className="blue" />;
  if (ext && /^(mp3|flac|wav|ogg)$/.test(ext)) return <FileMusic className="mint" />;
  if (ext && /^(mp4|avi|mov|mkv)$/.test(ext)) return <Film className="blue" />;
  if (ext && /^(tsx?|jsx?|json|html|css|py|mjs|yaml)$/.test(ext)) return <FileCode2 className="mint" />;
  if (ext && /^(txt|md|pdf|docx?)$/.test(ext)) return <FileText />;
  return <File />;
}

interface PaneProps {
  children: ReactNode;
  saveScroll: () => void;
  pane: ReturnType<typeof usePane>;
  label: string;
  active: boolean;
  activate: () => void;
  remotes: string[];
  mobile: boolean;
  basket: Source[];
  toggleBasket: (item: Entry) => void;
  open: (item: Entry) => void;
  drop: (dest: Place, move: boolean) => void;
  drag: (items: Source[]) => void;
}

export function Pane({ pane: p, label, active, activate, remotes, mobile, basket, toggleBasket, open, drag, drop, children, saveScroll }: PaneProps) {
  const [over, setOver] = useState(false);
  const tooltip = useOverflowTooltip();
  const crumbs = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth;
  }, [p.place]);
  const view = useVirtualRows(p.list, p.rows.length);
  const previousView = useRef<{ place: Place; cursor?: string; steps: number } | undefined>(undefined);
  useLayoutEffect(() => {
    if (p.loading || p.error || !p.list.current) return;
    const previous = previousView.current;
    previousView.current = { place: p.place, cursor: p.current?.path, steps: p.steps };
    if (!previous) {
      p.list.current.scrollTop = p.scrollTop.current;
      view.update();
    } else if (previous.place !== p.place || previous.cursor !== p.current?.path || previous.steps !== p.steps) {
      view.reveal(p.index);
    }
  }, [p.loading, p.error, p.place, p.current?.path, p.steps]);
  const parts = p.place.path.split("/").filter(Boolean);
  const folders = p.rows.filter(f => f.dir).length;
  const basketPaths = new Set(basket.map(address));
  const all = p.rows.length > 0 && (mobile ? p.rows.every(f => basketPaths.has(address(f))) : p.selected.length === p.rows.length);
  const selectAll = () => p.mark(all ? [] : p.rows.map(f => f.path));
  function allowDrop(e: DragEvent) {
    if (!e.dataTransfer.types.includes("application/x-rcommander")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.shiftKey ? "move" : "copy";
    setOver(true);
  }
  return <section aria-label={`Pane ${label}`} className={`pane ${active ? "active" : ""} ${over ? "drop" : ""}`}
    onPointerDown={activate} onFocus={activate} onDragOver={allowDrop}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
    onDrop={e => { e.preventDefault(); setOver(false); drop(p.place, e.shiftKey); }}>
    <header className="remote">
      <strong>{label}</strong>
      <EvaSelect label={`Remote ${label}`} value={p.place.remote} change={remote => p.go("", remote)}
        options={remotes.map(r => ({ value: r, label: `${r}:` }))} />
      <IconButton tip="Parent directory (Backspace)" disabled={!p.place.path} onClick={p.up}><ChevronsUp /></IconButton>
      <IconButton tip="Refresh (Ctrl+R)" onClick={p.refresh}><RefreshCw className={p.loading ? "spin" : ""} /></IconButton>
    </header>
    <div className="path">
      <IconButton tip="Root" onClick={() => p.go("")}><FolderOpen /> /</IconButton>
      <div className="crumbs" ref={crumbs} onWheel={e => {
        if (!e.deltaX && !e.shiftKey && !e.ctrlKey) e.currentTarget.scrollLeft += e.deltaY;
      }}>
        {parts.map((part, i) => <button key={i} onClick={() => p.go(parts.slice(0, i + 1).join("/"))}>{part} /</button>)}
      </div>
      {children}
      <label className="filter"><Search /><input placeholder="Filter" aria-label={`Filter ${label}`} ref={p.search} value={p.filter}
        onChange={e => { p.filterBy(e.target.value); p.point(0); }}
        onKeyDown={e => {
          if (e.key === "Escape") { p.filterBy(""); p.list.current?.focus(); }
          if (e.key === "Enter") p.list.current?.focus();
        }} />
        {p.filter && <IconButton tip="Clear filter" onClick={() => p.filterBy("")}><X /></IconButton>}
      </label>
    </div>
    <div className="columns grid">
      <IconButton tip={mobile ? "Toggle visible files in basket" : "Select all"} onClick={() => {
        if (!mobile) selectAll();
        else for (const f of p.rows) if (all || !basketPaths.has(address(f))) toggleBasket(f);
      }}><span className="box">{all && <Check />}</span></IconButton>
      {(["name", "size", "modified"] as const).map(column =>
        <button key={column} onClick={() => {
          p.setSort({ column, sign: column === p.sort.column && p.sort.sign === 1 ? -1 : 1 }); p.point(0);
        }}>{column}{p.sort.column === column && (p.sort.sign === 1 ? <ArrowUp /> : <ArrowDown />)}</button>)}
    </div>
    <div className="listing" ref={p.list} tabIndex={0} aria-label={`Files ${label}`} onScroll={e => {
      view.update();
      if (p.error || (p.loading && !p.rows.length) || p.scrollTop.current === e.currentTarget.scrollTop) return;
      p.scrollTop.current = e.currentTarget.scrollTop;
      saveScroll();
    }}>
      {p.place.path && <button className="parent" onClick={p.up}><ArrowUpLeft /> ..</button>}
      {p.error ? <div className="message alarm">{p.error}<button className="eu-btn" onClick={p.refresh}>Retry</button></div>
        : !p.rows.length && <div className="message">{p.loading ? "Reading remote…" : p.filter ? "No matches" : "Empty directory"}</div>}
      <div className="rows" ref={view.body} style={view.style}>{p.rows.slice(view.first, view.last).map((f, offset) => {
        const i = view.first + offset;
        const marked = mobile ? basketPaths.has(address(f)) : p.marks.has(f.path);
        return <div key={f.path} className={`grid file ${i % 2 ? "even" : ""} ${marked ? "marked" : ""} ${p.index === i ? "cursor" : ""}`}
          draggable={!mobile} onDragStart={e => {
            e.dataTransfer.setData("application/x-rcommander", address(f));
            e.dataTransfer.effectAllowed = "copyMove";
            drag(marked ? p.selected : [f]);
            p.point(i);
            if (!marked) p.mark([f.path]);
          }} onDragEnd={() => drag([])}>
          <button aria-label={`${mobile ? "Basket" : "Mark"} ${f.name}`} aria-pressed={marked} tabIndex={-1}
            onClick={() => { p.point(i); if (mobile) toggleBasket(f); else p.toggle(f); }}>
            <span className="box">{marked && <Check />}</span>
          </button>
          <TooltipTrigger className="item" controller={tooltip.controller} payload={f.name} tabIndex={-1} onClick={e => {
            if (e.shiftKey) p.mark(p.rows.slice(Math.min(i, p.index), Math.max(i, p.index) + 1).map(x => x.path));
            else if (e.ctrlKey || e.metaKey) p.toggle(f);
            else if (mobile) open(f);
            p.point(i);
          }} onDoubleClick={() => { if (!mobile) open(f); }}>
            <FileIcon item={f} /><span data-truncate>{f.name}</span>
            {mobile && f.dir && <ChevronRight />}
          </TooltipTrigger>
          <span>{f.dir ? "<DIR>" : bytes(f.size)}</span>
          <time dateTime={f.modified}>{f.modified?.slice(0, 16).replace("T", " ")}</time>
        </div>;
      })}</div>
    </div>
    {tooltip.content}
    <footer className="summary">
      <span>{folders} {folders === 1 ? "dir" : "dirs"} · {p.rows.length - folders} {p.rows.length - folders === 1 ? "file" : "files"}</span>
      <b>{mobile || !p.selected.length ? bytes(p.rows.reduce((n, f) => n + Math.max(0, f.size), 0)) : `${p.selected.length} marked`}</b>
    </footer>
  </section>;
}
