import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const hubApi = "https://hub.docker.com/v2";
const maxPageBytes = 25_000;

// Newest version first, whatever order GitHub lists the releases in.
function addReleaseNotes(body, url, releases) {
  const links = releases
    .filter((release) => !release.draft && !release.prerelease)
    .sort((a, b) => b.tag_name.localeCompare(a.tag_name, "en", { numeric: true }))
    .map(({ tag_name: tag, name }) => `- [${name || tag}](${url}/releases/tag/${tag})\n`);
  if (!links.length) return body;
  const section = `## Release Notes\n\n${links.join("")}\n`;
  const heading = body.search(/^## More information\r?$/m);
  return heading < 0
    ? `${body}\n${section}`
    : body.slice(0, heading) + section + body.slice(heading);
}

async function listReleases(repository, token) {
  const releases = [];
  for (let page = 1; ; page++) {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/releases?per_page=100&page=${page}`,
      {
        headers: {
          Accept: "application/vnd.github+json",
          ...(token && { Authorization: `Bearer ${token}` }),
        },
        signal: AbortSignal.timeout(30_000),
      },
    );
    if (!response.ok) throw new Error(`Listing GitHub releases failed: HTTP ${response.status}.`);
    const batch = await response.json();
    releases.push(...batch);
    if (batch.length < 100) return releases;
  }
}

// Docker Hub has no repository context, so relative README targets need full URLs.
export function buildDockerHubPage(readme, repository, tag, releases = []) {
  const absolute = (target, isImage) => {
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(target)) return target;
    const base = isImage
      ? `https://raw.githubusercontent.com/${repository}/${tag}/`
      : `https://github.com/${repository}/blob/${tag}/`;
    return new URL(target.replace(/^\/+/, ""), base).href;
  };
  const body = readme
    .split(/(^```[^]*?^```[^\n]*$)/m)
    .map((part, index) => index % 2 ? part : part
      .replace(/(!?)(\[[^\]]*\]\()([^)\s]+)/g, (_, bang, label, target) =>
        `${bang}${label}${absolute(target, bang === "!")}`)
      .replace(/\b(src|href)="([^"]+)"/g, (_, attribute, target) =>
        `${attribute}="${absolute(target, attribute === "src")}"`))
    .join("");
  const url = `https://github.com/${repository}`;
  const page = `**Source code and issues:** [${url.slice(8)}](${url})\n\n`
    + addReleaseNotes(body, url, releases);
  const size = Buffer.byteLength(page);
  if (size > maxPageBytes) {
    throw new Error(`The Docker Hub page is ${size} bytes; the limit is ${maxPageBytes}.`);
  }
  return page;
}

async function request(action, path, options) {
  const response = await fetch(`${hubApi}${path}`, {
    ...options,
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const hint = response.status === 403
      ? " DOCKERHUB_TOKEN needs Read, Write, Delete access."
      : "";
    throw new Error(`Docker Hub ${action} failed: HTTP ${response.status}.${hint}`);
  }
  return response.json();
}

async function main() {
  const [tag] = process.argv.slice(2);
  const { DOCKERHUB_IMAGE, DOCKERHUB_USERNAME, DOCKERHUB_TOKEN, GITHUB_REPOSITORY, GH_TOKEN } = process.env;
  if (!tag || !DOCKERHUB_IMAGE || !DOCKERHUB_USERNAME || !DOCKERHUB_TOKEN || !GITHUB_REPOSITORY) {
    throw new Error(
      "Usage: node scripts/update-dockerhub-page.mjs TAG\n"
      + "Requires DOCKERHUB_IMAGE, DOCKERHUB_USERNAME, DOCKERHUB_TOKEN and GITHUB_REPOSITORY.",
    );
  }

  const readme = execFileSync("git", ["show", `refs/tags/${tag}:README.md`], { encoding: "utf8" });
  const releases = await listReleases(GITHUB_REPOSITORY, GH_TOKEN);
  const page = buildDockerHubPage(readme, GITHUB_REPOSITORY, tag, releases);
  const { access_token: token } = await request("login", "/auth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: DOCKERHUB_USERNAME, secret: DOCKERHUB_TOKEN }),
  });
  const image = DOCKERHUB_IMAGE.toLowerCase();
  await request("page update", `/repositories/${image}/`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ full_description: page }),
  });
  console.log(`Updated the Docker Hub page of ${image} from the ${tag} README.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
