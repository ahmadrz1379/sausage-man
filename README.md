<img src="logo.svg" width="22" alt=""> Sausage Man is basically Postman, just tiny (about 350 KB on Windows), open source and no account. [Download](https://github.com/ahmadrz1379/sausage-man/releases/latest).

![Sausage Man sending a request](docs/demo.png)

## What you get

- Requests with params, headers and every body type: form data, urlencoded, raw, file and GraphQL
- Auth: Basic, Bearer, API key, OAuth 1 and 2 (browser sign in with PKCE too), Digest, NTLM, AWS
- Collections, folders, environments, variables, history and Ctrl+K search
- Pre-request and test scripts with the common `pm.*` calls, plus a collection runner
- WebSocket and server-sent events
- Import from Postman, OpenAPI (JSON) and cURL, export back to Postman
- Code snippets, cookies, proxy, client certificates, dark and light theme

Your stuff stays on your machine. No cloud, no telemetry.

## Size

| Download | Sausage Man | [Transfuse](https://github.com/s-kris/transfuse) 0.11.0 |
|---|---|---|
| Windows | **360 KB** | 1.1 MB |
| macOS | **280 KB** | 1.0 MB |
| Linux | **60 KB** | 3.9 MB |

On Windows that is 360 KB on disk against 2.1 MB for Transfuse and 583 MB for Postman. We are small because we use the webview and `curl` your system already has, so on Linux you need `webkit2gtk` installed.

## Next to Transfuse

| | Sausage Man | Transfuse |
|---|---|---|
| Pre-request and test scripts | yes | no |
| GraphQL body and server-sent events | yes | not listed |
| OpenAPI import | yes (JSON) | not listed |
| Export back to Postman | yes | not listed |
| Code snippets | cURL, JavaScript, Python, more by plugin | cURL |
| Plugins | yes | not listed |
| Goes online on its own | never | daily update check, can be turned off |
| Bruno import | no | yes |
| Requests as plain files for Git | no | yes |
| MCP server for AI tools | no | yes |
| WebSocket with custom headers, OAuth token renewal | no | yes |

Checked against their README on 30 December 2026. Open an issue if something is out of date.

## Plugins

The app stays small, extras are single `.js` files you add from **Tools > Plugins**: Go, PHP, C# and Java snippets, HAR and Insomnia import, JSON tree and compare, load test, CSV/JSON data runner, GraphQL schema browser.

Grab them from [`plugins/`](plugins), or [write your own](docs/PLUGINS.md).

## Install

| System | What to do | Needs |
|---|---|---|
| Windows | run `sausage-man.exe` | WebView2 (already on most machines) |
| macOS | unpack, then right click > Open the first time, it's not signed | Apple Silicon |
| Linux | unpack and run | `curl`, `webkit2gtk` 4.1 |

To build it yourself run `build.ps1` on Windows or `build.sh` on Mac and Linux.

## Good to know

It is not all of Postman: no team workspaces, mock servers, monitors or gRPC. See [what carries over](docs/COMPATIBILITY.md), [where your data lives](docs/SECURITY.md) and the [changelog](CHANGELOG.md).
