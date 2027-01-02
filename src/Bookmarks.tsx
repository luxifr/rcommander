import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { ArrowLeftRight, Bookmark as BookmarkIcon, Check, Pencil, Pin, Star, Trash2, X } from "lucide-react";
import { api } from "./client";
import { address, basename, type Bookmark, type BookmarkChange, type Place } from "./model";
import { playSfx } from "./components/evangelion/sfx";
import { IconButton } from "./Tip";
import { TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useOverflowTooltip } from "./OverflowTooltip";

export function useBookmarks() {
  const [items, setItems] = useState<Bookmark[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  async function update(change?: BookmarkChange) {
    setBusy(true);
    try {
      setItems(await api<Bookmark[]>("bookmarks", change));
      setError("");
      if (change) playSfx("confirm");
      return true;
    } catch (err) {
      setError(String(err));
      playSfx("alert");
      return false;
    } finally { setBusy(false); }
  }
  useEffect(() => { void update(); }, []);
  return { items, error, busy, update };
}

type Store = ReturnType<typeof useBookmarks>;

interface Props {
  store: Store;
  place: Place;
  active: boolean;
  mobile: boolean;
  remotes: string[];
  jump: (item: Place, opposite: boolean) => void;
  focusList: () => void;
}

function search(items: Bookmark[], query: string) {
  const wanted = query.trim().toLowerCase();
  return items.filter(b => `${b.name} ${address(b)}`.toLowerCase().includes(wanted))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name));
}

function useOutside(root: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (e.target instanceof Node && !root.current?.contains(e.target)) close();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  });
}

