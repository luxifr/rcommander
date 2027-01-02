import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent, type ReactNode, type UIEvent } from "react";
import {
  ArrowDown, ArrowUp, ArrowUpLeft, Check, ChevronRight, ChevronsUp,
  File, FileArchive, FileCode2, FileImage, FileMusic, FileText, Film, Folder,
  FolderOpen, FolderUp, RefreshCw, Search, Upload, X,
} from "lucide-react";
import { address, type Entry, type Place, type Source } from "./model";
import { TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useOverflowTooltip } from "./OverflowTooltip";
import { IconButton } from "./Tip";
import { EvaSelect } from "./controls";
import { useVirtualRows } from "./virtualRows";
import { api, bytes } from "./client";
import type { PaneView } from "./explorerState";
import { useFolderSizes } from "./folderSizes";
import { dropped, pickedFiles, pickedFolder, type Picked } from "./picked";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
type Sort = PaneView["sort"];

function sortRows(files: Entry[], { column, sign }: Sort) {
  return files.sort((a, b) => {
    const order = column === "size" ? a.size - b.size : collator.compare(a[column], b[column]);
    return Number(b.dir) - Number(a.dir) || order * sign || collator.compare(a.name, b.name);
  });
}

// The folder's files, and which of them are marked.
function useListing(place: Place, revision: number, initialMarks: string[]) {
  const [files, setFiles] = useState<Entry[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [marked, mark] = useState<string[]>(initialMarks);
  const [version, bump] = useState(0);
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
  return {
    files, error, loading, marked, mark,
    clear: () => { setFiles([]); setLoading(true); mark([]); },
    refresh: () => bump(n => n + 1),
  };
}

// The cursor is a path, or a row number while there is no path to follow.
function locate(rows: Entry[], cursor: number | string) {
  const index = Math.max(0, typeof cursor === "string"
    ? rows.findIndex(f => f.path === cursor) : Math.min(cursor, rows.length - 1));
  const current: Entry | undefined = rows[index];
  return { index, current, path: current?.path ?? (typeof cursor === "string" ? cursor : "") };
}

const initialView = (remote: string): Omit<PaneView, "startup"> => ({
  place: { remote, path: "" }, cursor: "", marked: [], filter: "", sort: { column: "name", sign: 1 }, scrollTop: 0,
});

export function usePane(remote: string, hidden: boolean, revision: number, startup: string, saved?: PaneView) {
  const [initial] = useState(saved ?? initialView(remote));
  const [place, setPlace] = useState(initial.place);
  const [cursor, point] = useState<number | string>(initial.cursor || 0);
  const [filter, filterBy] = useState(initial.filter);
  const [sort, setSort] = useState(initial.sort);
  const [steps, step] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const scrollTop = useRef(initial.scrollTop);
  const { files, error, loading, marked, mark, clear, refresh } = useListing(place, revision, initial.marked);
  const rows = useMemo(() => sortRows(files.filter(f => (hidden || !f.name.startsWith(".")) &&
    f.name.toLowerCase().includes(filter.toLowerCase())), sort), [files, sort, hidden, filter]);
  const { index, current, path: cursorPath } = locate(rows, cursor);
  const snapshot = useCallback(() => ({
    startup, place, marked, filter, sort, cursor: cursorPath, scrollTop: scrollTop.current,
  }), [startup, place, marked, filter, sort, cursorPath]);
  const marks = useMemo(() => new Set(marked), [marked]);
  const folderSizes = useFolderSizes(files);
  const selected = useMemo(() => rows.filter(f => marks.has(f.path)), [rows, marks]);
  const sources = selected.length ? selected : current ? [current] : [];
  function go(path: string, nextRemote = place.remote) {
    const prefix = path ? `${path}/` : "";
    const parent = nextRemote === place.remote && place.path.startsWith(prefix) && place.path.length > prefix.length;
    point(parent ? prefix + place.path.slice(prefix.length).split("/")[0] : 0);
    scrollTop.current = 0;
    clear(); filterBy("");
    setPlace({ remote: nextRemote, path });
  }
  function toggle(file: Entry) {
    mark(old => old.includes(file.path) ? old.filter(p => p !== file.path) : [...old, file.path]);
  }
  return {
    ...folderSizes, place, files, rows, current, sources, selected, marks, toggle, mark, index, point, steps,
    // Scrolls to the cursor even if it was already on that row.
    moveTo: (row: number) => { point(row); step(n => n + 1); },
    filter, filterBy, sort, setSort, loading, error, list, search, go, snapshot, scrollTop, refresh,
    up: () => go(place.path.split("/").slice(0, -1).join("/")),
  };
}
export type PaneState = ReturnType<typeof usePane>;

const fileIcons: [RegExp, ReactNode][] = [
  [/^(zip|tar|gz|7z|rar|xz)$/, <FileArchive className="mint" />],
  [/^(jpg|png|webp|svg|jpeg|heic|gif)$/, <FileImage className="blue" />],
  [/^(mp3|flac|wav|ogg)$/, <FileMusic className="mint" />],
  [/^(mp4|avi|mov|mkv)$/, <Film className="blue" />],
  [/^(tsx?|jsx?|json|html|css|py|mjs|yaml)$/, <FileCode2 className="mint" />],
  [/^(txt|md|pdf|docx?)$/, <FileText />],
];

function FileIcon({ item }: { item: Entry }) {
  if (item.dir) return <Folder className="folder" fill="currentColor" />;
  const ext = item.name.split(".").pop()!.toLowerCase();
  return fileIcons.find(([pattern]) => pattern.test(ext))?.[1] ?? <File />;
}

interface PaneProps {
  children: ReactNode;
  saveScroll: () => void;
  pane: PaneState;
  label: string;
  active: boolean;
  activate: () => void;
  remotes: string[];
  mobile: boolean;
  open: (item: Entry) => void;
  drop: (dest: Place, move: boolean) => void;
  drag: (items: Source[]) => void;
  upload: (picked: Picked) => void;
}

const carries = (e: DragEvent) => ["application/x-rcommander", "Files"].some(type => e.dataTransfer.types.includes(type));

// One button for files, and one for a folder, which needs a picker of its own.
function UploadButtons({ upload }: Pick<PaneProps, "upload">) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  function chosen(input: HTMLInputElement, pick: (files: File[]) => Picked) {
    const list = Array.from(input.files ?? []);
    // Lets the same files be chosen again.
    input.value = "";
    if (list.length) upload(pick(list));
  }
  return <>
    <input type="file" multiple hidden ref={files} onChange={e => chosen(e.target, pickedFiles)} />
    <input type="file" hidden ref={folder} {...{ webkitdirectory: "" }} onChange={e => chosen(e.target, pickedFolder)} />
    <IconButton tip="Upload files" onClick={() => files.current!.click()}><Upload /></IconButton>
    <IconButton tip="Upload a folder" onClick={() => folder.current!.click()}><FolderUp /></IconButton>
  </>;
}

