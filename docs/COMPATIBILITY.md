# Coming from Postman

| Feature | Status |
|---|---|
| Collection v2.1 and environment import/export | Yes. File paths in form data are dropped on import. |
| OpenAPI 3 / Swagger 2 import | JSON only, first server, basic bodies |
| Pre-request and test scripts | Common `pm.*` calls, not the whole API |
| `pm.sendRequest`, `pm.setNextRequest` | Yes |
| Collection runner | Yes, no data files |
| Auth | Basic, Bearer, API key, OAuth 1, OAuth 2 (client credentials, password, PKCE), Digest, NTLM, AWS |
| OAuth 2 refresh tokens | Not yet |
| GraphQL | Query and variables, no schema browsing |
| WebSocket | Text messages, no custom headers |
| SSE | Yes, set `Accept: text/event-stream` |
| gRPC, MQTT, Socket.IO | Not yet |
| Mock servers, monitors, cloud workspaces | No |
