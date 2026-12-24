import { config } from "./config.ts";
import { address, basename, type Place, type Preflight, type Transfer } from "./model.ts";
import { rc, RcError } from "./rclone.ts";

// One folder to compare, or some files directly inside one.
interface Unit { from: Place; to: Place; names?: string[]; prefix: string }
interface Item { Path: string; Size: number; IsDir: boolean; ModTime: string }

const parent = (place: Place) => ({ remote: place.remote, path: place.path.split("/").slice(0, -1).join("/") });

function units({ sources, destination }: Transfer): Unit[] {
  const loose = new Map<string, Unit>();
  const folders: Unit[] = [];
  for (const source of sources) {
    const name = basename(source);
    if (source.dir) {
      const path = destination.path ? `${destination.path}/${name}` : name;
      folders.push({ from: source, to: { ...destination, path }, prefix: `${name}/` });
      continue;
    }
    const from = parent(source);
    const unit = loose.get(address(from)) ?? { from, to: destination, names: [], prefix: "" };
    unit.names!.push(name);
    loose.set(address(from), unit);
  }
  return [...folders, ...loose.values()];
}

async function contents(place: Place, unit: Unit, times: boolean, signal: AbortSignal) {
  const { list } = await rc<{ list: Item[] | null }>("operations/list", {
    fs: address(place), remote: "",
    opt: { recurse: !unit.names, filesOnly: !unit.names, noMimeType: true, noModTime: !times },
  }, signal);
  const wanted = unit.names && new Set(unit.names);
  return new Map((list ?? []).filter(item => !wanted || wanted.has(item.Path)).map(item => [item.Path, item]));
}

async function existing(unit: Unit, signal: AbortSignal) {
  try {
    return await contents(unit.to, unit, false, signal);
  } catch (err) {
    if (err instanceof RcError && err.status === 404) return new Map<string, Item>();
    throw err;
  }
}

function nanoseconds(a: string, b: string) {
  const fraction = (time: string) => Number((/\.(\d+)/.exec(time)?.[1] ?? "").padEnd(9, "0"));
  const seconds = (time: string) => Date.parse(time.replace(/\.\d+/, "")) / 1000;
  return Math.abs((seconds(a) - seconds(b)) * 1e9 + fraction(a) - fraction(b));
}

// Immutable mode also rejects equal content with another timestamp, but
// rclone's dry run reports those as matches. Apply its time comparison here.
async function sameTimes(unit: Unit, names: string[], signal: AbortSignal) {
  const precisions = await Promise.all([unit.from, unit.to].map(async place =>
    (await rc<{ Precision: number }>("operations/fsinfo", { fs: address(place) }, signal)).Precision));
  const tolerance = Math.max(1, ...precisions);
  const year = 365 * 24 * 3600 * 1e9;
  // rclone reports a precision of 100 years when a remote has no timestamps.
  if (tolerance > year) return names;
  const [before, after] = await Promise.all([unit.from, unit.to].map(place => contents(place, unit, true, signal)));
  return names.filter(name => {
    const a = before.get(name), b = after.get(name);
    return a && b && nanoseconds(a.ModTime, b.ModTime) < tolerance;
  });
}

async function identical(unit: Unit, overwrite: boolean, signal: AbortSignal) {
  const { match } = await rc<{ match: string[] | null }>("sync/copy", {
    srcFs: address(unit.from), dstFs: address(unit.to), match: true,
    _config: { DryRun: true, Immutable: false, ...(unit.names && { MaxDepth: 1 }) },
    ...(unit.names && { _filter: { IncludeRule: unit.names.map(name => `/${name.replace(/[\\*?[\]{}]/g, "\\$&")}`) } }),
  }, signal);
  const names = match ?? [];
  return new Set(overwrite || !names.length ? names : await sameTimes(unit, names, signal));
}

export async function preflight(request: Transfer, signal: AbortSignal): Promise<Preflight> {
  const { overwrite } = config.values;
  const result: Preflight = {
    files: 0, bytes: 0, unknownSizes: 0, same: 0, conflicts: 0, examples: [], missing: [], overwrite,
  };
  for (const unit of units(request)) {
    const [files, there] = await Promise.all([contents(unit.from, unit, false, signal), existing(unit, signal)]);
    for (const name of unit.names ?? []) {
      if (!files.has(name)) result.missing.push(address({ ...unit.from, path: unit.from.path ? `${unit.from.path}/${name}` : name }));
    }
    const collides = [...files.keys()].some(name => there.has(name));
    const same = collides ? await identical(unit, overwrite, signal) : new Set<string>();
    for (const [name, { Size: size }] of files) {
      if (there.has(name)) {
        if (same.has(name)) { result.same++; continue; }
        result.conflicts++;
        if (result.examples.length < 20) result.examples.push(unit.prefix + name);
        if (!overwrite) continue;
      }
      result.files++;
      if (size < 0) result.unknownSizes++;
      else result.bytes += size;
    }
  }
  return result;
}
