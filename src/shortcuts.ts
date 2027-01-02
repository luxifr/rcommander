import { useEffect } from "react";
import { keys, type Action } from "./modal";
import type { Entry } from "./model";
import type { PaneState } from "./Pane";

interface Commands {
  current: PaneState;
  invoke: (action: Action) => void;
  open: (item: Entry) => void;
  switchPane: () => void;
  swapPanes: () => void;
  compare: () => void;
}
// Keys without a handler are left to the browser.
type Handlers = Record<string, (() => void) | undefined>;

// An open select uses the keys for its list, a closed one those that open it.
function belongsToSelect({ key }: KeyboardEvent, target: Element) {
  return !!target.closest(".eu-select-content") ||
    !!target.closest(".eu-select-trigger") && ["ArrowUp", "ArrowDown", "Enter", " "].includes(key);
}

function handledElsewhere(e: KeyboardEvent) {
  if (e.defaultPrevented || e.altKey || e.metaKey) return true;
  if (!(e.target instanceof Element)) return false;
  return e.target instanceof HTMLInputElement || !!e.target.closest(".hotlist") || belongsToSelect(e, e.target);
}

const withCtrl = ({ current, swapPanes }: Commands): Handlers => ({
  r: current.refresh,
  a: () => current.mark(current.rows.map(f => f.path)),
  u: swapPanes,
});

const inPane = ({ current, invoke, switchPane }: Commands): Handlers => ({
  Tab: switchPane,
  "/": () => current.search.current?.focus(),
  Escape: () => { current.mark([]); current.filterBy(""); },
  Backspace: current.place.path ? current.up : undefined,
  Delete: () => invoke("Delete"),
});

function onRow({ current, open }: Commands, item: Entry, target: EventTarget | null): Handlers {
  const { index, rows } = current;
  const last = rows.length - 1;
  const moveTo = (row: number) => () => {
    current.moveTo(Math.max(0, Math.min(last, row)));
    current.list.current?.focus();
  };
  const onButton = target instanceof HTMLButtonElement && !target.closest(".listing");
  return {
    ArrowDown: moveTo(index + 1), ArrowUp: moveTo(index - 1),
    PageDown: moveTo(index + 10), PageUp: moveTo(index - 10),
    Home: moveTo(0), End: moveTo(last),
    Enter: onButton ? undefined : () => open(item),
    " ": () => current.toggle(item),
    Insert: () => { current.toggle(item); current.point(Math.min(index + 1, last)); },
  };
}

function findHandler(e: KeyboardEvent, commands: Commands) {
  const { current, invoke } = commands;
  const pick = (handlers: Handlers) => Object.hasOwn(handlers, e.key) ? handlers[e.key] : undefined;
  if (e.ctrlKey) return pick(withCtrl(commands));
  if (e.shiftKey && e.key === "F2") return commands.compare;
  if (e.shiftKey && e.key === "F6") return () => invoke("Rename");
  if (Object.hasOwn(keys, e.key)) return () => invoke(keys[e.key as keyof typeof keys]);
  return pick(inPane(commands)) ?? (current.current && pick(onRow(commands, current.current, e.target)));
}

export function useShortcuts(enabled: boolean, commands: Commands) {
  useEffect(() => {
    if (!enabled) return;
    function key(e: KeyboardEvent) {
      const handler = handledElsewhere(e) ? undefined : findHandler(e, commands);
      if (!handler) return;
      handler();
      e.preventDefault();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
}
