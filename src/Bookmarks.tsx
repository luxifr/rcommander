import { useEffect, useRef, useState } from "react";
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

interface Props {
  store: ReturnType<typeof useBookmarks>;
  place: Place;
  active: boolean;
  mobile: boolean;
  remotes: string[];
  jump: (item: Place, opposite: boolean) => void;
  focusList: () => void;
}

export function Bookmarks({ store, place, active, mobile, remotes, jump, focusList }: Props) {
  const { items, busy, error, update } = store;
  const tooltip = useOverflowTooltip();
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, filter] = useState("");
  const [cursor, point] = useState(0);
  const [editing, edit] = useState<Bookmark>();
  const saved = items.find(b => address(b) === address(place));
  const matches = items.filter(b => `${b.name} ${address(b)}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.name.localeCompare(b.name));
  const index = Math.min(cursor, matches.length - 1);

  function toggle(next: boolean) {
    setOpen(next); edit(undefined); filter(""); point(0);
  }
  function close() {
    toggle(false);
    focusList();
  }
  function visit(item: Bookmark, opposite: boolean) {
    if (!remotes.includes(item.remote)) return;
    close();
    jump(item, opposite && !mobile);
  }
  async function change(action: BookmarkChange["action"], item: Bookmark) {
    if (!await update({ action, item })) {
      setOpen(true);
      return;
    }
    edit(undefined);
    search.current?.focus();
  }
  useEffect(() => {
    if (!active) toggle(false);
  }, [active]);
  useEffect(() => {
    if (!open) return;
    function outside(e: Event) {
      if (e.target instanceof Node && !root.current?.contains(e.target)) toggle(false);
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);
  useEffect(() => {
    if (!active) return;
    function shortcut(e: KeyboardEvent) {
      if (e.ctrlKey && e.key === "\\" && !document.querySelector("dialog[open]")) {
        e.preventDefault();
        if (open) close();
        else toggle(true);
      }
    }
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  });
  useEffect(() => {
    root.current?.querySelector(".hotlist .highlight")?.scrollIntoView({ block: "nearest" });
  }, [index, open]);

  return <div className="bookmarks" ref={root}>
    <IconButton tip={saved ? "Remove bookmark" : "Bookmark current folder"} aria-pressed={!!saved}
      disabled={busy || !!error} onClick={() => saved ? change("remove", saved) :
        change("save", { ...place, name: basename(place).trim() || place.remote, pinned: false })}>
      <Star fill={saved ? "currentColor" : "none"} />
    </IconButton>
    <IconButton tip="Bookmarks (Ctrl+\)" aria-label={`Bookmarks (${items.length})`} aria-expanded={open}
      onKeyDown={e => { if (open && e.key === "Escape") { e.stopPropagation(); close(); } }}
      onClick={() => toggle(!open)}>
      <BookmarkIcon />{error ? "!" : items.length}
    </IconButton>
    {open && <div className="hotlist" role="region" aria-label="Bookmarks" onKeyDown={e => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (editing) { edit(undefined); search.current?.focus(); }
        else close();
      }
    }}>
      <div className="find">
        <input ref={search} autoFocus={!mobile} aria-label="Find bookmark" placeholder="Find bookmark or path"
          value={query} onChange={e => { filter(e.target.value); point(0); edit(undefined); }}
          onKeyDown={e => {
            if (!matches.length) return;
            if (e.key === "Enter") visit(matches[index], e.shiftKey);
            else if (e.key === "ArrowDown") point((index + 1) % matches.length);
            else if (e.key === "ArrowUp") point((index + matches.length - 1) % matches.length);
            else return;
            e.preventDefault();
          }} />
        <IconButton tip="Close bookmarks" onClick={close}><X /></IconButton>
      </div>
      {error && <div className="problem" role="alert">{error} <button disabled={busy} onClick={() => update()}>Reload</button></div>}
      <div className="favorites">
        {!matches.length && <p>{query ? "No matching bookmarks" : busy ? "Loading…" : "Use the star beside the path to save a folder."}</p>}
        {matches.map((item, i) => {
          const path = address(item);
          const missing = !remotes.includes(item.remote);
          return <div key={path} className={i === index ? "highlight" : ""}>
            {editing && address(editing) === path ? <form onSubmit={e => {
              e.preventDefault();
              void change("save", editing);
            }}>
              <input autoFocus aria-label="Bookmark name" value={editing.name}
                onChange={e => edit({ ...editing, name: e.target.value })} />
              <IconButton type="submit" tip="Save name" disabled={busy || !editing.name.trim()}><Check /></IconButton>
              <IconButton type="button" tip="Cancel rename" onClick={() => { edit(undefined); search.current?.focus(); }}><X /></IconButton>
            </form> : <>
              <TooltipTrigger className="jump" controller={tooltip.controller} payload={`${item.name}\n${path}`}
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
            </>}
          </div>;
        })}
      </div>
      {tooltip.content}
      {!mobile && <footer>Enter · here / Shift+Enter · opposite</footer>}
    </div>}
  </div>;
}
