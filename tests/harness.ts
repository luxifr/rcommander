import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { type Job } from "../src/model.ts";

// Stands in for rclone on PATH and forwards to the real one. While the file
// "fault" exists, connections for the endpoint it names are dropped, after
// rclone has handled them. While "unstarted" exists, active files are reported
// without "bytes", as rclone does before it reads their first data.
const proxy = (rclone: string, root: string) => `#!${process.execPath}
const http = require("node:http"), fs = require("node:fs"), { spawn } = require("node:child_process");
const args = process.argv.slice(2), i = args.indexOf("--rc-addr") + 1;
if (!i) {
  spawn(${JSON.stringify(rclone)}, args, { stdio: "inherit" }).on("exit", code => process.exit(code ?? 1));
  return;
}
const front = args[i], socketPath = args[i] = front + ".real";
const child = spawn(${JSON.stringify(rclone)}, args, { stdio: "inherit" });
process.on("SIGTERM", () => { child.kill(); fs.rmSync(socketPath, { force: true }); process.exit(); });
const fault = ${JSON.stringify(join(root, "fault"))}, log = ${JSON.stringify(join(root, "dropped"))};
const timer = setInterval(() => {
  if (!fs.existsSync(socketPath)) return;
  clearInterval(timer);
  http.createServer((req, res) => {
    req.pipe(http.request({ socketPath, path: req.url, method: req.method, headers: req.headers }, up => {
      // While "cut" exists, a served file breaks off after its first bytes.
      if (req.method === "GET" && fs.existsSync(${JSON.stringify(join(root, "cut"))})) {
        res.writeHead(up.statusCode, up.headers);
        return up.once("data", chunk => res.write(chunk.subarray(0, 10), () => req.socket.destroy()));
      }
      if (fs.existsSync(fault) && req.url === "/" + fs.readFileSync(fault, "utf8")) {
        fs.appendFileSync(log, req.url + "\\n");
        up.resume();
        return req.socket.destroy();
      }
      if (fs.existsSync(${JSON.stringify(join(root, "unstarted"))}) && req.url === "/core/stats") {
        const chunks = [];
        up.on("data", chunk => chunks.push(chunk));
        return up.on("end", () => {
          const stats = JSON.parse(Buffer.concat(chunks));
          for (const file of stats.transferring ?? []) delete file.bytes;
          res.writeHead(up.statusCode, { "content-type": "application/json" });
          res.end(JSON.stringify(stats));
        });
      }
      res.writeHead(up.statusCode, up.headers);
      up.pipe(res);
    }));
  }).listen(front);
}, 20);
`;

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const address = probe.address();
  assert.ok(address && typeof address === "object");
  probe.close();
  await once(probe, "close");
  return address.port;
}

export const finished = (job: Job) => job.finished;

// A server with its own data directory and two local remotes, "from" and "to".
export async function setup(t: TestContext, { env = {}, settings, faults = false }: {
  env?: Record<string, string>; settings?: string; faults?: boolean;
} = {}) {
  const root = mkdtempSync(join(tmpdir(), "rc-test-"));
  const data = join(root, "data");
  for (const dir of ["data", "from", "to"]) mkdirSync(join(root, dir));
  writeFileSync(join(root, "rclone.conf"), ["from", "to"].map(name =>
    `[${name}]\ntype = alias\nremote = ${join(root, name)}\n`).join("\n"));
  if (settings) writeFileSync(join(data, "settings.yaml"), settings);
  let path = process.env.PATH!;
  if (faults) {
    mkdirSync(join(root, "bin"));
    const rclone = execFileSync("sh", ["-c", "command -v rclone"], { encoding: "utf8" }).trim();
    writeFileSync(join(root, "bin/rclone"), proxy(rclone, root));
    chmodSync(join(root, "bin/rclone"), 0o755);
    path = `${join(root, "bin")}${delimiter}${path}`;
  }
  const port = await freePort();
  let stop = async () => {};
  async function start() {
    const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      env: {
        PATH: path, HOME: root, PORT: String(port), HOST: "127.0.0.1", RCMD_DATA: data,
        RCLONE_CONFIG: join(root, "rclone.conf"), RCLONE_BWLIMIT_FILE: "1M", ...env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    server.stderr.on("data", chunk => { log += chunk; });
    stop = async () => {
      if (server.exitCode === null && server.kill()) await once(server, "exit");
    };
    await Promise.race([once(server.stdout, "data"), once(server, "exit").then(() => {
      throw new Error(`API exited before ready\n${log}`);
    })]);
  }
  t.after(async () => {
    await stop();
    rmSync(root, { recursive: true });
  });
  await start();
  async function restart() {
    await stop();
    await start();
  }
  async function api(path: string, body?: unknown, method = body ? "POST" : "GET") {
    const res = await fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" },
    });
    const payload = await res.json();
    if (!res.ok) throw new Error(payload.error);
    return payload;
  }
  async function until(id: string, ready: (job: Job) => unknown): Promise<Job> {
    for (let n = 0; n < 150; n++) {
      const job = await api(`jobs/${id}`);
      if (ready(job)) return job;
      await wait(100);
    }
    throw new Error(`Timeout: ${JSON.stringify(await api(`jobs/${id}`))}`);
  }
  return { root, data, port, api, until, restart };
}
