import type { Entry } from "./model";

// Some remotes only keep times to the second or two.
const tolerance = 2000;

// Whether this file should be marked, given its namesake in the other folder.
// Of two files that differ, the newer one is marked, or both if neither is.
function stands(mine: Entry, theirs: Entry) {
  if (mine.dir !== theirs.dir) return true;
  // Folders in both are not looked into.
  if (mine.dir) return false;
  const newer = Date.parse(mine.modified) - Date.parse(theirs.modified);
  if (Math.abs(newer) > tolerance) return newer > 0;
  // Some files, such as online documents, have no known size.
  return mine.size !== theirs.size && mine.size >= 0 && theirs.size >= 0;
}

// The paths to mark among rows: everything missing or different in other.
export function differences(rows: Entry[], other: Entry[]) {
  const there = new Map(other.map(entry => [entry.name, entry]));
  return rows.filter(row => {
    const namesake = there.get(row.name);
    return !namesake || stands(row, namesake);
  }).map(row => row.path);
}
