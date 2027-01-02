# Using RCommander

## Browse and select

Choose a remote in either pane's header and browse its folders. On desktop,
select files with the checkboxes or standard multi-selection; on touch screens,
tick the boxes. Each pane keeps its own selection, and opening another folder in
it clears that selection. Copy and Move send the selection of the pane you are
in to the folder in the other one, which is the other tab on small screens. The
browser remembers pane locations and selections between visits.

## Folder sizes

Folders show `<DIR>` instead of a size. Click or tap it, or press F3 on the
folder, to count the files inside; hover over the result to see how many there
are. Counting a large folder on a remote can take a while, and stops if you open
another folder. Refreshing the pane or finishing a transfer clears the results.

## Copy, move, and delete

Choose a destination and start a copy or move to review a preflight summary
before confirming. The **Overwrite existing files** switch and **Files at once**
slider start at their configured defaults each time. Changes apply only to the
transfer you confirm. The switch reruns preflight; the slider changes how many
files can transfer at once within each job, not how many jobs can run at once.

Preflight reports file and byte totals and matching files. Expand the conflict
count to see every affected path: with overwrite on, differing files are
replaced; with it off, conflicts are kept and reported as failed. Matching files
are not listed as replacements. The report is a snapshot, not a guarantee:
files can change before a job runs. You can confirm while the check is pending
or if it fails, but then the replacement list is unavailable. Neither Copy
nor Move deletes destination-only files. Move still removes transferred files
from the source.

Use the app's Help panel for controls and shortcuts.

## Compare panes

Press Shift+F2, or the compare button at the top, to mark in each pane what the
folder in the other one lacks. Copy then sends what is marked in the active pane
across. The comparison replaces any marks already set.

- Files match by name, including upper and lower case. Of two that differ, the
  newer one is marked. If their times are within two seconds of each other and
  only their sizes differ, both are marked.
- Contents are not read. A remote that does not keep modification times can make
  matching files look different.
- Folders are marked only if the other side lacks them. What is inside folders
  that both have is not compared.
- A pane's filter and the hidden-files setting limit what can be marked there.

Overwriting is off by default, so to replace an older file with a newer one,
turn on **Overwrite existing files** in the Copy dialog.

## Preview

Open a file with a double-click, a tap or F3.

- Images, video and audio are shown or played if your browser supports the
  format. Video and audio stream from the remote and can be seeked where the
  remote allows it. Images over 25 MiB are loaded only when you ask.
- PDF files are shown if your browser has a viewer for them. Some phone
  browsers show only the first page; **Open in a new tab** may do better.
- Other files are shown as text: the first 64 KiB, with **Load more** up to
  4 MiB. HTML appears as its source. Binary files are not shown.

Where a file cannot be shown, download it instead.

## Upload

Use the upload buttons above a pane, one for files and one for a folder, or
drop files and folders from your computer onto it. Before anything is sent,
RCommander lists files that already exist; the **Overwrite existing files**
switch decides whether they are replaced or skipped. A folder is merged into one
of the same name. Empty folders are created when you drop them, but browsers
leave them out of the folder picker. Not every phone browser can pick a folder.

Files are sent one after another, and the server passes them on to the remote
without storing them. Each file is written under a temporary name ending in
`.part` and renamed when complete, so an upload that breaks off leaves an
existing file as it was.

Closing or reloading the tab stops the upload and drops the waiting files.
Uploads appear in the transfer history, where they can be stopped; a folder has
one entry for all its files. If some of them fail, the others are still sent and
the entry lists what went wrong. A folder that hears nothing from the browser
for two minutes is marked as failed. To retry, choose the file or folder again;
with overwrite off, only what is missing is sent.

## Download

Select one file and choose **Download** (F2), or use the button in its preview.
The server passes the file on as it reads it, without storing a copy, and your
browser shows the progress. Folders and several files at once cannot be
downloaded yet. Downloads do not appear in the transfer history.

## Bookmarks and transfer history

Bookmarks save remote paths, not folders. They are shared by all clients of
the server, and removing a bookmark does not delete its folder.

Transfers appear in shared history, where you can monitor, stop, retry, or
clear operations. Folder transfers may take time to start while RCommander
scans the source. Stopping a transfer leaves completed files in place. Before
retrying an interrupted or partial move, check both the source and destination.

For settings such as job concurrency and overwrite behavior, see
[configuration](configuration.md).
