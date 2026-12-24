import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";

const step = 10;
const overscan = 20;

// Renders only the rows near the viewport. CSS sizes the full-height body from
// the row height, so scrolling and density changes need no separate constant.
export function useVirtualRows(list: RefObject<HTMLDivElement | null>, count: number) {
  const body = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ first: 0, last: 60 });
  const layout = useCallback(() => {
    if (!list.current || !body.current || !count) return;
    const { top, height } = body.current.getBoundingClientRect();
    return {
      row: height / count,
      scrolled: list.current.getBoundingClientRect().top - top,
      visible: list.current.clientHeight,
    };
  }, [list, count]);
  const update = useCallback(() => {
    const now = layout();
    if (!now?.row) return;
    const first = Math.max(0, Math.floor(now.scrolled / now.row / step) * step - overscan);
    const last = Math.ceil((now.scrolled + now.visible) / now.row / step) * step + overscan;
    setRange(old => old.first === first && old.last === last ? old : { first, last });
  }, [layout]);
  useLayoutEffect(() => {
    update();
    const observer = new ResizeObserver(update);
    observer.observe(list.current!);
    observer.observe(body.current!);
    return () => observer.disconnect();
  }, [list, update]);

  // The row may not be in the DOM yet, so scrollIntoView can't be used.
  function reveal(index: number) {
    const now = layout();
    if (!now) return;
    const above = index * now.row - now.scrolled;
    const below = above + now.row - now.visible;
    // Going to the first row also brings back the parent entry above it.
    if (index === 0) list.current!.scrollTop = 0;
    else if (above < 0) list.current!.scrollTop += above;
    else if (below > 0) list.current!.scrollTop += below;
    update();
  }
  const first = Math.min(range.first, Math.max(0, count - 1));
  const style = { "--count": count, "--first": first } as CSSProperties;
  return { body, style, first, last: range.last, update, reveal };
}
