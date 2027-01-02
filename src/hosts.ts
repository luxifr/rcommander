import type { RequestHandler } from "express";
import { config } from "./config.ts";
import { hostList, hostname } from "./model.ts";

// Always reachable, so that a wrong list can be corrected from the machine itself.
const loopback = ["localhost", "127.0.0.1", "[::1]"];

// Rejects other host names, which keeps websites from reaching the server
// through DNS rebinding. An empty list allows every host.
export const checkHost: RequestHandler = (req, res, next) => {
  const allowed = hostList(config.values.allowedHosts).map(hostname);
  const host = req.headers.host ?? "";
  if (!allowed.length || [...loopback, ...allowed].includes(hostname(host))) {
    next();
    return;
  }
  const error = `Host "${host}" is not allowed. Add it to the allowedHosts setting or RCMD_ALLOWED_HOSTS.`;
  res.status(403).set("Cache-Control", "no-store");
  if (req.path.startsWith("/api/")) res.json({ error });
  else res.type("text").send(error);
};
