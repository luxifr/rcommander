import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { defaults, envName, keys, settings, type Config, type Key } from "./model.ts";

export const data = process.env.RCMD_DATA || ".data";
mkdirSync(data, { recursive: true, mode: 0o700 });
const path = join(data, "settings.yaml");

export function atomicWrite(file: string, content: string) {
  writeFileSync(`${file}.tmp`, content, { mode: 0o600, flush: true });
  renameSync(`${file}.tmp`, file);
}

export function resolveConfig(raw: unknown, env = process.env): Config {
  const document = z.record(z.string(), z.unknown()).parse(raw);
  const file: Record<string, unknown> = { ...defaults };
  const overrides: Key[] = [];
  const environment: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(document)) {
    const key = z.enum(keys).parse(name);
    if (typeof value === "object") {
      const field = z.strictObject({ value: z.unknown(), overrideEnv: z.boolean() }).parse(value);
      file[key] = field.value;
      if (field.overrideEnv) overrides.push(key);
    } else file[key] = value;
  }
  const effective = { ...file };
  for (const key of keys) {
    const value = env[envName(key)];
    if (value === undefined) continue;
    const parsed = typeof defaults[key] === "string" ? value : parse(value);
    environment[key] = parsed;
    if (!overrides.includes(key)) effective[key] = parsed;
  }
  return {
    file: settings.parse(file), values: settings.parse(effective),
    environment: settings.partial().parse(environment), overrides,
  };
}

export let config = resolveConfig(existsSync(path) ? parse(readFileSync(path, "utf8")) : {});

export function saveConfig(body: unknown) {
  const { file, overrides } = z.object({ file: settings, overrides: z.array(z.enum(keys)) }).parse(body);
  const document = Object.fromEntries(keys.map(k => [
    k, overrides.includes(k) ? { value: file[k], overrideEnv: true } : file[k],
  ]));
  const updated = resolveConfig(document);
  atomicWrite(path, stringify(document));
  config = updated;
  return config;
}
