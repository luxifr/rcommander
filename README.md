# RCommander

A two-pane web client for [rclone](https://rclone.org/), built on [Evangelion
UI](https://www.ff.bio/ui/evangelion).

[![CI](https://github.com/luxifr/rcommander/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/luxifr/rcommander/actions/workflows/ci.yml)
[![Publish Docker image](https://github.com/luxifr/rcommander/actions/workflows/publish-image.yml/badge.svg)](https://github.com/luxifr/rcommander/actions/workflows/publish-image.yml)

<p>
  <img src="docs/images/desktop.png" width="75%" alt="Desktop: two panes side by side with three marked files and a folder copy in progress below">
  <img src="docs/images/mobile.png" width="21.6%" alt="Phone: one pane with two marked items and the same copy in progress">
</p>

## Run with Docker

```sh
docker run --rm \
  -p 127.0.0.1:8787:8787 \
  -v "$HOME/.config/rclone:/config" \
  -v ./rcommander-data:/data \
  luxifr/rcommander
```

The mounted directory must contain your `rclone.conf`. Open
<http://127.0.0.1:8787>.

**RCommander does not provide authentication.** Anyone who can reach it can
access every configured remote and change or delete data. Do not run it on an
untrusted network without putting your own authentication proxy in front of it.
The proxy must protect the entire app, including all `/api` routes, with no way
to bypass it.

Also set [allowed hosts](docs/configuration.md#allowed-hosts), which keeps other
websites from reaching the app through your browser. The app warns until you do.

## Using the app

Browse remotes in either pane, select files or folders, and choose a copy or
move destination. Files and folders can be uploaded from your device, and single
files downloaded to it. Review the preflight summary before confirming. On small
screens, the two panes are tabs. Transfer progress and history are available in
the app; its Help panel explains the controls and shortcuts.

## Feature Requests / Bug Reports

Feel free to open issues for bug reports and feature requests.

## More information

- [Using RCommander](docs/usage.md)
- [Deployment](docs/deployment.md)
- [Configuration](docs/configuration.md)
- [Development and tests](docs/development.md)
- [Third-party notices](THIRD-PARTY-NOTICES.md)

## License

RCommander's original code is licensed under the MIT License; see
[LICENSE](LICENSE).  Third-party components retain their respective licenses;
see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
