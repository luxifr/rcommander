import { pipeline } from "node:stream/promises";
import type { RequestHandler, Response } from "express";
import { basename, mediaType, type Place, type TextPreview } from "./model.ts";
import { RcError, serve } from "./rclone.ts";

type Locate = (query: unknown) => Promise<Place>;

const passed = ["accept-ranges", "content-length", "content-range", "last-modified"];

// Never let a browser, or another website, treat a remote file as part of this app.
const guard = {
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
};

async function open(place: Place, method: string, headers: Parameters<typeof serve>[2], res: Response) {
  const closed = new AbortController();
  res.on("close", () => closed.abort());
  const file = await serve(place, method, headers, closed.signal);
  const status = file.statusCode!;
  if (status !== 200 && status !== 206) {
    file.resume();
    throw new RcError(status === 404 ? "File not found" : `Could not read the file: HTTP ${status}`, status);
  }
  return { file, status, closed: closed.signal };
}

// Streams one file to the browser, or the part it asks for, without storing it here.
const stream = (locate: Locate, describe: (place: Place, res: Response) => void): RequestHandler => async (req, res) => {
  const place = await locate(req.query);
  const { file, status, closed } = await open(place, req.method, req.headers, res);
  res.status(status);
  describe(place, res);
  res.set(guard);
  for (const name of passed) {
    const value = file.headers[name];
    if (value !== undefined) res.set(name, String(value));
  }
  // A read that fails partway cuts the connection, so the browser sees a failed
  // transfer rather than a short file.
  await pipeline(file, res).catch(err => {
    if (!closed.aborted) console.error(`Reading ${place.path} failed: ${err.message}`);
  });
};

export const download = (locate: Locate) => stream(locate, (place, res) => {
  res.attachment(basename(place)).set("Content-Type", "application/octet-stream");
});

// Serves a file for the browser to show, if it is of a type it may be able to.
export const preview = (locate: Locate) => stream(locate, (place, res) => {
  const type = mediaType(place.path);
  if (!type) throw new RcError("No preview for this type of file", 415);
  res.set({ "Content-Type": type, "Content-Disposition": "inline" });
  // An SVG can carry scripts. Opened by itself, it must not run them as this app.
  // Browsers refuse to show a sandboxed PDF, and keep its scripts apart anyway.
  if (type !== "application/pdf") res.set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'");
});

// UTF-16 is full of zero bytes, so it has to be told apart from binary files.
function decode(bytes: Buffer) {
  const mark = bytes.subarray(0, 2).toString("hex");
  const encoding = mark === "fffe" ? "utf-16le" : mark === "feff" ? "utf-16be" : "utf-8";
  const binary = encoding === "utf-8" && bytes.includes(0);
  // Streaming mode leaves out a character that the limit cut in half.
  return { binary, text: binary ? "" : new TextDecoder(encoding).decode(bytes, { stream: true }) };
}

// The start of a file as text.
export async function readText(place: Place, limit: number, res: Response): Promise<TextPreview> {
  const { file } = await open(place, "GET", {}, res);
  const chunks: Buffer[] = [];
  let size = 0;
  // Leaving the loop early ends the read from the remote.
  for await (const chunk of file) {
    chunks.push(chunk);
    size += chunk.length;
    if (size > limit) break;
  }
  return { ...decode(Buffer.concat(chunks).subarray(0, limit)), truncated: size > limit };
}
