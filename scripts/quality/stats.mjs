import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import ts from "typescript-eslint";
import { areas } from "./record.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

// A record names a commit, so what gets measured has to be that commit.
export function readCommit() {
  const changes = git("status", "--porcelain", "--", ".", ":!.quality");
  if (changes) throw new Error(`Commit or stash these changes before recording:\n${changes}`);
  const [hash, committed, subject] = git("log", "-1", "--format=%H%x00%cI%x00%s").trimEnd().split("\0");
  return { hash, committed, subject };
}

// Line numbers that tokens or comments cover.
function covered(parts) {
  const lines = new Set();
  for (const { loc } of parts) {
    for (let line = loc.start.line; line <= loc.end.line; line++) lines.add(line);
  }
  return lines;
}

function countScript(path, text, lines) {
  const { ast } = ts.parser.parseForESLint(text, {
    filePath: path, comment: true, tokens: true, loc: true, range: true, ecmaFeatures: { jsx: /x$/.test(path) },
  });
  const code = covered(ast.tokens);
  const comment = [...covered(ast.comments)].filter((line) => !code.has(line)).length;
  return { lines: lines.length, code: code.size, comment, blank: lines.length - code.size - comment };
}

// Styles and shell scripts only get their blank lines told apart.
function countText(lines) {
  const blank = lines.filter((line) => !line.trim()).length;
  return { lines: lines.length, code: lines.length - blank, blank };
}

export function measureSizes() {
  return git("ls-files", "-z", "--", ...areas)
    .split("\0")
    .filter((path) => /\.(tsx?|mjs|js|css|sh)$/.test(path))
    .map((path) => {
      const text = readFileSync(path, "utf8");
      const lines = text.replace(/\n$/, "").split("\n");
      return { path, ...(/\.(css|sh)$/.test(path) ? countText(lines) : countScript(path, text, lines)) };
    });
}