function PaneHeader({ pane: p, label, remotes, upload }: Pick<PaneProps, "pane" | "label" | "remotes" | "upload">) {
  return <header className="remote">
    <strong>{label}</strong>
    <EvaSelect label={`Remote ${label}`} value={p.place.remote} change={remote => p.go("", remote)}
      options={remotes.map(r => ({ value: r, label: `${r}:` }))} />
    <UploadButtons upload={upload} />
    <IconButton tip="Parent directory (Backspace)" disabled={!p.place.path} onClick={p.up}><ChevronsUp /></IconButton>
    <IconButton tip="Refresh (Ctrl+R)" onClick={p.refresh}><RefreshCw className={p.loading ? "spin" : ""} /></IconButton>
  </header>;
}

function PathBar({ pane: p, label, children }: { pane: PaneState; label: string; children: ReactNode }) {
  const crumbs = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth;
  }, [p.place]);
  const parts = p.place.path.split("/").filter(Boolean);
  return <div className="path">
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
  </div>;
}

function Columns({ pane: p }: { pane: PaneState }) {
  const all = p.rows.length > 0 && p.selected.length === p.rows.length;
  const selectAll = () => p.mark(all ? [] : p.rows.map(f => f.path));
  return <div className="columns grid">
    <IconButton tip="Select all" onClick={selectAll}><span className="box">{all && <Check />}</span></IconButton>
    {(["name", "size", "modified"] as const).map(column =>
      <button key={column} onClick={() => {
        p.setSort({ column, sign: column === p.sort.column && p.sort.sign === 1 ? -1 : 1 }); p.point(0);
      }}>{column}{p.sort.column === column && (p.sort.sign === 1 ? <ArrowUp /> : <ArrowDown />)}</button>)}
  </div>;
}

type ListingProps = Pick<PaneProps, "pane" | "mobile" | "open" | "drag">;

// A folder's size is only counted when asked for, as that can take a while.
function DirSize({ pane: p, item, index }: { pane: PaneState; item: Entry; index: number }) {
  const size = p.sizes.get(item.path);
  return <button className="dir-size" tabIndex={-1} aria-label={`Size of ${item.name}`}
    title={size?.detail ?? "Count the size (F3)"} onClick={() => { p.point(index); p.measure(item); }}>
    {size?.text ?? "<DIR>"}
  </button>;
}

