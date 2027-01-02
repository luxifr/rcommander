import { ExternalLink } from "lucide-react";

const shortcuts = [
  ["Tab", "Switch pane"], ["↑ ↓ / PgUp PgDn", "Move cursor"], ["Enter / Backspace", "Open / parent"],
  ["Space / Insert", "Mark / mark and advance"], ["Ctrl+A / Esc", "Mark all / clear"], ["/", "Filter"],
  ["Ctrl+R / Ctrl+U", "Refresh / swap panes"], ["Ctrl+\\", "Bookmarks"], ["Shift+F2", "Compare panes"], ["Shift+F6", "Rename"],
];

function Desktop() {
  return <>
    <h3>Browse and select</h3>
    <p>Double-click to open. Mark files with the boxes or Ctrl-click, and Shift-click to select a range. Click a column heading to sort.</p>
    <h3>Copy and move</h3>
    <p>Copy and Move send the marked files to the folder in the opposite pane. You can also drag them across to copy, or hold Shift to move.</p>
    <h3>Compare panes</h3>
    <p>The compare button at the top, or Shift+F2, marks in each pane what the other one lacks. Of two files that differ, the newer one is marked.</p>
    <h3>Preview</h3>
    <p>Press F3 to preview a file. Images, video, audio and PDF files are shown if your browser supports them.</p>
    <h3>Folder sizes</h3>
    <p>Click a folder's &lt;DIR&gt; or press F3 on it to count what it holds.</p>
    <h3>Upload</h3>
    <p>Use the upload buttons above a pane, one for files and one for a folder, or drop either from your computer onto it. Keep the tab open until it finishes.</p>
    <h3>Download</h3>
    <p>Download saves the selected file to this device. Folders cannot be downloaded.</p>
    <h3>Bookmarks</h3>
    <p>Star a folder to bookmark it for everyone using this server. In the bookmark list, type to search, use ↑ ↓ and Enter to open, or Shift+Enter to open in the opposite pane.</p>
  </>;
}

function Mobile() {
  return <>
    <h3>Browse</h3>
    <p>Tap a folder to open it or a file to preview it. Tap a folder's &lt;DIR&gt; to count its size. Switch between the two locations with the A and B tabs.</p>
    <h3>Copy and move</h3>
    <p>Open the destination folder in one tab and the files in the other. Tick the files and folders, then tap Copy or Move to send them to the folder in the other tab.</p>
    <h3>Compare</h3>
    <p>The compare button at the top ticks in each tab what the other one lacks. Of two files that differ, the newer one is ticked.</p>
    <h3>Upload</h3>
    <p>Tap an upload button above the files, for files or for a folder. Keep the tab open until it finishes.</p>
    <h3>Download</h3>
    <p>Tick a single file and tap Download to save it to this device.</p>
    <h3>Delete and rename</h3>
    <p>Delete permanently deletes the ticked files and folders. To rename, tick a single item and tap Rename.</p>
    <h3>Bookmarks and history</h3>
    <p>Tap the star to bookmark the current folder for everyone using this server. Tap the transfers bar to see the history, and to stop or retry transfers.</p>
  </>;
}

export function Help({ mobile, actions }: { mobile: boolean; actions: [string, string][] }) {
  return <>
    {mobile ? <Mobile /> : <Desktop />}
    <p><a href="https://github.com/luxifr/rcommander" target="_blank" rel="noreferrer">RCommander on GitHub <ExternalLink /></a></p>
    {!mobile && <>
      <h3>Keyboard</h3>
      <dl>{[...shortcuts, ...actions].map(([key, what]) =>
        <div key={key}><dt>{key}</dt><dd>{what}</dd></div>)}</dl>
    </>}
  </>;
}
