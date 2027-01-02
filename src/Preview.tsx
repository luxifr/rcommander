import { useEffect, useState } from "react";
import { api, bytes, download, fileUrl } from "./client";
import { mediaType, textLimit, type Source, type TextPreview } from "./model";

// Larger images are only fetched when asked for, as they arrive whole.
const largeImage = 25 * 1024 * 1024;

// The size is unknown where an item did not come from a listing, or has none.
type Item = Source & { size?: number };

function Unavailable({ item, children }: { item: Item; children: string }) {
  return <div className="preview-none">
    <p>{children}</p>
    <button className="eu-btn" onClick={() => download(item)}>Download</button>
  </div>;
}

const refused = "This browser cannot show this file.";

function Image({ item }: { item: Item }) {
  const [wanted, load] = useState(!item.size || item.size <= largeImage);
  const [failed, fail] = useState(false);
  if (failed) return <Unavailable item={item}>{refused}</Unavailable>;
  if (!wanted) return <div className="preview-none">
    <p>This image is {bytes(item.size!)}.</p>
    <button className="eu-btn" onClick={() => load(true)}>Show it</button>
  </div>;
  return <img className="preview-media" src={fileUrl("preview", item)} alt={item.path} onError={() => fail(true)} />;
}

function Player({ item, video }: { item: Item; video: boolean }) {
  const [failed, fail] = useState(false);
  if (failed) return <Unavailable item={item}>{refused}</Unavailable>;
  const Tag = video ? "video" : "audio";
  return <Tag className="preview-media" controls playsInline preload="metadata" aria-label={item.path}
    src={fileUrl("preview", item)} onError={() => fail(true)} />;
}

function Pdf({ item }: { item: Item }) {
  if (!navigator.pdfViewerEnabled) return <Unavailable item={item}>This browser cannot show PDF files.</Unavailable>;
  const url = fileUrl("preview", item);
  // Some phone browsers only show the first page inside another page.
  return <>
    <iframe className="preview-media preview-pdf" src={url} title={item.path} />
    <p><a href={url} target="_blank" rel="noreferrer">Open in a new tab</a></p>
  </>;
}

function Text({ item }: { item: Item }) {
  const [limit, setLimit] = useState(textLimit.first);
  const [result, set] = useState<TextPreview>();
  const [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    api<TextPreview>("view", { ...item, limit })
      .then(next => { if (live) set(next); })
      .catch(err => { if (live) fail(String(err)); });
    return () => { live = false; };
  }, [item, limit]);
  if (error) return <div className="problem">{error}</div>;
  if (!result) return <p role="status">Loading…</p>;
  if (result.binary) return <Unavailable item={item}>No preview: this is not a text file.</Unavailable>;
  return <>
    <pre>{result.text}</pre>
    {result.truncated && <p>Only the first {bytes(limit)} are shown.{limit < textLimit.most
      ? <> <button className="eu-btn" onClick={() => setLimit(Math.min(limit * 4, textLimit.most))}>Load more</button></>
      : " Download the file to read the rest."}</p>}
  </>;
}

export function Preview({ item }: { item: Item }) {
  const type = mediaType(item.path);
  if (!type) return <Text item={item} />;
  if (type.startsWith("image/")) return <Image item={item} />;
  if (type === "application/pdf") return <Pdf item={item} />;
  return <Player item={item} video={type.startsWith("video/")} />;
}
