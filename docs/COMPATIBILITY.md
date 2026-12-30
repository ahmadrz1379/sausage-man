# Coming from Postman

| Feature | Status |
|---|---|
| Collection v2.1 and environment import/export | Yes. File paths in form data are dropped on import. |
| OpenAPI 3 / Swagger 2 import | JSON only, first server, basic bodies |
| Pre-request and test scripts | Common `pm.*` calls, not the whole API |
| `pm.sendRequest`, `pm.setNextRequest` | Yes |
| Collection runner | Yes, data files through the data runner plugin |
| Newman | `node cli/run.mjs`, see [CLI](CLI.md) |
| Auth | Basic, Bearer, API key, OAuth 1, OAuth 2 (client credentials, password, PKCE), Digest, NTLM, AWS |
| OAuth 2 token renewal | Yes, when the server says when the token expires |
| GraphQL | Query and variables, no schema browsing |
| WebSocket | Text messages, no custom headers |
| SSE | Yes, set `Accept: text/event-stream` |
| gRPC, MQTT, Socket.IO | Not yet |
| Mock servers, monitors, cloud workspaces | No |
