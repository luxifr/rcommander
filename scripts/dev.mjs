import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { createServer } from "vite";

if (!process.env.RCLONE_CONFIG) {
  const root = resolve(".data/demo");
  const config = resolve(root, "rclone.conf");
  if (!existsSync(config)) {
    mkdirSync(`${root}/Workspace`, { recursive: true });
    mkdirSync(`${root}/Archive`, { recursive: true });
    for (const item of ["src", "scripts", "tests", "index.html", "package.json", "tsconfig.json", "README.md", "Dockerfile", "vite.config.ts"]) {
      if (existsSync(item)) cpSync(item, `${root}/Workspace/${item}`, { recursive: true });
    }
    cpSync("src/components/evangelion", `${root}/Archive/evangelion`, { recursive: true });
    cpSync("package-lock.json", `${root}/Archive/package-lock.json`);
    writeFileSync(config, ["Workspace", "Archive"].map(name =>
      `[${name}]\ntype = alias\nremote = ${root}/${name}\n`).join("\n"));
  }
  process.env.RCLONE_CONFIG = config;
  process.env.RCMD_DATA ??= root;
  console.log("Using disposable local remotes in .data/demo. Set RCLONE_CONFIG to use your own.");
}

const vite = await createServer();
const api = spawn("tsx", ["watch", "src/server.ts"], {
  stdio: "inherit", env: { ...process.env, HOST: "127.0.0.1" },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => api.kill(signal));
api.on("exit", async code => {
  await vite.close();
  process.exitCode = code ?? 0;
});
await vite.listen();
vite.printUrls();
