import { join } from "node:path";
import express, { type ErrorRequestHandler } from "express";
import { z } from "zod";
import { bookmarks, changeBookmark, config, saveConfig } from "./config.ts";
import { checkHost } from "./hosts.ts";
import { download, preview, readText } from "./files.ts";
import { endFolder, folderFile, startFolder, upload } from "./upload.ts";
import { acknowledge, clearHistory, Conflict, drain, enqueue, jobs, plan, recover, retry, revision, stop } from "./jobs.ts";
import { bookmark, brief, filename, isFlagged, location, source, summarize, textLimit, transfer, type Job, type Place } from "./model.ts";
import { preflight } from "./preflight.ts";
import { folderSize, list, remotes, rc, params, startDaemon } from "./rclone.ts";

const app = express();
app.disable("x-powered-by");
app.use(checkHost);
app.use("/api", express.json({ limit: "2mb" }), (req, res, next) => {
  res.set("Cache-Control", "no-store");
  // Neither type can be sent by another website without permission it never gets.
  const type = req.method === "PUT" && /^\/upload(\/|$)/.test(req.path) ? "application/octet-stream" : "application/json";
  if (req.method !== "GET" && req.headers["content-type"]?.split(";")[0] !== type) {
    res.status(415).json({ error: `Expected ${type}` });
    return;
  }
  next();
});

async function verify(...places: Place[]) {
  const names = new Set(await remotes());
  for (const item of places) {
    if (!names.has(item.remote)) throw new Conflict(`Unknown remote: ${item.remote}`);
  }
}

const verifyJobs = (list: Job[]) =>
  verify(...list.flatMap(({ source, target }) => target ? [source, target] : [source]));
const selection = (body: unknown) =>
  new Set(z.object({ ids: z.array(z.string()).min(1) }).parse(body).ids);

