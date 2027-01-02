import { useEffect, useState } from "react";
import { differences } from "./compare";
import { address } from "./model";
import type { PaneState } from "./Pane";

// Marks in both panes what the other one lacks, and says what came of it.
export function useCompare([a, b]: PaneState[]) {
  const [result, set] = useState("");
  // It no longer applies once either pane shows another folder.
  useEffect(() => set(""), [a.place, b.place]);

  function compare() {
    if ([a, b].some(pane => pane.loading || pane.error)) return set("Both panes need to be listed before comparing.");
    if (address(a.place) === address(b.place)) return set("Both panes show the same folder.");
    const [inA, inB] = [differences(a.rows, b.files), differences(b.rows, a.files)];
    a.mark(inA);
    b.mark(inB);
    set(inA.length || inB.length ? `Compared: marked ${inA.length} in A and ${inB.length} in B.` : "Compared: no differences.");
  }
  return { result, compare, dismiss: () => set("") };
}
