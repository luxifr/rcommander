import { useEffect, useRef, useState } from "react";
import { api, bytes } from "./client";
import type { Entry, FolderSize } from "./model";

export interface Measured { text: string; detail: string }

function describe({ count, bytes: total, sizeless }: FolderSize): Measured {
  const files = `${count} ${count === 1 ? "file" : "files"}`;
  return { text: bytes(total), detail: sizeless ? `${files}, ${sizeless} of unknown size and not counted` : files };
}

// The sizes asked for in one listing. A new listing forgets them.
export function useFolderSizes(listing: Entry[]) {
  const [sizes, set] = useState<ReadonlyMap<string, Measured>>(new Map());
  const request = useRef(new AbortController());
  useEffect(() => {
    const controller = request.current = new AbortController();
    set(new Map());
    return () => controller.abort();
  }, [listing]);

  function measure({ remote, path }: Entry) {
    if (sizes.get(path)?.text === "…") return;
    const { signal } = request.current;
    const put = (value: Measured) => { if (!signal.aborted) set(old => new Map(old).set(path, value)); };
    put({ text: "…", detail: "Counting" });
    api<FolderSize>("size", { remote, path }, "POST", signal).then(size => put(describe(size)),
      err => put({ text: "failed", detail: String(err) }));
  }
  return { sizes, measure };
}
