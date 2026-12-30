#!/usr/bin/env node
// Serves the saved example responses of a collection: node cli/mock.mjs collection.json [-p 8080]
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: 'string', short: 'p', default: '8080' } } });
if (positionals.length !== 1) {
  console.error('usage: node cli/mock.mjs collection.json [-p port]');
  process.exit(2);
}

// {{base}}/users/:id?x=1 -> ['users', null], where null matches any segment
const segments = url => String(url).replace(/^(\{\{[^}]*\}\}|[a-z]+:\/\/[^/]*|[^/]*)/i, '').split(/[?#]/)[0]
  .split('/').filter(Boolean).map(s => s.startsWith(':') || s.includes('{{') ? null : s);

const routes = [];
const walk = item => {
  item.item?.forEach(walk);
  for (const example of item.response || []) {
    const request = example.originalRequest || item.request;
    const url = request.url?.raw ?? request.url;
    routes.push({ method: request.method || 'GET', path: segments(url), example });
  }
};
walk(JSON.parse(readFileSync(positionals[0], 'utf8')));

const skip = ['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'set-cookie'];
http.createServer((req, res) => {
  const path = req.url.split('?')[0].split('/').filter(Boolean);
  const matches = routes.filter(r => r.method === req.method && r.path.length === path.length && r.path.every((s, i) => s === null || s === path[i]));
  // a fixed segment beats a wildcard
  const found = matches.sort((a, b) => a.path.filter(s => s === null).length - b.path.filter(s => s === null).length)[0];
  if (!found) return res.writeHead(404, { 'content-type': 'text/plain' }).end('No example for this request');
  for (const h of found.example.header || []) if (!skip.includes(h.key.toLowerCase())) res.setHeader(h.key, h.value);
  res.writeHead(found.example.code || 200).end(found.example.body || '');
}).listen(Number(values.port), '127.0.0.1', function () {
  console.log(`${routes.length} examples on http://127.0.0.1:${this.address().port}`);
});
