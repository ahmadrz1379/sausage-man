# Plugins

Open **Tools > Plugins**, add a `.js` file, done. A plugin has the same rights as the app: it can read your requests and tokens, send them anywhere and write files you pick. Install only what you trust.

| File | Adds |
|---|---|
| `codegen.js` | Go, PHP, C#, Java snippets |
| `importers.js` | HAR and Insomnia v4 import |
| `json-tools.js` | JSON tree and compare response tabs |
| `load-test.js` | Load test with median and p95 latency |
| `data-runner.js` | Run a collection per CSV/JSON row, JUnit report |
| `graphql-schema.js` | Browse a GraphQL schema |

## Writing one

The file is run once with `SM` in scope:

```js
SM.addTool('Say hello', () => SM.ask('hello ' + SM.current().req.url));
SM.addResponseTab('Length', res => SM.h('div', { textContent: res.body.length }));
SM.addCodeLanguage('HTTPie', p => `http ${p.method} ${p.url}`);
SM.addImporter('Mine', json => null); // return a collection, or null if the file is not yours
```

Also on `SM`: `h`, `btn`, `modal`, `ask`, `download`, `row`, `newRequest`, `uid`, `state`, `current`, `scopes`, `prepare`, `transport`, `execute`, `resolveVars`, `prettyJson`, `utf8`, `render`.
