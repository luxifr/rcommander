# Deployment

## Docker

The image includes rclone 1.76.1 and runs as UID 1000. It expects
`rclone.conf` in `/config` and stores settings, bookmarks, and transfer history
in `/data`. Mount `/data` persistently, and use a separate data directory for
each server instance. Allow writes to the config mount if rclone needs to
refresh credentials.

### Publishing releases to Docker Hub

The GitHub Actions workflow publishes stable SemVer tags such as `v1.2.3` to
Docker Hub as `<namespace>/rcommander:v1.2.3`. For commits reachable from
`main`, it also publishes `:v1` and `:latest`; other tagged commits get only
their version-specific tag. Main releases also create a GitHub Release with
user-focused release notes, a compressed Docker image, a source archive,
and a CycloneDX SBOM. The GitHub Release is drafted before the Docker Hub push
and published only after the push succeeds.

After a main release, the Docker Hub page is replaced with the tagged
`README.md`, headed by a link to the GitHub repository. Edits made to the
overview on Docker Hub are overwritten.

The workflow can be manually dispatched from `main` to retry the latest stable
tag. It rejects older tags to avoid rebuilding an old release or moving the
Docker Hub aliases backwards.

To configure publishing:

1. Create the `rcommander` repository in your Docker Hub namespace.
2. In the GitHub repository's **Settings → Secrets and variables → Actions**,
   add the `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` secrets. Use a Docker Hub
   access token with **Read, Write, Delete** access, not your account password;
   updating the Docker Hub page needs more than Read & Write.
3. Add the `DOCKERHUB_IMAGE` repository variable with the value
   `<namespace>/rcommander` (for example, `your-user/rcommander`).
4. Push a stable version tag, for example `git tag v1.2.3 && git push origin
   v1.2.3`.

Release-note generation uses Copilot CLI through the workflow's `GITHUB_TOKEN`
and `copilot-requests: write` permission; no additional AI secret is required.
In this personal repository, usage is billed to the repository owner's Copilot
seat.

The image defaults to `HOST=0.0.0.0`, `PORT=8787`,
`RCLONE_CONFIG=/config/rclone.conf`, and `RCMD_DATA=/data`. Outside Docker, the
server defaults to `127.0.0.1:8787` and rclone's normal config discovery.
`HOST`, `PORT`, `RCLONE_CONFIG`, and `RCMD_DATA` are deployment settings, not
editable in the app.

## Authentication and network access

RCommander provides no login or per-user authorization. Anyone who can reach
the app can access every configured remote and change or delete data. On an
untrusted network, put an authentication proxy in front of it and protect the
entire origin, including every `/api` route. Do not expose a port or another
route that bypasses the proxy.

Set [allowed hosts](configuration.md#allowed-hosts) to the names you use to
reach the app. RCommander checks the `Host` header it receives, so a proxy must
pass on the one the browser sent. Some do not by default; nginx, for example,
needs `proxy_set_header Host $http_host;`. Configuring this is the operator's
responsibility.

Uploads are sent as one request per file, also for folders. A proxy must allow request bodies as
large as your files and should not buffer them; in nginx, set
`client_max_body_size 0;` and `proxy_request_buffering off;`. For downloads,
`proxy_buffering off;` keeps the proxy from storing files on disk.

For a containerized proxy, keep RCommander on a private network shared only
with that proxy. Do not publish a host port:

```sh
docker network create rcommander-private
docker run --rm --name rcommander \
  --network rcommander-private --network-alias rcommander \
  -v "$HOME/.config/rclone:/config" \
  -v rcommander-data:/data \
  rcommander:local
```

Attach the proxy to `rcommander-private` and forward authenticated requests to
`http://rcommander:8787`. Every user admitted by the proxy shares the same
configured remotes, permissions, settings, bookmarks, and job history. Use
separate instances when users need different access.

## Local filesystem remotes

The container runs from `/local`. With this rclone config:

```ini
[Local]
type = local
```

`Local:` opens `/local`, which is empty by default. Mount a host directory there
to browse it, for example:

```sh
-v /srv/photos:/local/photos:ro
```

Then browse `Local:photos`. Omit `:ro` and grant UID 1000 write access for a
writable destination. The working directory is not a filesystem sandbox;
absolute paths in other remote configurations can still access other paths.

See [configuration](configuration.md) for app settings and
[development](development.md) for running from source.
