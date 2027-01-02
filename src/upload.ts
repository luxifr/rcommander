import type { RequestHandler } from "express";
import { z } from "zod";
import { source, type Source } from "./model.ts";
import { receive } from "./uploadJobs.ts";

// A browser that vanished without closing the connection would hold its job forever.
const idleLimit = 10 * 60 * 1000;

const request = z.object({
  // Chosen by the browser. It becomes the ID of the job.
  id: z.string().regex(/^[\da-f]{32}$/),
  remote: source.shape.remote, path: source.shape.path, overwrite: z.enum(["true", "false"]),
});

// Takes the file as the body of the request.
export const upload = (verify: (file: Source) => Promise<void>): RequestHandler => async (req, res) => {
  const { id, remote, path, overwrite } = request.parse(req.query);
  const size = z.coerce.number().int().nonnegative().parse(req.headers["content-length"]);
  const file = { remote, path, dir: false };
  await verify(file);
  req.setTimeout(idleLimit, () => req.destroy());
  const job = await receive(id, file, size, overwrite === "true", req);
  // Do not wait for the rest of a file nobody wants.
  if (job.state !== "done") res.set("Connection", "close");
  if (job.state === "failed") res.status(500).json({ error: job.errors[0] });
  else res.json({ state: job.state });
};
