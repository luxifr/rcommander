import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join as diskPath } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { address, basename, join, type Entry, type Job, type Place, type Stats } from "./model.ts";

let socketPath: string;

export async function startDaemon() {
  const directory = mkdtempSync(diskPath(tmpdir(), "rcommander-"));
  socketPath = diskPath(directory, "rc.sock");
  const child = spawn("rclone", [
    "rcd", "--rc-addr", socketPath, "--rc-no-auth", "--ask-password=false",
  ], { stdio: "inherit" });
  process.on("exit", () => {
    child.kill();
    rmSync(socketPath, { force: true });
    rmdirSync(directory);
  });
  process.on("SIGTERM", () => process.exit());
  process.on("SIGINT", () => process.exit());
  child.on("exit", (code, signal) => {
    console.error("rclone rcd stopped:", signal || code);
    process.exit(1);
  });
  for (let attempt = 0; attempt < 200 && !existsSync(socketPath); attempt++) await wait(50);
  await rc("rc/noop");
}

export function rc<T>(endpoint: string, body: object = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath, path: `/${endpoint}`, method: "POST",
      headers: { "Content-Type": "application/json" }, timeout: 120000,
    }, res => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", chunk => { text += chunk; });
      res.on("error", reject);
      res.on("end", () => {
        try {
          const response = JSON.parse(text);
          if (res.statusCode === 200) resolve(response);
          else reject(new Error(response.error || `${endpoint}: HTTP ${res.statusCode}`));
        } catch (error) {
          reject(error);
        }
      });
    });
    req.on("timeout", () => req.destroy(new Error(`${endpoint} timed out`)));
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}

export const params = (place: Place) => ({ fs: `${place.remote}:`, remote: place.path });
export async function remotes() {
  return (await rc<{ remotes: string[] }>("config/listremotes")).remotes ?? [];
}
interface Item { Name: string; Size: number; IsDir: boolean; ModTime: string }
export async function list(place: Place): Promise<Entry[]> {
  const { list } = await rc<{ list: Item[] }>("operations/list", {
    ...params(place), opt: { noMimeType: true },
  });
  return list.map(item => ({
    remote: place.remote, path: join(place.path, item.Name), name: item.Name,
    size: item.Size, dir: item.IsDir, modified: item.ModTime,
  }));
}

interface Status {
  finished: boolean;
  success: boolean;
  error: string;
  output?: { error?: string[]; differ?: string[] };
}

export async function execute(job: Job) {
  const { action, source, target, options } = job;
  const op = action === "copy" ? "copy" : "move";
  let method: string;
  let body: object;
  if (!target) {
    method = source.dir ? "operations/purge" : "operations/deletefile";
    body = params(source);
  } else if (source.dir) {
    method = `sync/${op}`;
    body = {
      srcFs: address(source), dstFs: address(target), error: true, differ: !options.overwrite,
      createEmptySrcDirs: true, deleteEmptySrcDirs: op === "move",
    };
  } else {
    method = `operations/${op}file`;
    body = {
      srcFs: `${source.remote}:`, srcRemote: source.path,
      dstFs: `${target.remote}:`, dstRemote: target.path,
    };
  }
  const { jobid } = await rc<{ jobid: number }>(method, {
    ...body, _async: true, _group: job.id,
    _config: { Transfers: options.transfers, Immutable: !options.overwrite, LowLevelRetries: options.retries },
  });
  for (let poll = 0; ; poll++) {
    const status = await rc<Status>("job/status", { jobid });
    const { checking, transferring, ...stats } = await rc<Stats & { checking?: string[] }>(
      "core/stats", { group: job.id, short: status.finished },
    );
    job.stats = stats;
    if (transferring?.length) {
      job.stats.transferring = transferring.map(({ name, size, bytes }) => ({
        name: source.dir ? name : basename(source), size, bytes,
      }));
    }
    if (status.finished) {
      if (!status.success || job.stats.errors) {
        const { transferred } = await rc<{ transferred: { name: string; error: string }[] }>(
          "core/transferred", { group: job.id },
        );
        for (const file of transferred ?? []) {
          if (file.error) job.errors.push(`${file.name}: ${file.error}`);
        }
        for (const name of status.output?.error ?? []) job.errors.push(`Failed: ${name}`);
        for (const name of status.output?.differ ?? []) job.errors.push(`Existing file differs: ${name}`);
        throw new Error(status.error || `${job.stats.errors} rclone errors`);
      }
      return;
    }
    await wait(poll === 0 ? 50 : 500);
  }
}
