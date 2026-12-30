<img src="logo.svg" width="22" alt=""> Sausage Man is basically Postman, just tiny (about 350 KB on Windows), open source and no account. [Download](https://github.com/ahmadrz1379/sausage-man/releases/latest).

![Sausage Man sending a request](docs/demo.png)

## How it compares

| | Sausage Man | Postman | Bruno | Insomnia | Yaak | Transfuse |
|---|---|---|---|---|---|---|
| Windows size [1] | **360 KB** | 583 MB | 143 MB | 549 MB | 45 MB | 1.1 MB |
| Collections and environments without an account | yes | no | yes | yes | yes | yes |
| Open source | MIT | no | MIT | Apache 2.0 | MIT [2] | MIT |
| Scripts and tests | yes (common `pm.*`) | yes | yes | yes | no scripts | no |
| Run collections in CI | yes (needs Node) | yes | yes | yes | yes | not listed |
| MCP server for AI tools | yes (needs Node) | yes | yes | not listed | yes | yes |
| Plugins | yes | not checked | not checked | yes | yes | not listed |
| WebSocket with your headers | Windows | yes | yes | yes | yes | yes |
| gRPC | plugin + `grpcurl` | yes | yes | yes | yes | not listed |

[1] Sausage Man is the program itself. Bruno, Insomnia and Yaak are their Windows installers, Transfuse is its zip, Postman is the installed size as [measured by Transfuse](https://github.com/s-kris/transfuse#size-and-memory).
[2] Their builds need a paid license for work use.

Checked against each project's own pages on 30 December 2026. Open an issue if something is out of date.

**Pick something else if** you need gRPC streaming with a full editor, cloud team workspaces or monitors.

We are small because we use the webview and `curl` your system already has, so on Linux you need `webkit2gtk` installed.

## What you get

- Requests with params, headers and every body type: form data, urlencoded, raw, file and GraphQL
- Auth: Basic, Bearer, API key, OAuth 1 and 2 (PKCE browser sign in, tokens renewed for you), Digest, NTLM, AWS
- Collections, folders, environments, variables, history and Ctrl+K search
- Pre-request and test scripts with the common `pm.*` calls, plus a collection runner
- WebSocket and server-sent events
- Import from Postman, OpenAPI (JSON) and cURL, export back to Postman
- Code snippets, cookies, proxy, client certificates, dark and light theme
- Teams without a cloud: sync a collection to a folder and share it with Git
- [Command line runner, mock server and MCP server](docs/CLI.md)

Your stuff stays on your machine unless you share a folder yourself. No cloud, no telemetry.

Coming from Bruno? Export your collection as a Postman collection and import it.

## Plugins

The app stays small, extras are single `.js` files you add from **Tools > Plugins**: Go, PHP, C# and Java snippets, HAR and Insomnia import, JSON tree and compare, load test, CSV/JSON data runner, GraphQL schema browser, gRPC.

Grab them from [`plugins/`](plugins), or [write your own](docs/PLUGINS.md).

## Share with your team

Right click a collection, **Sync to folder**, and commit that folder. Teammates use **Import > Open folder**. After a `git pull` the app reads the changes when you come back to it. [Details](docs/TEAMS.md).

## Install

| System | What to do | Needs |
|---|---|---|
| Windows | run `sausage-man.exe` | WebView2 (already on most machines) |
| macOS | unpack, then right click > Open the first time, it's not signed | Apple Silicon |
| Linux | unpack and run | `curl`, `webkit2gtk` 4.1 |

To build it yourself run `build.ps1` on Windows or `build.sh` on Mac and Linux.

## More

[What carries over from Postman](docs/COMPATIBILITY.md), [where your data lives](docs/SECURITY.md) and the [changelog](CHANGELOG.md).
