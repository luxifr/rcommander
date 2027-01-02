// What the user chose to upload, by button or by dropping it on a pane.
export interface PickedFolder {
  name: string;
  // Paths start with the folder's own name.
  files: { path: string; file: File }[];
  // Folders in it that hold nothing. The file picker does not report these.
  empty: string[];
}
export interface Picked {
  files: File[];
  folders: PickedFolder[];
  unreadable: string[];
}

export const pickedFiles = (files: File[]): Picked => ({ files, folders: [], unreadable: [] });

// The folder picker only reports files, each with its path.
export function pickedFolder(files: File[]): Picked {
  const folders = new Map<string, PickedFolder>();
  for (const file of files) {
    const path = file.webkitRelativePath;
    const name = path.slice(0, path.indexOf("/"));
    const folder = folders.get(name) ?? { name, files: [], empty: [] };
    folder.files.push({ path, file });
    folders.set(name, folder);
  }
  return { files: [], folders: [...folders.values()], unreadable: [] };
}

// A folder is listed in batches, ending with an empty one.
async function children(directory: FileSystemDirectoryEntry) {
  const reader = directory.createReader();
  const found: FileSystemEntry[] = [];
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return found;
    found.push(...batch);
  }
}

async function walk(entry: FileSystemEntry, path: string, folder: PickedFolder) {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    folder.files.push({ path, file });
    return;
  }
  const inside = await children(entry as FileSystemDirectoryEntry);
  if (!inside.length) folder.empty.push(path);
  for (const child of inside) await walk(child, `${path}/${child.name}`, folder);
}

// A drop can only be taken apart while it is being handled, so this collects
// what it holds right away and reads folders afterwards.
export function dropped({ items }: DataTransfer): Promise<Picked> {
  const picked = pickedFiles([]);
  const directories: FileSystemEntry[] = [];
  for (const item of Array.from(items)) {
    const entry = item.webkitGetAsEntry();
    if (entry?.isDirectory) directories.push(entry);
    else {
      const file = item.getAsFile();
      if (file) picked.files.push(file);
    }
  }
  return (async () => {
    for (const entry of directories) {
      const folder: PickedFolder = { name: entry.name, files: [], empty: [] };
      try {
        await walk(entry, entry.name, folder);
        picked.folders.push(folder);
      } catch {
        picked.unreadable.push(entry.name);
      }
    }
    return picked;
  })();
}
