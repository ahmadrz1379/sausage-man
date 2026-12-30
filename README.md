<img src="logo.svg" width="22" alt=""> Sausage Man is basically Postman, just tiny (under 450 KB on Windows), open source and no account. [Download](https://github.com/ahmadrz1379/sausage-man/releases/latest).

![Sausage Man sending a request](docs/demo.png)

- [Why](#why)
- [How it compares](#how-it-compares)
- [Install](#install)
- [First request](#first-request)
- [Features](#features)
- [Share with your team](#share-with-your-team)
- [Command line, mock server, MCP](#command-line-mock-server-mcp)
- [Plugins](#plugins)
- [Your data](#your-data)
- [Limits](#limits)
- [Build it yourself](#build-it-yourself)

## Why

API clients grew into huge apps that want an account before you can save a request. This one is a single small program. It draws its window with the webview your system already has and sends requests with the system `curl`, so there is very little left to ship. No account, no cloud, no telemetry.

## How it compares

| | Sausage Man | Postman | Bruno | Insomnia | Yaak | Transfuse |
|---|---|---|---|---|---|---|
| Windows size [1] | **under 450 KB** | 583 MB | 143 MB | 549 MB | 45 MB | 1.1 MB |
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

## Install

Get a file from [Releases](https://github.com/ahmadrz1379/sausage-man/releases/latest). There is no installer.

| System | File | What to do | Needs |
|---|---|---|---|
| Windows 10/11 | `sausage-man.exe` | run it, if SmartScreen stops you choose More info > Run anyway | WebView2, already on most machines |
| macOS (Apple Silicon) | `SausageMan-macos.tar.gz` | unpack, right click > Open the first time | nothing |
| Linux x64 | `sausage-man-linux-x64.tar.gz` | unpack and run | `curl`, `webkit2gtk` 4.1 |

The builds are not signed, that is why your system asks. `SHA256SUMS` in the release lets you check what you downloaded.

## First request

1. Click **New**, pick a method and type an address, such as `https://api.github.com/repos/ahmadrz1379/sausage-man`.
2. Press **Send** (Ctrl+Enter, Cmd+Enter on a Mac).
3. Press Ctrl+S to keep it in a collection.

Already use Postman? Click **Import** and drop your collection and environment JSON. From Bruno, export as a Postman collection first. You can also paste a `curl` command.

## Features

### Requests

- Query params and headers as tables, with rows you can switch off
- Body: form data with files, urlencoded, raw (JSON, XML, HTML, JavaScript, text), binary file and GraphQL with variables
- Per request: follow redirects, verify SSL, timeout, proxy, client certificate and key
- Cancel a running request, or **Send and download** straight to a file
- Cookies are kept between requests, one click clears them

### Responses

- Status, time and size, pretty printed JSON, raw view and HTML preview
- Search in the body, headers, cookies, test results and script console
- Copy, save to file, or save as an example for the mock server
- Replies up to 10 MB are kept in the app, larger ones say they were cut

### Sign in

Basic, Bearer, API key (header or query), OAuth 1.0, OAuth 2.0, Digest, NTLM and AWS Signature. A folder or collection can set auth for everything inside it.

OAuth 2.0 gets tokens with client credentials, password, or in your browser with PKCE. For the browser one, register `http://127.0.0.1:8765/callback` as the redirect URL. Expired tokens are renewed before sending.

### Organize

- Collections and folders, with their own auth, variables and scripts
- Environments and globals, used as `{{name}}`, plus `{{$guid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}` and `{{$randomInt}}`
- History, tabs and search with Ctrl+K
- Generate Markdown docs from a collection
- Code snippets in cURL, JavaScript and Python
- Dark and light theme

### Scripts and tests

The common `pm.*` calls from Postman work, so most scripts run as they are:

```js
pm.test("status is 200", () => pm.response.to.have.status(200));
pm.environment.set("token", pm.response.json().token);
```

**Run** on a collection or folder sends everything in order, as many rounds as you like, and shows what failed.

### Live connections

WebSocket (`ws://`, `wss://`) and server-sent events (add `Accept: text/event-stream`). Custom headers and auth on a WebSocket work on Windows.

### Import and export

Postman v2.1 collections and environments, OpenAPI 3 / Swagger 2 (JSON) and cURL come in. Collections and environments go back out as Postman files.

### Shortcuts

| Keys | Does |
|---|---|
| Ctrl+Enter | Send |
| Ctrl+S | Save |
| Ctrl+K | Search requests |
| Ctrl+T | New tab |
| Ctrl+W | Close tab |

On a Mac use Cmd.

## Share with your team

Right click a collection, **Sync to folder**, and commit that folder. Teammates use **Import > Open folder**. Every request is its own file, so diffs and reviews are readable, and after a `git pull` the app reads the changes when you come back to it.

Passwords and tokens are left out of the files by field name. That is a guess, so look at the diff before you push. [How it works](docs/TEAMS.md).

## Command line, mock server, MCP

These are small Node scripts in [`cli/`](cli), clone the repository to use them (Node 18.11 or newer). They read an exported collection.

```sh
node cli/run.mjs collection.json -e environment.json --junit report.xml
node cli/mock.mjs collection.json -p 8080
node cli/mcp.mjs collection.json environment.json
```

- `run.mjs` runs a collection in CI and exits with 1 when something fails
- `mock.mjs` answers with your saved examples
- `mcp.mjs` lets an AI tool list and send your requests

[Details](docs/CLI.md).

## Plugins

The app stays small, extras are single `.js` files. Download them from the release or [`plugins/`](plugins), then **Tools > Plugins**.

| Plugin | Adds |
|---|---|
| `codegen.js` | Go, PHP, C# and Java snippets |
| `importers.js` | HAR and Insomnia import |
| `json-tools.js` | JSON tree and compare two replies |
| `load-test.js` | Load test with median and p95 |
| `data-runner.js` | Run a collection per CSV/JSON row, JUnit report |
| `graphql-schema.js` | Browse a GraphQL schema |
| `grpc.js` | gRPC calls, needs [`grpcurl`](https://github.com/fullstorydev/grpcurl) |

A plugin can do anything the app can, so only add ones you trust. [Write your own](docs/PLUGINS.md), it takes a few lines.

## Your data

Everything stays in one folder on your machine:

| System | Folder |
|---|---|
| Windows | `%APPDATA%\SausageMan` |
| macOS | `~/Library/Application Support/SausageMan` |
| Linux | `~/.local/share/SausageMan` |

On Windows the data file is encrypted for your user. On macOS and Linux it is not, only your user can read the folder. Cookies are plain text everywhere. [More on security](docs/SECURITY.md).

## Limits

Pick something else if you need:

- cloud workspaces, monitors or hosted mock servers
- gRPC client streaming with a full editor, MQTT or Socket.IO
- the whole `pm.*` API or external script libraries
- signed installers, or an Intel Mac or ARM build

See [what carries over from Postman](docs/COMPATIBILITY.md). The macOS and Linux builds are compiled and smoke tested in CI but have had much less hands-on use than Windows. Found a problem? Open an issue.

## Build it yourself

The build needs the [webview](https://github.com/webview/webview) library in `deps/`. From the repository root, on Windows with the Visual Studio C++ build tools:

```powershell
mkdir deps\webview
curl.exe -L -o deps\webview.tar.gz https://github.com/webview/webview/archive/f244320ab0d82fdab98a094e02996fc26d0ffd0c.tar.gz
tar -xzf deps\webview.tar.gz -C deps\webview
ren deps\webview\webview-f244320ab0d82fdab98a094e02996fc26d0ffd0c webview-master
curl.exe -L -o deps\webview2.zip https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.4443.33
Expand-Archive deps\webview2.zip deps\webview2
.\build.ps1
```

On macOS (Xcode command line tools) or Linux (`g++`, `xxd`, `libgtk-3-dev`, `libwebkit2gtk-4.1-dev`):

```sh
mkdir -p deps/webview
curl -L https://github.com/webview/webview/archive/f244320ab0d82fdab98a094e02996fc26d0ffd0c.tar.gz | tar -xz -C deps/webview
mv deps/webview/webview-f244320ab0d82fdab98a094e02996fc26d0ffd0c deps/webview/webview-master
./build.sh
```

The result is in `build/`. Tests: `node core.test.mjs` and `node cli.test.mjs`, `node smoke.mjs` after a test build, and `node test.mjs` drives the whole app on Windows.

## License

[MIT](LICENSE).
