# Changelog

## 0.5.0

- Sync a collection to a folder, one file per request, for Git.
- WebSocket sends your headers and auth (Windows).
- Save replies as examples and serve them with the mock server.
- gRPC plugin, uses grpcurl.

## 0.4.0

- Command line runner for CI with JUnit report.
- MCP server for AI tools.
- Expired OAuth 2.0 tokens are renewed before sending.

## 0.3.0

- Plugins: Tools > Plugins adds `.js` files.
- Plugins for more code languages, HAR and Insomnia import, JSON tree and compare, load test, data runner, GraphQL schema.

## 0.2.0

- Data file is encrypted for your Windows user. Versions before 0.2.0 can't read it (they keep a copy as `data.json.bak` and start empty).
- Cancel a running request.
- Send and download: write the reply body straight to a file.
- Ctrl+K to search saved requests.
- OAuth 2.0 browser sign in with PKCE.
- WebSocket subprotocols through the `Sec-WebSocket-Protocol` header.
- cURL import tells you which options it skipped.
- JavaScript and Python snippets include files and binary bodies.

## 0.1.3

- Closing the window with requests in flight exits cleanly.
- Replies over 10 MB say they were cut.
- Imported collections with scripts show a warning.