app.get("/api/config", (_, res) => res.json(config));
app.put("/api/config", (req, res) => {
  res.json(saveConfig(req.body));
  drain();
});
app.get("/api/remotes", async (_, res) => res.json(await remotes()));
app.get("/api/bookmarks", (_, res) => res.json(bookmarks));
app.post("/api/bookmarks", async (req, res) => {
  const change = z.object({ action: z.enum(["save", "remove"]), item: bookmark }).parse(req.body);
  if (change.action === "save") await verify(change.item);
  res.json(changeBookmark(change));
});
app.post("/api/list", async (req, res) => {
  const place = location.parse(req.body);
  const { recursive } = z.object({ recursive: z.boolean().default(false) }).parse(req.body);
  await verify(place);
  res.json(await list(place, recursive));
});
app.post("/api/size", async (req, res) => {
  const place = location.parse(req.body);
  // Leaving the folder in the browser abandons the count.
  const closed = new AbortController();
  res.on("close", () => closed.abort());
  try {
    await verify(place);
    res.json(await folderSize(place, closed.signal));
  } catch (err) {
    if (!closed.signal.aborted) throw err;
  }
});
app.post("/api/view", async (req, res) => {
  const item = source.parse(req.body);
  await verify(item);
  if (item.dir) throw new Conflict("Choose a file to preview");
  const { limit } = z.object({ limit: z.int().min(1).max(textLimit.most).default(textLimit.first) }).parse(req.body);
  res.json(await readText(item, limit, res));
});
async function locate(query: unknown) {
  const place = location.extend({ path: location.shape.path.nonempty() }).parse(query);
  await verify(place);
  return place;
}
app.get("/api/download", download(locate));
app.get("/api/preview", preview(locate));
app.put("/api/upload", upload(file => verify(file)));
app.post("/api/upload/folder", startFolder(target => verify(target)));
app.put("/api/upload/folder/:id", folderFile);
app.post("/api/upload/folder/:id/end", endFolder);
app.post("/api/mkdir", async (req, res) => {
  const place = source.parse(req.body);
  await verify(place);
  await rc("operations/mkdir", params(place));
  res.json(true);
});
app.post("/api/transfer", async (req, res) => {
  const request = transfer.parse(req.body);
  await verify(request.destination, ...request.sources);
  const { overwrite, transfers } = request;
  res.status(202).json(enqueue(plan(request), { overwrite, transfers }));
});
app.post("/api/preflight", async (req, res) => {
  const request = transfer.parse(req.body);
  // Closing the dialog or changing overwrite cancels this preflight.
  const closed = new AbortController();
  res.on("close", () => closed.abort());
  try {
    await verify(request.destination, ...request.sources);
    closed.signal.throwIfAborted();
    plan(request);
    res.json(await preflight(request, closed.signal));
  } catch (err) {
    if (!closed.signal.aborted) throw err;
  }
});
app.post("/api/rename", async (req, res) => {
  const { item, name } = z.object({ item: source, name: filename }).parse(req.body);
  await verify(item);
  const path = item.path.slice(0, item.path.lastIndexOf("/") + 1) + name;
  if (path === item.path) throw new Conflict("Name has not changed");
  res.status(202).json(enqueue([{ action: "rename", source: item, target: { remote: item.remote, path } }]));
});
app.post("/api/delete", async (req, res) => {
  const items = z.array(source).min(1).parse(req.body);
  await verify(...items);
  res.status(202).json(enqueue(items.map(item => ({ action: "delete", source: item }))));
});
app.get("/api/status", (req, res) => {
  const known = z.record(z.string(), z.number()).parse(JSON.parse(String(req.query.known ?? "{}")));
  res.json({ revision, ...summarize([...jobs].reverse(), known) });
});
app.get("/api/jobs", (_, res) => res.json(jobs.map(brief).reverse()));
app.post("/api/jobs/stop", (req, res) => {
  stop(selection(req.body));
  res.json(true);
});
app.post("/api/jobs/ack", (req, res) => {
  const ids = selection(req.body);
  acknowledge(jobs.filter(job => ids.has(job.id) && isFlagged(job)));
  res.json(true);
});
app.post("/api/jobs/retry", async (req, res) => {
  const ids = selection(req.body);
  await verifyJobs(jobs.filter(job => ids.has(job.id)));
  res.status(202).json(retry(ids));
});
app.post("/api/jobs/clear", (req, res) => {
  clearHistory(selection(req.body));
  res.json(true);
});
app.get("/api/jobs/:id", (req, res) => {
  const job = jobs.find(j => j.id === req.params.id);
  if (!job) throw new Conflict("Job not found");
  res.json(job);
});
app.post("/api/jobs/:id/:action", async (req, res) => {
  const job = jobs.find(j => j.id === req.params.id);
  if (!job) throw new Conflict("Job not found");
  if (req.params.action === "stop") {
    stop(new Set([job.id]));
    res.json(true);
    return;
  }
  if (req.params.action === "ack") {
    if (job.state !== "failed") throw new Conflict("Only failed jobs can be acknowledged");
    acknowledge([job]);
    res.json(true);
    return;
  }
  if (req.params.action !== "retry") throw new Conflict("Invalid action");
  await verifyJobs([job]);
  res.status(202).json(retry(new Set([job.id])));
});
app.use("/api", (_, res) => res.status(404).json({ error: "Unknown endpoint" }));
const errors: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: z.prettifyError(err) });
  } else {
    console.error(err.message);
    res.status(err instanceof Conflict ? 409 : err.status || 500).json({ error: err.message });
  }
};
app.use(errors);
app.use(express.static(join(import.meta.dirname, "../web")));
const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || "127.0.0.1";
await startDaemon();
const server = app.listen(port, host, () => {
  recover();
  console.log(`RCommander: http://${host}:${port}`);
});
// Large uploads take longer than Node's five minutes for a whole request.
server.requestTimeout = 0;