function useBookmarkKey(active: boolean, toggle: () => void) {
  useEffect(() => {
    if (!active) return;
    function shortcut(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "\\" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        toggle();
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
}

function RenameForm({ item, busy, edit, save, cancel }: {
  item: Bookmark; busy: boolean; edit: (item: Bookmark) => void; save: () => void; cancel: () => void;
}) {
  return <form onSubmit={e => { e.preventDefault(); save(); }}>
    <input autoFocus aria-label="Bookmark name" value={item.name}
      onChange={e => edit({ ...item, name: e.target.value })} />
    <IconButton type="submit" tip="Save name" disabled={busy || !item.name.trim()}><Check /></IconButton>
    <IconButton type="button" tip="Cancel rename" onClick={cancel}><X /></IconButton>
  </form>;
}

function BookmarkRow({ item, missing, busy, mobile, tooltip, visit, change, edit }: {
  item: Bookmark; missing: boolean; busy: boolean; mobile: boolean;
  tooltip: ReturnType<typeof useOverflowTooltip>["controller"];
  visit: (item: Bookmark, opposite: boolean) => void;
  change: (action: BookmarkChange["action"], item: Bookmark) => void;
  edit: (item: Bookmark) => void;
}) {
  const path = address(item);
  return <>
    <TooltipTrigger className="jump" controller={tooltip} payload={`${item.name}\n${path}`}
      disabled={missing} onClick={e => visit(item, e.shiftKey)}>
      <span data-truncate>{item.name}</span>
      <small data-truncate>{missing && "Unavailable · "}{path}</small>
    </TooltipTrigger>
    {!mobile && <IconButton tip="Open in opposite pane (Shift+Enter)" disabled={missing}
      onClick={() => visit(item, true)}><ArrowLeftRight /></IconButton>}
    <IconButton tip={item.pinned ? "Unpin" : "Pin"} disabled={busy || missing}
      onClick={() => change("save", { ...item, pinned: !item.pinned })}>
      <Pin fill={item.pinned ? "currentColor" : "none"} />
    </IconButton>
    <IconButton tip="Rename bookmark" disabled={busy || missing} onClick={() => edit(item)}><Pencil /></IconButton>
    <IconButton tip="Remove from bookmarks" disabled={busy} onClick={() => change("remove", item)}><Trash2 /></IconButton>
  </>;
}

// The open list. Its search starts afresh every time it opens.
function Hotlist({ store, mobile, remotes, input, editing, edit, stopEditing, change, close, visit }: Pick<Props, "store" | "mobile" | "remotes"> & {
  input: RefObject<HTMLInputElement | null>;
  editing?: Bookmark;
  edit: (item?: Bookmark) => void;
  stopEditing: () => void;
  change: (action: BookmarkChange["action"], item: Bookmark) => void;
  close: () => void;
  visit: (item: Bookmark, opposite: boolean) => void;
}) {
  const { items, busy, error, update } = store;
  const tooltip = useOverflowTooltip();
  const list = useRef<HTMLDivElement>(null);
  const [query, filter] = useState("");
  const [cursor, point] = useState(0);
  const matches = search(items, query);
  const index = Math.min(cursor, matches.length - 1);

  function navigate(e: ReactKeyboardEvent) {
    if (!matches.length) return;
    if (e.key === "Enter") visit(matches[index], e.shiftKey);
    else if (e.key === "ArrowDown") point((index + 1) % matches.length);
    else if (e.key === "ArrowUp") point((index + matches.length - 1) % matches.length);
    else return;
    e.preventDefault();
  }
  useEffect(() => {
    list.current?.querySelector(".highlight")?.scrollIntoView({ block: "nearest" });
  }, [index]);

  return <div className="hotlist" role="region" aria-label="Bookmarks" ref={list} onKeyDown={e => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    if (editing) stopEditing();
    else close();
  }}>
    <div className="find">
      <input ref={input} autoFocus={!mobile} aria-label="Find bookmark" placeholder="Find bookmark or path"
        value={query} onChange={e => { filter(e.target.value); point(0); edit(undefined); }} onKeyDown={navigate} />
      <IconButton tip="Close bookmarks" onClick={close}><X /></IconButton>
    </div>
    {error && <div className="problem" role="alert">{error} <button disabled={busy} onClick={() => void update()}>Reload</button></div>}
    <div className="favorites">
      {!matches.length && <p>{query ? "No matching bookmarks" : busy ? "Loading…" : "Use the star beside the path to save a folder."}</p>}
      {matches.map((item, i) => <div key={address(item)} className={i === index ? "highlight" : ""}>
        {editing && address(editing) === address(item)
          ? <RenameForm item={editing} busy={busy} edit={edit} save={() => change("save", editing)} cancel={stopEditing} />
          : <BookmarkRow item={item} missing={!remotes.includes(item.remote)} busy={busy} mobile={mobile}
            tooltip={tooltip.controller} visit={visit} change={change} edit={edit} />}
      </div>)}
    </div>
    {tooltip.content}
    {!mobile && <footer>Enter · here / Shift+Enter · opposite</footer>}
  </div>;
}

function StarButton({ store: { items, busy, error }, place, change }: {
  store: Store; place: Place; change: (action: BookmarkChange["action"], item: Bookmark) => void;
}) {
  const saved = items.find(b => address(b) === address(place));
  return <IconButton tip={saved ? "Remove bookmark" : "Bookmark current folder"} aria-pressed={!!saved}
    disabled={busy || !!error} onClick={() => saved ? change("remove", saved) :
      change("save", { ...place, name: basename(place).trim() || place.remote, pinned: false })}>
    <Star fill={saved ? "currentColor" : "none"} />
  </IconButton>;
}

export function Bookmarks({ store, place, active, mobile, remotes, jump, focusList }: Props) {
  const { items, error } = store;
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, edit] = useState<Bookmark>();

  function toggle(next: boolean) {
    setOpen(next); edit(undefined);
  }
  function close() {
    toggle(false);
    focusList();
  }
  function stopEditing() {
    edit(undefined);
    input.current?.focus();
  }
  async function change(action: BookmarkChange["action"], item: Bookmark) {
    if (await store.update({ action, item })) stopEditing();
    // The list shows the error.
    else setOpen(true);
  }
  const startChange = (action: BookmarkChange["action"], item: Bookmark) => void change(action, item);
  function visit(item: Bookmark, opposite: boolean) {
    if (!remotes.includes(item.remote)) return;
    close();
    jump(item, opposite && !mobile);
  }
  useEffect(() => {
    if (!active) toggle(false);
  }, [active]);
  useOutside(root, open, () => toggle(false));
  useBookmarkKey(active, () => {
    if (open) close();
    else toggle(true);
  });

  return <div className="bookmarks" ref={root}>
    <StarButton store={store} place={place} change={startChange} />
    <IconButton tip="Bookmarks (Ctrl+\)" aria-label={`Bookmarks (${items.length})`} aria-expanded={open}
      onKeyDown={e => { if (open && e.key === "Escape") { e.stopPropagation(); close(); } }}
      onClick={() => toggle(!open)}>
      <BookmarkIcon />{error ? "!" : items.length}
    </IconButton>
    {open && <Hotlist store={store} mobile={mobile} remotes={remotes} input={input}
      editing={editing} edit={edit} stopEditing={stopEditing} change={startChange} close={close} visit={visit} />}
  </div>;
}
