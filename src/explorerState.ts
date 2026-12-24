import { useCallback, useLayoutEffect, useRef } from "react";
import { z } from "zod";
import { location, source, type Settings, type Source } from "./model";

const key = "rcommander.explorer.v1";
const pane = z.object({
  startup: z.string(),
  place: location,
  filter: z.string(),
  sort: z.object({ column: z.enum(["name", "size", "modified"]), sign: z.literal([1, -1]) }),
  marked: z.array(z.string()),
  cursor: z.string(),
  scrollTop: z.number().nonnegative(),
});
export type PaneView = z.infer<typeof pane>;
const explorer = z.object({
  left: pane, right: pane, side: z.literal([0, 1]), basket: z.array(source),
});

export function readExplorer(remotes: string[], settings: Settings) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const { left, right, side, basket } = explorer.parse(JSON.parse(raw));
    return {
      left: left.startup === settings.leftRemote && remotes.includes(left.place.remote) ? left : undefined,
      right: right.startup === settings.rightRemote && remotes.includes(right.place.remote) ? right : undefined,
      side, basket: basket.filter(item => remotes.includes(item.remote)),
    };
  } catch (error) {
    console.warn("Could not restore explorer state", error);
  }
}

export function useSaveExplorer(left: () => PaneView, right: () => PaneView, side: number, basket: Source[]) {
  const timer = useRef<number | undefined>(undefined);
  const save = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    const a = left(), b = right();
    if (!a.place.remote || !b.place.remote) return;
    try {
      localStorage.setItem(key, JSON.stringify({
        left: a, right: b, side, basket: basket.map(({ remote, path, dir }) => ({ remote, path, dir })),
      }));
    } catch (error) {
      console.warn("Could not save explorer state", error);
    }
  }, [left, right, side, basket]);

  const schedule = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(save, 150);
  }, [save]);

  useLayoutEffect(() => {
    schedule();
    function flush() {
      if (timer.current !== undefined) save();
    }
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", flush);
      clearTimeout(timer.current);
    };
  }, [save, schedule]);

  return schedule;
}
