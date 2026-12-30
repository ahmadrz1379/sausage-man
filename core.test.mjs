// Unit checks for src/core.js. Run: node core.test.mjs
import assert from 'node:assert';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHash, createHmac } from 'node:crypto';

const module_ = { exports: {} };
new Function('module', readFileSync(new URL('./src/core.js', import.meta.url), 'utf8'))(module_);
const c = module_.exports;

assert.strictEqual(c.resolveVars('{{a}}/{{missing}}', { a: '{{b}}', b: '1' }), '1/{{missing}}');
assert.strictEqual(c.resolveVars('{{a}}', { a: '{{a}}' }), '{{a}}');
assert.strictEqual(c.mergeVars([c.row('x', '1')], [c.row('x', '2')], [c.row('x', '3', { on: false })]).x, '2');

const params = c.parseParams('http://h/p?a=1&b&c=x=y#f');
assert.deepStrictEqual(params.map(p => [p.k, p.v]), [['a', '1'], ['b', ''], ['c', 'x=y']]);
assert.strictEqual(c.buildUrl('http://h/p?old=1#f', [c.row('q', 'a&b')]), 'http://h/p?q=a%26b#f');

assert.strictEqual(c.prettyJson('{"id":12345678901234567890,"s":"a,{b}","e":[]}'),
  '{\n  "id": 12345678901234567890,\n  "s": "a,{b}",\n  "e": []\n}');
assert.strictEqual(c.prettyJson('<html>'), '<html>');

const req = c.newRequest();
Object.assign(req, { method: 'POST', url: '{{host}}/a b', bodyType: 'urlencoded', urlencoded: [c.row('n', 'D U&')],
  auth: { type: 'inherit' } });
const p = c.prepare(req, { host: 'x.test' }, { type: 'bearer', token: 'T' });
assert.strictEqual(p.url, 'http://x.test/a%20b');
assert.strictEqual(p.data, 'n=D%20U%26');
assert.deepStrictEqual(p.headers, [['Authorization', 'Bearer T'], ['Content-Type', 'application/x-www-form-urlencoded']]);

const form = c.newRequest();
Object.assign(form, { url: 'h', bodyType: 'form-data', form: [c.row('t', '@C:\\secret'), c.row('f', 'C:\\a"b.txt', { type: 'file' })] });
const config = c.curlConfig(c.prepare(form, {}), '');
assert(config.includes('form-string = "t=@C:\\\\secret"'), config);
assert(config.includes('form = "f=@\\"C:'), config);
assert.throws(() => c.curlConfig({ ...p, headers: [['@file', '']] }, ''), /@/);

const reply = c.parseReply('HTTP/1.1 302 Found\r\nSet-Cookie: s=1; Path=/\r\n\r\nHTTP/1.1 200 OK\r\nA: b:c\r\n\r\nhi',
  '\nMETA 200 0.012 2');
assert.deepStrictEqual([reply.code, reply.status, reply.body, reply.headers, reply.cookies[0].name],
  [200, 'OK', 'hi', [['A', 'b:c']], 's']);
assert.throws(() => c.parseReply('', 'curl: (7) refused\nMETA 000 0 0'), /refused/);

const curl = c.fromCurl(`curl 'http://h/x?a=1' \\\n -H 'Content-Type: application/json' -d $'{"a":"it\\'s"}' -u u:p:q -k`);
assert.deepStrictEqual([curl.method, curl.url, curl.raw, curl.rawType, curl.auth.password, curl.settings.verify],
  ['POST', 'http://h/x?a=1', `{"a":"it's"}`, 'JSON', 'p:q', false]);
assert.strictEqual(c.fromCurl('curl -F "f=@/etc/passwd" h').form[0].v, '');

for (const lang of ['cURL', 'JavaScript', 'Python']) assert(c.codeSnippet(lang, p).includes('x.test'));

const collection = c.importPostman({ info: { name: 'API' }, variable: [{ key: 'host', value: 'h' }], item: [
  { name: 'folder', item: [{ name: 'r', event: [{ listen: 'test', script: { exec: ['a', 'b'] } }], request: {
    method: 'POST', url: { raw: '{{host}}/u', query: [{ key: 'z', value: '1', disabled: true }] },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: 'k' }] },
    body: { mode: 'formdata', formdata: [{ key: 'f', type: 'file', src: '/etc/passwd' }] } } }] }] }).collection;
