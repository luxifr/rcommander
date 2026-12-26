#!/bin/sh
set -eu
# No mounts, network or host rclone configuration. Only in-memory destinations.
docker run --rm -i --read-only --network none --tmpfs /tmp \
  -e RCMD_DATA=/tmp/data -e RCMD_THEME=mono -e RCLONE_CONFIG_LOCAL_TYPE=local \
  -e RCLONE_CONFIG_BUILD_TYPE=alias -e RCLONE_CONFIG_BUILD_REMOTE=/app/dist/web \
  -e RCLONE_CONFIG_SCRATCH_TYPE=memory -e RCLONE_CONFIG_BUFFER_TYPE=memory \
  rcommander:local node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { once } from "node:events";
import { spawn } from "node:child_process";
async function start() {
  const child = spawn("node", ["/app/dist/server/server.js"], {stdio: ["ignore","pipe","inherit"]});
  await once(child.stdout, "data");
  return child;
}
let server = await start();
async function api(path, body, method = body ? "POST" : "GET") {
  const response = await fetch(`http://127.0.0.1:8787/api/${path}`, {
    method, headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)
  });
  const data = await response.json();
  assert.ok(response.ok, JSON.stringify(data));
  return data;
}
async function finish([id], expected) {
  for (let i = 0; i < 60; i++) {
    const job = await api(`jobs/${id}`);
    if (job.finished) {
      assert.equal(job.state, expected, JSON.stringify(job));
      console.log(job.action, job.source.path, job.state);
      return job;
    }
    await wait(100);
  }
  throw new Error("Job timeout");
}
try {
  const page = await fetch("http://127.0.0.1:8787/");
  assert.match(await page.text(), /<title>RCommander<\/title>/);
  assert.deepEqual(await api("list", {remote:"local", path:""}), []);
  const {file, values} = await api("config");
  assert.equal(values.theme, "mono");
  const saved = await api("config", {file:{...file,transfers:3}}, "PUT");
  assert.equal(saved.values.theme, "mono");
  assert.equal(saved.values.transfers, 3);
  const destination = {remote:"scratch", path:"bucket"};
  const entry = {remote:"build", path:"index.html", dir:false};
  const copy = {action:"copy", sources:[entry], destination};
  await finish(await api("transfer", copy), "done");
  const [item] = await api("list", destination);
  assert.equal(await api("view", item), await api("view", entry));
  await finish(await api("transfer", {...copy, sources:[{...entry, path:"assets", dir:true}]}), "done");
  const target = {remote:"buffer", path:"output"};
  const move = {action:"move", sources:[{...item, path:"bucket/missing.html"}], destination:target};
  const failed = await finish(await api("transfer", move), "failed");
  assert.ok(failed.errors.length);
  server.kill();
  await once(server, "exit");
  server = await start();
  assert.equal((await api("config")).values.transfers, 3);
  assert.equal((await api("jobs"))[0].state, "failed");
  await finish(await api("transfer", copy), "done");
  await finish(await api("rename", {item, name:"missing.html"}), "done");
  await finish(await api(`jobs/${failed.id}/retry`, {}), "done");
  assert.ok((await api(`jobs/${failed.id}`)).acknowledged);
  assert.equal((await api("list", target))[0].name, "missing.html");
  const [asset] = await api("list", {remote:"build", path:"assets"});
  await finish(await api("transfer", {...copy, sources:[asset]}), "done");
  const [localAsset] = await api("list", destination);
  await finish(await api("rename", {item:localAsset, name:"index.html"}), "done");
  await finish(await api("transfer", copy), "failed");
  const conflict = {...item, path:"bucket/index.html"};
  await finish(await api("rename", {item:conflict, name:"missing.html"}), "done");
  await finish(await api("transfer", copy), "done");
  const from = {...destination,dir:true};
  await finish(await api("transfer", {...copy,destination:{remote:"buffer",path:"output/bucket"}}), "done");
  await finish(await api("rename", {item:{remote:"buffer",path:"output/bucket/index.html",dir:false},name:"missing.html"}), "done");
  const partial = await finish(await api("transfer", {action:"move",sources:[from],destination:target}), "failed");
  assert.match(partial.errors.join("\n"), /missing\.html/);
  assert.deepEqual((await api("list", destination)).map(i => i.name), ["missing.html"]);
  assert.equal((await api("list", {remote:"buffer",path:"output/bucket"})).length, 2);
  await api("config", {file:{...file,overwrite:true}}, "PUT");
  await finish(await api(`jobs/${partial.id}/retry`, {}), "done");
  assert.equal((await api("list", {remote:"buffer",path:"output/bucket"})).length, 2);
  console.log("Image check passed");
} finally {
  server.kill();
}
JS
