# Plugins

A plugin is one `.js` file that adds to Sausage Man without making the app itself bigger.

A plugin has the same rights as the app: it can read your requests and tokens, send them anywhere and write files you pick. Install only what you trust.

## Installing

**Tools > Plugins…**, pick the files, confirm. They load on every start. Adding a file with the same name replaces the old one. **Remove** takes it out.

## Bundled plugins

Download them from the release page or take them from [`plugins/`](../plugins).

| File | Adds |
|---|---|
| `codegen.js` | Go, PHP, C#, Java snippets |
| `importers.js` | HAR and Insomnia v4 import |
| `json-tools.js` | JSON tree and compare response tabs |
| `load-test.js` | Load test with median and p95 latency |
| `data-runner.js` | Run a collection per CSV/JSON row, JUnit report |
| `graphql-schema.js` | Browse a GraphQL schema |
| `grpc.js` | gRPC calls through [grpcurl](https://github.com/fullstorydev/grpcurl) |

# Writing your own

The file is plain JavaScript, run once when it loads, with one variable in scope: `SM`. There is no build step, no `import` and no `require`, so keep everything in the one file. Loading it only registers things; do the work inside the functions you register.

There are four things to register. Give each a name no other plugin or built-in tab uses.

## A tool in the Tools menu

```js
SM.addTool('Count headers', async () => {
  const { response } = SM.current();
  if (!response) return SM.ask('Send a request first');
  SM.modal('Headers', SM.h('pre', { textContent: response.headers.length + ' headers' }));
});
```

The function may be `async`. If it throws, the message is shown to the user.

## A response tab

```js
SM.addResponseTab('Timing', res => SM.h('div', { textContent: `${res.code} ${res.status}, ${res.time} ms, ${res.size} bytes` }));
```

It gets the response and returns a DOM element right away (not a promise). It is called again on every redraw.

## A language in the Code dialog

```js
SM.addCodeLanguage('HTTPie', p => ['http', p.method, `'${p.url}'`, ...p.headers.map(([k, v]) => `'${k}:${v}'`)].join(' '));
```

It gets a prepared request (variables and auth already applied) and returns a string.

## An importer

```js
SM.addImporter('URL list', json => {
  if (!Array.isArray(json.urls)) return null;
  return {
    id: SM.uid(), name: 'URL list', auth: { type: 'none' }, vars: [],
    items: json.urls.map(url => ({ id: SM.uid(), name: url, req: { ...SM.newRequest(), url } })),
  };
});
```

It gets the parsed JSON of an imported file or pasted text. Return a collection, or `null` when the file is not yours. Only JSON reaches importers.

A folder inside a collection has the same shape as the collection. A request is `{ id, name, req }`.

# Reference

## Data

**Request** (`SM.newRequest()` gives an empty one):

| Field | Value |
|---|---|
| `method`, `url` | strings, `{{variables}}` allowed |
| `params`, `headers`, `form`, `urlencoded` | lists of rows: `SM.row(key, value)` |
| `auth` | `{ type: 'inherit' }`, `{ type: 'none' }`, `{ type: 'bearer', token }`, ... |
| `bodyType` | `none`, `raw`, `urlencoded`, `form-data`, `binary`, `graphql` |
| `raw`, `rawType` | body text and `JSON`, `XML`, `HTML`, `JavaScript` or `Text` |
| `gqlQuery`, `gqlVars` | GraphQL query and variables (JSON text) |
| `pre`, `test` | script source |
| `settings` | `redirect`, `verify`, `timeout` (seconds), `proxy`, `cert`, `key` |

**Prepared request**: `method`, `url`, `headers` (list of `[name, value]`), `data` (body string or `null`), `form`, `binary` (file path or `''`), `settings`.

**Response**: `code`, `status`, `time` (ms), `size` (bytes), `headers` (list of `[name, value]`), `cookies`, `body`, `cut` (true when over 10 MB).

`body` is decoded text in `SM.current().response`, response tabs and `SM.execute`. `SM.transport` returns raw bytes as a string; decode it with `SM.utf8(reply.body)`.

## Sending requests

```js
SM.addTool('Ping this URL', async () => {
  const { req, ref } = SM.current();
  const { flat, auth } = SM.scopes(ref);
  const reply = await SM.transport(SM.prepare(req, flat, auth), false);
  SM.ask(`${reply.code} in ${reply.time} ms`);
});
```

- `SM.transport(prepared, useCookies)` sends and nothing else: no scripts, no history.
- `SM.execute(req, ref)` runs the request like Send does, with scripts, and returns `{ response, tests, logs }`.

## Everything on `SM`

| Name | Does |
|---|---|
| `current()` | `{ req, ref, response }` of the open tab. `response` is empty before the first send. |
| `state()` | All saved data: `collections`, `environments`, `globals`, `history`, `tabs`. |
| `scopes(ref)` | `{ flat, auth, env, folders }`: variables and inherited auth for a request |
| `resolveVars(text, flat)` | Fills `{{variables}}` |
| `prepare(req, flat, auth)` | Builds a prepared request |
| `transport`, `execute` | Send it |
| `utf8(bytes)`, `prettyJson(text)` | Decode and indent |
| `newRequest()`, `row(k, v)`, `uid()` | Make data |
| `h(tag, props, ...children)` | Make a DOM element |
| `btn(text, onClick, props)` | Make a button |
| `modal(title, ...elements)` | Open a dialog |
| `ask(message, value)` | Ask the user. With `value` it shows a text box and resolves to the text, `null` on cancel. |
| `download(name, text)` | Save a file, the user picks where |
| `grpcurl(args, input)` | Run grpcurl, resolves to `{ out, err }` |
| `pickFile()` | Ask for a file, resolves to its path |
| `render()` | Redraw after you changed `state()` |

A change to `state()` is written to disk the next time the app saves, for example after the next send or edit.

## Looks

Use the app's classes so a plugin matches both themes: `bar` (row), `grow`, `mono`, `dim`, `ok`, `bad`, `kids` (indent), `primary` (main button).

Put text in `textContent`, not `innerHTML`. Replies and imported files are untrusted.

## Debugging

A plugin that fails to load is named in a message with its error. Edit the file and add it again; there is no need to restart.

## Sharing

Open a pull request that adds your file to `plugins/`, with one comment line at the top saying what it does.
