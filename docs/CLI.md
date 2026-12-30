# Command line, mock server and MCP

They need Node 18.11 or newer, `curl` and a copy of this repository. All read a collection you exported from the app or from Postman.

## Run a collection

```sh
node cli/run.mjs collection.json -e environment.json --junit report.xml --bail
```

Requests run in order with their folder and request scripts, so values set by one are there for the next. A request fails when a test fails, or with no tests when the status is 400 or higher. The exit code is 1 if anything failed, so CI stops.

File paths in form data are not part of an export, and OAuth 2.0 tokens are used as they are.

## Mock server

In the app, send a request and click **Save as example** on the reply, then export the collection. Examples saved in Postman work too.

```sh
node cli/mock.mjs collection.json -p 8080
```

It answers on `127.0.0.1` only, matching method and path. `:id` and `{{variables}}` in a path match anything.

## MCP server

Lets an AI tool list and send the requests of one collection.

```sh
claude mcp add sausage-man -- node /path/to/sausage-man/cli/mcp.mjs /path/to/collection.json /path/to/environment.json
```

It offers `list_requests` and `run_request`. A request is really sent, so a saved `DELETE` deletes. The AI tool sees the reply body, including any secrets the server puts in it.

## Trust

In the app, scripts run in a Web Worker. Here they run in a Node `vm` context, which is not a security boundary. Only run collections you trust.