function Row({ pane: p, item, index, mobile, open, drag, tooltip }: ListingProps & {
  item: Entry; index: number; tooltip: ReturnType<typeof useOverflowTooltip>["controller"];
}) {
  const marked = p.marks.has(item.path);
  const classes = ["grid file", index % 2 && "even", marked && "marked", p.index === index && "cursor"];
  function startDrag(e: DragEvent) {
    e.dataTransfer.setData("application/x-rcommander", address(item));
    e.dataTransfer.effectAllowed = "copyMove";
    drag(marked ? p.selected : [item]);
    p.point(index);
    if (!marked) p.mark([item.path]);
  }
  function click(e: MouseEvent) {
    if (e.shiftKey) p.mark(p.rows.slice(Math.min(index, p.index), Math.max(index, p.index) + 1).map(f => f.path));
    else if (e.ctrlKey || e.metaKey) p.toggle(item);
    else if (mobile) open(item);
    p.point(index);
  }
  return <div className={classes.filter(Boolean).join(" ")}
    draggable={!mobile} onDragStart={startDrag} onDragEnd={() => drag([])}>
    <button aria-label={`Mark ${item.name}`} aria-pressed={marked} tabIndex={-1}
      onClick={() => { p.point(index); p.toggle(item); }}>
      <span className="box">{marked && <Check />}</span>
    </button>
    <TooltipTrigger className="item" controller={tooltip} payload={item.name} tabIndex={-1}
      onClick={click} onDoubleClick={() => { if (!mobile) open(item); }}>
      <FileIcon item={item} /><span data-truncate>{item.name}</span>
      {mobile && item.dir && <ChevronRight />}
    </TooltipTrigger>
    {item.dir ? <DirSize pane={p} item={item} index={index} /> : <span>{bytes(item.size)}</span>}
    <time dateTime={item.modified}>{item.modified?.slice(0, 16).replace("T", " ")}</time>
  </div>;
}

// Explains why there are no rows, if so.
function ListingMessage({ pane: p }: { pane: PaneState }) {
  if (p.error) return <div className="message alarm">{p.error}<button className="eu-btn" onClick={p.refresh}>Retry</button></div>;
  if (p.rows.length) return null;
  return <div className="message">{p.loading ? "Reading remote…" : p.filter ? "No matches" : "Empty directory"}</div>;
}

// Restores the scroll position once, then follows the cursor.
function useCursorScroll(p: PaneState, view: ReturnType<typeof useVirtualRows>) {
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
}

function Listing({ pane: p, label, mobile, open, drag, saveScroll }: ListingProps & Pick<PaneProps, "label" | "saveScroll">) {
  const tooltip = useOverflowTooltip();
  const view = useVirtualRows(p.list, p.rows.length);
  useCursorScroll(p, view);
  function scroll(e: UIEvent) {
    view.update();
    if (p.error || (p.loading && !p.rows.length) || p.scrollTop.current === e.currentTarget.scrollTop) return;
    p.scrollTop.current = e.currentTarget.scrollTop;
    saveScroll();
  }
  return <>
    <div className="listing" ref={p.list} tabIndex={0} aria-label={`Files ${label}`} onScroll={scroll}>
      {p.place.path && <button className="parent" onClick={p.up}><ArrowUpLeft /> ..</button>}
      <ListingMessage pane={p} />
      <div className="rows" ref={view.body} style={view.style}>{p.rows.slice(view.first, view.last).map((item, offset) =>
        <Row key={item.path} pane={p} item={item} index={view.first + offset} mobile={mobile} open={open} drag={drag}
          tooltip={tooltip.controller} />)}</div>
    </div>
    {tooltip.content}
  </>;
}

function Summary({ pane: { rows, selected } }: { pane: PaneState }) {
  const folders = rows.filter(f => f.dir).length;
  const files = rows.length - folders;
  return <footer className="summary">
    <span>{folders} {folders === 1 ? "dir" : "dirs"} · {files} {files === 1 ? "file" : "files"}</span>
    <b>{!selected.length ? bytes(rows.reduce((n, f) => n + Math.max(0, f.size), 0)) : `${selected.length} marked`}</b>
  </footer>;
}

export function Pane({ pane, label, active, activate, remotes, mobile, open, drag, drop, upload, children, saveScroll }: PaneProps) {
  const [over, setOver] = useState(false);
  function allowDrop(e: DragEvent) {
    if (!carries(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = e.shiftKey ? "move" : "copy";
    setOver(true);
  }
  function release(e: DragEvent) {
    e.preventDefault();
    setOver(false);
    if (!e.dataTransfer.types.includes("Files")) return drop(pane.place, e.shiftKey);
    void dropped(e.dataTransfer).then(picked => {
      if (picked.files.length || picked.folders.length || picked.unreadable.length) upload(picked);
    });
  }
  return <section aria-label={`Pane ${label}`} className={`pane ${active ? "active" : ""} ${over ? "drop" : ""}`}
    onPointerDown={activate} onFocus={activate} onDragOver={allowDrop}
    onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); }}
    onDrop={release}>
    <PaneHeader pane={pane} label={label} remotes={remotes} upload={upload} />
    <PathBar pane={pane} label={label}>{children}</PathBar>
    <Columns pane={pane} />
    <Listing pane={pane} label={label} mobile={mobile} open={open} drag={drag} saveScroll={saveScroll} />
    <Summary pane={pane} />
  </section>;
}
