import { ExternalLink } from "lucide-react";

const shortcuts = [
  ["Tab", "Switch pane"], ["↑ ↓ / PgUp PgDn", "Move cursor"], ["Enter / Backspace", "Open / parent"],
  ["Space / Insert", "Mark / mark and advance"], ["Ctrl+A / Esc", "Mark all / clear"], ["/", "Filter"],
  ["Ctrl+R / Ctrl+U", "Refresh / swap panes"], ["Ctrl+\\", "Bookmarks"], ["Shift+F6", "Rename"],
];

function Desktop() {
  return <>
    <h3>Browse and select</h3>
    <p>Double-click to open. Mark files with the boxes or Ctrl-click, and Shift-click to select a range. Click a column heading to sort.</p>
    <h3>Copy and move</h3>
    <p>Copy and Move send the marked files to the folder in the opposite pane. You can also drag them across to copy, or hold Shift to move. Use the basket to collect files from several folders first.</p>
    <h3>Bookmarks</h3>
    <p>Star a folder to bookmark it for everyone using this server. In the bookmark list, type to search, use ↑ ↓ and Enter to open, or Shift+Enter to open in the opposite pane.</p>
  </>;
}

function Mobile() {
  return <>
    <h3>Browse</h3>
    <p>Tap a folder to open it or a file to preview it. Switch between the two locations with the A and B tabs.</p>
    <h3>Copy and move</h3>
    <p>Tick boxes to collect files and folders in the basket, even from different places. The Copy and Move buttons send them to the folder open in the other tab. To use the folder you are viewing instead, open the basket and tap Copy here or Move here.</p>
    <h3>Delete and rename</h3>
    <p>Delete permanently deletes the files and folders in the basket. To rename, put a single item in the basket, then open the basket and tap Rename.</p>
    <h3>Bookmarks and history</h3>
    <p>Tap the star to bookmark the current folder for everyone using this server. Tap the transfers bar to see the history, and to stop or retry transfers.</p>
  </>;
}

export function Help({ mobile, actions }: { mobile: boolean; actions: readonly string[] }) {
  return <>
    {mobile ? <Mobile /> : <Desktop />}
    <p><a href="https://github.com/luxifr/rcommander" target="_blank" rel="noreferrer">RCommander on GitHub <ExternalLink /></a></p>
    {!mobile && <>
      <h3>Keyboard</h3>
      <dl>{[...shortcuts, ...actions.map((name, i) => [`F${i + 1}`, name])].map(([key, what]) =>
        <div key={key}><dt>{key}</dt><dd>{what}</dd></div>)}</dl>
    </>}
  </>;
}
