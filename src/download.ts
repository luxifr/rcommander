import { pipeline } from "node:stream/promises";
import type { RequestHandler } from "express";
import { basename, type Place } from "./model.ts";
import { RcError, serve } from "./rclone.ts";

const passed = ["accept-ranges", "content-length", "content-range", "last-modified"];

// Streams one file to the browser as an attachment, without storing it here.
export const download = (locate: (query: unknown) => Promise<Place>): RequestHandler => async (req, res) => {
  const place = await locate(req.query);
  const closed = new AbortController();
  res.on("close", () => closed.abort());
  const file = await serve(place, req.method, req.headers, closed.signal);
  const status = file.statusCode!;
  if (status !== 200 && status !== 206) {
    file.resume();
    throw new RcError(status === 404 ? "File not found" : `Download failed: HTTP ${status}`, status);
  }
  res.status(status).attachment(basename(place));
  // Never let a browser, or another website, treat a remote file as part of this app.
  res.set({
    "Content-Type": "application/octet-stream",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
  });
  for (const name of passed) {
    const value = file.headers[name];
    if (value !== undefined) res.set(name, String(value));
  }
  // A read that fails partway cuts the connection, so the browser sees a failed
  // download rather than a short file.
  await pipeline(file, res).catch(err => {
    if (!closed.signal.aborted) console.error(`Download of ${place.path} failed: ${err.message}`);
  });
};
