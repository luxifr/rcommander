import { config } from "./config.ts";
import { address, basename, join, type Place, type Preflight, type Transfer } from "./model.ts";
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
      folders.push({ from: source, to: { ...destination, path: join(destination.path, name) }, prefix: `${name}/` });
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

async function compare(unit: Unit, overwrite: boolean, signal: AbortSignal) {
  const { match, differ, error } = await rc<{ match: string[]; differ?: string[]; error: string[] }>("sync/copy", {
    srcFs: address(unit.from), dstFs: address(unit.to), match: true, differ: overwrite, error: true,
    _config: { DryRun: true, Immutable: false, ...(unit.names && { MaxDepth: 1 }) },
    ...(unit.names && { _filter: { IncludeRule: unit.names.map(name => `/${name.replace(/[\\*?[\]{}]/g, "\\$&")}`) } }),
  }, signal);
  if (error.length) throw new Error(`Could not compare: ${address(unit.from)} (${error[0]})`);
  const names = overwrite || !match.length ? match : await sameTimes(unit, match, signal);
  return { same: new Set(names), differing: new Set(differ) };
}

type Comparison = Awaited<ReturnType<typeof compare>>;

// What the transfer finds in the place of a file.
function classify(unit: Unit, name: string, target: Item | undefined, overwrite: boolean, comparison?: Comparison) {
  if (!target) return "new";
  if (target.IsDir) throw new Error(`A destination folder already exists at ${address(unit.to)}/${name}`);
  if (comparison?.same.has(name)) return "same";
  if (overwrite && !comparison?.differing.has(name)) {
    throw new Error(`Could not compare: ${address(unit.from)}/${name}`);
  }
  return "conflict";
}

function countFile(result: Preflight, size: number) {
  result.files++;
  if (size < 0) result.unknownSizes++;
  else result.bytes += size;
}

async function checkUnit(unit: Unit, result: Preflight, signal: AbortSignal) {
  const { overwrite } = result;
  const [files, there] = await Promise.all([contents(unit.from, unit, false, signal), existing(unit, signal)]);
  const missing = (unit.names ?? []).filter(name => !files.has(name));
  for (const name of missing) result.missing.push(address({ ...unit.from, path: join(unit.from.path, name) }));
  const collides = [...files.keys()].some(name => there.has(name));
  const comparison = collides ? await compare(unit, overwrite, signal) : undefined;
  for (const [name, { Size: size }] of files) {
    const found = classify(unit, name, there.get(name), overwrite, comparison);
    if (found === "same") result.same++;
    if (found === "conflict") result.conflictPaths.push(unit.prefix + name);
    if (found === "new" || found === "conflict" && overwrite) countFile(result, size);
  }
}

export async function preflight(request: Transfer, signal: AbortSignal): Promise<Preflight> {
  const overwrite = request.overwrite ?? config.values.overwrite;
  const result: Preflight = {
    files: 0, bytes: 0, unknownSizes: 0, same: 0, conflicts: 0, examples: [], conflictPaths: [], missing: [], overwrite,
  };
  for (const unit of units(request)) await checkUnit(unit, result, signal);
  result.conflicts = result.conflictPaths.length;
  result.examples = result.conflictPaths.slice(0, 20);
  return result;
}
