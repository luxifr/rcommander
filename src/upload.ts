import type { Request, RequestHandler, Response } from "express";
import { z } from "zod";
import { location, source, type Place, type Source } from "./model.ts";
import { closeFolder, openFolder, receive, receiveMember } from "./uploadJobs.ts";

// A browser that vanished without closing the connection would hold its job forever.
const idleLimit = 10 * 60 * 1000;

// Chosen by the browser. It becomes the ID of the job.
const jobId = z.string().regex(/^[\da-f]{32}$/);
const request = z.object({
  id: jobId, remote: source.shape.remote, path: source.shape.path, overwrite: z.enum(["true", "false"]),
});
const folder = z.object({
  id: jobId, remote: source.shape.remote, path: source.shape.path, overwrite: z.boolean(),
  files: z.int().nonnegative(), bytes: z.int().nonnegative(), empty: z.array(location.shape.path).default([]),
});
const member = z.object({ remote: source.shape.remote, path: source.shape.path });

// The declared size of the file in the body of the request.
function sizeOf(req: Request) {
  req.setTimeout(idleLimit, () => req.destroy());
  return z.coerce.number().int().nonnegative().parse(req.headers["content-length"]);
}

function reply(res: Response, { state, error }: { state: string; error?: string }) {
  // Do not wait for the rest of a file nobody wants.
  if (state !== "done") res.set("Connection", "close");
  if (state === "failed") res.status(500).json({ error });
  else res.json({ state });
}

type Verify = (file: Place) => Promise<void>;

// Takes the file as the body of the request.
export const upload = (verify: Verify): RequestHandler => async (req, res) => {
  const { id, remote, path, overwrite } = request.parse(req.query);
  const size = sizeOf(req);
  const file: Source = { remote, path, dir: false };
  await verify(file);
  const job = await receive(id, file, size, overwrite === "true", req);
  reply(res, { state: job.state, error: job.errors[0] });
};

export const startFolder = (verify: Verify): RequestHandler => async (req, res) => {
  const { id, remote, path, ...rest } = folder.parse(req.body);
  const target: Source = { remote, path, dir: true };
  await verify(target);
  const inside = (other: string) => other === path || other.startsWith(`${path}/`);
  z.literal(true, "Empty folders must be inside the folder").parse(rest.empty.every(inside));
  await openFolder(id, target, rest);
  res.status(201).json(true);
};

// Takes one file of a folder as the body of the request.
export const folderFile: RequestHandler = async (req, res) => {
  const { path } = member.parse(req.query);
  const id = jobId.parse(req.params.id);
  reply(res, await receiveMember(id, path, sizeOf(req), req));
};

export const endFolder: RequestHandler = (req, res) => {
  const { cancelled } = z.object({ cancelled: z.boolean() }).parse(req.body);
  closeFolder(jobId.parse(req.params.id), cancelled);
  res.json(true);
};