const r = collection.items[0].items[0].req;
assert.deepStrictEqual([r.method, r.test, r.auth.token, r.form[0].v, r.params[0].on], ['POST', 'a\nb', 'k', '', false]);
const again = c.importPostman(c.exportCollection(collection)).collection;
assert.deepStrictEqual(again.items[0].items[0].req, r);
assert.throws(() => c.importPostman({}), /Postman/);
// OAuth 1.0a example from the specification
const o1 = c.newRequest();
Object.assign(o1, { url: 'http://photos.example.net/photos?file=vacation.jpg&size=original', auth: { type: 'oauth1',
  consumerKey: 'dpf43f3p2l4k3l03', consumerSecret: 'kd94hf93k423kf44', token: 'nnch734d00sl2jdk',
  tokenSecret: 'pfkkdhi9sl3r4s00', nonce: 'kllo9940pd9333jh', timestamp: '1191242096' } });
assert(c.prepare(o1, {}).headers[0][1].includes('oauth_signature="tR3%2BTy81lMeYAr%2FFid0kMTYa%2FWM%3D"'));
for (const [key, message] of [['k', ''], ['x'.repeat(100), 'héllo'.repeat(50)]])
  assert.strictEqual(c.hmacSha1(key, message), createHmac('sha1', key).update(message).digest('base64'));

const api = c.importPostman({ openapi: '3.0.0', info: { title: 'Shop' }, servers: [{ url: 'https://api.test/v1/' }],
  components: { schemas: { User: { type: 'object', properties: { name: { type: 'string', example: 'Ann' }, friend: { $ref: '#/components/schemas/User' } } } } },
  paths: { '/users/{id}': { parameters: [{ name: 'id', in: 'path', required: true }], post: { tags: ['users'], summary: 'Update',
    parameters: [{ name: 'q', in: 'query' }], requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/User' } } } } } } } }).collection;
const op = api.items[0].items[0];
assert.deepStrictEqual([api.vars[0].v, api.items[0].name, op.name, op.req.url, op.req.params[0].on], ['https://api.test/v1', 'users', 'Update', '{{baseUrl}}/users/{{id}}', false]);
assert.strictEqual(JSON.parse(op.req.raw).name, 'Ann');

op.req.headers = [c.row('Authorization', 'Bearer real-secret')];
const docs = c.toMarkdown(api);
assert(docs.includes('(hidden)') && !docs.includes('real-secret') && docs.includes('### Update'), docs);
for (const text of ['', 'abc', 'x'.repeat(55), 'x'.repeat(64), 'é'.repeat(100)])
  assert.strictEqual(Buffer.from(c.sha256(text)).toString('hex'), createHash('sha256').update(text).digest('hex'));
assert.deepStrictEqual(c.fromCurl('curl -s --retry 3 http://h').ignored, ['--retry']);
const tree = { id: 'c', name: 'C', auth: { type: 'none' }, vars: [c.row('apiKey', 'k1'), c.row('base', 'http://h')], items: [
  { id: '1', name: 'con', req: c.newRequest() }, { id: '2', name: 'Con', req: c.newRequest() },
  { id: '3', name: '../x', req: c.newRequest(), examples: [{ code: 200 }] }] };
const files = c.folderFiles(tree);
assert.strictEqual(Object.keys(files).length, 4);
assert(Object.keys(files).every(p => !p.includes('..') && !p.includes('/')));
assert(!files['_folder.json'].includes('k1'));
const back = c.folderCollection(files, tree);
assert.strictEqual(back.vars[0].v, 'k1');
assert.deepStrictEqual(back.items.map(i => i.id), ['1', '2', '3']);
assert.strictEqual(c.exportCollection(back).item[2].response[0].code, 200);
assert.throws(() => c.folderCollection({ '_folder.json': '<<<<' }), /not valid JSON/);
console.log('core checks passed');
