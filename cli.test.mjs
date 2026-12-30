// Checks for the command line runner and the MCP server. Run: node cli.test.mjs
import assert from 'node:assert';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const server = http.createServer((req, res) => {
  res.writeHead(req.url === '/missing' ? 404 : 200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ url: req.url, auth: req.headers.authorization || '', trace: req.headers['x-trace'] || '' }));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));

const dir = mkdtempSync(join(tmpdir(), 'sausage-cli-'));
const file = (name, json) => { writeFileSync(join(dir, name), JSON.stringify(json)); return join(dir, name); };
const script = (listen, ...exec) => ({ listen, script: { exec } });
const request = (name, url, event) => ({ name, event, request: { method: 'GET', url: { raw: url } } });
const collection = file('c.json', {
  info: { name: 'T' }, auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}' }] },
  item: [
    request('login', '{{base}}/login', [
      script('prerequest', "pm.request.headers.add({ key: 'X-Trace', value: 'yes' })"),
      script('test', "pm.test('auth and header', () => { pm.expect(pm.response.json().auth).to.equal('Bearer s3'); pm.expect(pm.response.json().trace).to.equal('yes') })",
        "const extra = await pm.sendRequest(pm.variables.get('base') + '/extra')", "pm.environment.set('seen', extra.json().url)")]),
    { name: 'folder', item: [request('next', '{{base}}{{seen}}', [script('test', "pm.test('chained', () => pm.expect(pm.response.json().url).to.equal('/extra'))")])] },
  ],
});
const env = file('e.json', { name: 'E', values: [{ key: 'base', value: `http://127.0.0.1:${server.address().port}` }, { key: 'token', value: 's3' }] });
const bad = file('bad.json', { info: { name: 'B' }, item: [request('gone', `http://127.0.0.1:${server.address().port}/missing`)] });

const node = (args, input = '') => new Promise(resolve => {
  const child = spawn(process.execPath, args);
  let out = '';
  child.stdout.on('data', d => out += d);
  child.stderr.on('data', d => out += d);
  child.on('close', code => resolve({ code, out }));
  child.stdin.end(input);
});

const report = join(dir, 'r.xml');
let r = await node(['cli/run.mjs', collection, '-e', env, '--junit', report]);
assert(r.code === 0 && r.out.includes('2 requests, 0 failed') && r.out.includes('folder/next'), r.out);
assert(readFileSync(report, 'utf8').includes('failures="0"'));
r = await node(['cli/run.mjs', bad]);
assert(r.code === 1 && r.out.includes('status 404'), r.out);

const messages = [
  { id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
  { method: 'notifications/initialized' },
  { id: 2, method: 'tools/call', params: { name: 'list_requests' } },
  { id: 3, method: 'tools/call', params: { name: 'run_request', arguments: { name: 'login' } } },
];
r = await node(['cli/mcp.mjs', collection, env], messages.map(m => JSON.stringify({ jsonrpc: '2.0', ...m })).join('\n') + '\n');
const replies = r.out.trim().split('\n').map(JSON.parse);
assert.strictEqual(replies.length, 3, r.out);
assert(replies[1].result.content[0].text.includes('GET folder/next'), r.out);
assert.strictEqual(JSON.parse(replies[2].result.content[0].text).status, 200, r.out);

// mock server: the saved examples of a collection
const examples = file('mock.json', { info: { name: 'M' }, item: [{ name: 'user', request: { method: 'GET', url: { raw: '{{base}}/users/:id' } },
  response: [{ code: 201, header: [{ key: 'X-Mock', value: 'yes' }], body: 'any user' }] }] });
const mock = spawn(process.execPath, ['cli/mock.mjs', examples, '-p', '0']);
const address = await new Promise(resolve => mock.stdout.on('data', d => resolve(String(d).match(/http:\S+/)[0])));
const hit = await fetch(address + '/users/7?x=1');
assert.deepStrictEqual([hit.status, hit.headers.get('x-mock'), await hit.text()], [201, 'yes', 'any user']);
assert.strictEqual((await fetch(address + '/users')).status, 404);
mock.kill();

server.close();
console.log('cli checks passed');
