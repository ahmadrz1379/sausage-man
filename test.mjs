// End-to-end check: starts the built app and drives its UI against a local server. Run: node test.mjs
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

const server = http.createServer((req, res) => {
  if (req.url === '/big') return res.writeHead(200, { 'content-type': 'text/plain' }).end('x'.repeat(11 * 1024 * 1024));
  if (req.url === '/slow') return; // never answers
  if (req.url === '/token') {
    let sent = '';
    return req.on('data', d => sent += d).on('end', () => res.end(JSON.stringify(sent.includes('grant_type=refresh_token&')
      ? { access_token: 'renewed', expires_in: 3600 } : { access_token: 'bad' })));
  }
  if (req.url === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: first\n\n');
    return setTimeout(() => res.write('data: zwölf\n\n'), 300); // stays open until the app stops it
  }
  if (req.url === '/redirect') return res.writeHead(302, { location: '/echo', 'set-cookie': 'sid=abc; Path=/' }).end();
  let body = '';
  req.setEncoding('utf8');
  req.on('data', d => body += d);
  req.on('end', () => res.writeHead(201, { 'content-type': 'application/json' }).end(JSON.stringify({
    method: req.method, url: req.url, type: req.headers['content-type'], x: req.headers['x-test'],
    auth: req.headers.authorization, cookie: req.headers.cookie, body })));
}).listen(0, '127.0.0.1');
await new Promise(r => server.on('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
server.on('upgrade', (req, socket) => {
  const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  const send = text => socket.write(Buffer.concat([Buffer.from([0x81, text.length]), Buffer.from(text)]));
  send('token ' + req.headers['x-token']);
  socket.on('data', d => {
    if ((d[0] & 15) !== 1) return socket.end();
    send('echo ' + d.subarray(6, 6 + (d[1] & 127)).map((b, i) => b ^ d[2 + i % 4]).toString());
  });
  socket.on('error', () => {});
});
const data = mkdtempSync(join(tmpdir(), 'sausage-'));

let app, ws, id = 0;
const waiting = new Map();
const cdp = (method, params) => new Promise(resolve => {
  waiting.set(++id, resolve);
  ws.send(JSON.stringify({ id, method, params }));
});
const run = async expression => {
  const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};
const until = async expression => {
  for (let i = 0; i < 80; i++) { if (await run(expression).catch(() => false)) return; await sleep(100); }
  throw new Error('timed out: ' + expression);
};
const launch = async () => {
  app = spawn(process.env.SAUSAGE_EXE || 'build/sausage-man.exe', [], { env: { ...process.env, SAUSAGE_DATA: data,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=9333' } });
  let page;
  for (let i = 0; i < 100 && !page; i++) {
    await sleep(200);
    page = await fetch('http://127.0.0.1:9333/json').then(r => r.json()).then(t => t.find(p => p.type === 'page')).catch(() => null);
  }
  assert(page, 'app window did not appear');
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  ws.onmessage = m => { const d = JSON.parse(m.data); waiting.get(d.id)?.(d.result); };
  await until("typeof state === 'object' && !!document.querySelector('#send')");
};
const send = async () => {
  await run("document.querySelector('#send').click()");
  await until('!rt().busy && !!(rt().response || rt().error)');
  return run('({ error: rt().error, code: rt().response?.code, body: rt().response?.body, tests: rt().tests, cookies: rt().response?.cookies })');
};
const load = req => run(`openTab(newTab(Object.assign(newRequest(), ${JSON.stringify(req)})))`);
const row = (k, v) => ({ k, v, d: '', on: true });

try {
  await launch();

  const raw = '{"a":"héllo \\"x\\" \\\\ @f"}';
  await load({ method: 'POST', url: `${base}/echo`, bodyType: 'raw', raw, headers: [row('X-Test', '"q" \\ z')] });
  let r = await send();
  assert.strictEqual(r.code, 201, r.error);
  let got = JSON.parse(r.body);
  assert.deepStrictEqual([got.method, got.type, got.x, got.body], ['POST', 'application/json', '"q" \\ z', raw]);
  assert.strictEqual(await run("document.querySelector('#status').textContent"), '201 Created');

  // scripts: pre-request sets a variable, the test reads the reply, the sandbox cannot reach the app
  await load({ url: `${base}/echo`, pre: 'pm.globals.set("who", "me"); pm.request.headers.add({key:"X-Test", value:"{{who}}"})',
    test: 'pm.test("ok", () => { pm.response.to.have.status(201); pm.expect(pm.response.json().x).to.eql("me"); }); pm.test("no app access", () => pm.expect(typeof appCurl).to.equal("undefined")); pm.test("fails", () => pm.expect(1).to.equal(2))' });
  r = await send();
  assert.deepStrictEqual(r.tests.map(t => [t.name, t.ok]), [['ok', true], ['no app access', true], ['fails', false]], JSON.stringify(r));

  // redirect and stored cookie
  await load({ url: `${base}/redirect`, auth: { type: 'basic', username: 'u', password: 'p' } });
  r = await send();
  assert.strictEqual(r.cookies[0]?.name, 'sid', r.error);
  got = JSON.parse(r.body);
  assert.deepStrictEqual([got.cookie, got.auth], ['sid=abc', 'Basic dTpw']);

  // multipart with a file
  const file = join(data, 'up.txt');
  writeFileSync(file, 'FILE-CONTENT');
  await load({ method: 'POST', url: `${base}/echo`, bodyType: 'form-data', form: [row('t', '@x'), { ...row('f', file), type: 'file' }] });
  got = JSON.parse((await send()).body);
  assert(got.body.includes('FILE-CONTENT') && got.body.includes('@x') && got.type.startsWith('multipart/'), JSON.stringify(got));

  await load({ url: 'file:///C:/Windows/win.ini' });
  r = await send();
  assert(r.error && !r.body, 'file: URLs must be refused');

  // import a collection, open a request from the tree, then restart: everything is still there
  await run(`importText(${JSON.stringify(JSON.stringify({ info: { name: 'User API' }, item: [
    { name: 'Get Users', request: { method: 'GET', url: `${base}/users` } },
    { name: 'Register User', request: { method: 'POST', url: `${base}/users/register`, body: { mode: 'urlencoded',
      urlencoded: [{ key: 'name', value: 'Demo User' }, { key: 'email', value: 'user@example.com' }] } } }] }))})`);
  await run("openNode(state.collections[0].items[0]); openNode(state.collections[0].items[1]); view.req = 'Body'; renderRequest()");
  got = JSON.parse((await send()).body);
  assert.strictEqual(got.body, 'name=Demo%20User&email=user%40example.com');
  if (process.env.SHOT) {
    await run("state.tabs = state.tabs.filter(t => t.ref); render()");
    const { data: png } = await cdp('Page.captureScreenshot');
    writeFileSync(process.env.SHOT, Buffer.from(png, 'base64'));
  }
  // environment variable, save dialog, collection runner and code snippet through the real buttons
  await run(`state.environments.push({ id: 'e1', name: 'Local', vars: [{ k: 'host', v: '${base}', on: true }] }); state.env = 'e1'; render()`);
  await load({ url: '{{host}}/saved', test: 'pm.test("created", () => pm.response.to.have.status(201)); pm.environment.set("seen", "yes")' });
  await run("document.querySelector('#save').click(); document.querySelector('#dialog input').value = 'Saved one'; document.querySelector('#dialog button.primary').click()");
  assert.strictEqual(await run('state.collections[0].items.length'), 3);
  await run("runner(state.collections[0]); document.querySelector('#dialog button.primary').click()");
  await until("document.querySelector('#dialog b').textContent === '1 passed, 0 failed' && !document.querySelector('#dialog button.primary').disabled");
  assert.strictEqual(await run("environment().vars.find(v => v.k === 'seen').v"), 'yes');
  await run("document.querySelector('#dialog').close(); showCode()");
  assert((await run("document.querySelector('#dialog textarea').value")).includes(`${base}/saved`));
  await run("document.querySelector('#dialog').close(); for (const v of ['environments', 'history', 'collections']) { state.view = v; render(); }");

  // pm.sendRequest (callback and await) and pm.setNextRequest
  await load({ url: `${base}/echo`, pre: `pm.sendRequest('${base}/echo', (e, r) => pm.globals.set('a', r.json().method)); const r = await pm.sendRequest({ url: '${base}/echo', method: 'post', header: { 'X-Test': 'h' }, body: { mode: 'raw', raw: '@C:/Windows/win.ini' } }); pm.globals.set('b', r.json().x + r.json().body)` });
  await send();
  assert.deepStrictEqual(await run("['a', 'b'].map(k => state.globals.find(g => g.k === k)?.v)"), ['GET', 'h@C:/Windows/win.ini']);
  await run(`const f = state.collections.at(-1); f.items.push(...['one', 'two', 'three'].map((name, i) => ({ id: name, name, req: Object.assign(newRequest(), { url: '${base}/echo', test: i ? '' : "pm.setNextRequest('three')" }) }))); runner({ name: 'x', items: f.items.slice(-3) }); document.querySelector('#dialog button.primary').click()`);
  await until("!document.querySelector('#dialog button.primary').disabled && document.querySelector('#dialog').textContent.includes('three ·')");
  assert(!await run("document.querySelector('#dialog').textContent.includes('two ·')"), 'setNextRequest must skip');
  await run("document.querySelector('#dialog').close(); state.collections[0].items.splice(-3)");

  // live events arrive one by one and Disconnect stops the stream
  await load({ url: `${base}/events`, headers: [row('Accept', 'text/event-stream')] });
  assert.strictEqual(await run("document.querySelector('#send').textContent"), 'Connect');
  await run("document.querySelector('#send').click()");
  await until("rt().messages?.some(m => m.text === 'data: zwölf')");
  await run("document.querySelector('#send').click()");
  await until("!rt().socket && rt().messages.at(-1).text === 'Stream closed'");
  assert.strictEqual(await run('rt().error'), '');

  // in-page confirm: Cancel keeps the collection item, OK deletes it
  const count = await run('state.collections[0].items.length');
  await run("deleteNode(state.collections[0].items.at(-1)); [...document.querySelectorAll('#ask button')][0].click()");
  await sleep(200);
  assert.strictEqual(await run('state.collections[0].items.length'), count);
  await run("deleteNode(state.collections[0].items.at(-1)); document.querySelector('#ask .primary').click()");
  await until(`state.collections[0].items.length === ${count - 1}`);

  // a reply over the limit is cut and says so
  await load({ url: `${base}/big` });
  r = await send();
  assert(await run("rt().response.cut && !!document.querySelector('#cut') && rt().response.body.length < 10 * 1024 * 1024"), r.error);

  // cancel, download to a file, quick open, and the OAuth redirect listener
  await load({ url: `${base}/slow` });
  await run("document.querySelector('#send').click()");
  await until("!!document.querySelector('#cancel')");
  await sleep(500);
  await run("document.querySelector('#cancel').click()");
  await until("!rt().busy && rt().error === 'Cancelled'");

  const saved = join(data, 'download.json');
  await load({ url: `${base}/echo` });
  await run(`send(${JSON.stringify(saved)})`);
  assert.strictEqual(JSON.parse(readFileSync(saved, 'utf8')).method, 'GET');
  assert.strictEqual(await run('rt().response.body'), '');

  await run("quickOpen(); const box = document.querySelector('#dialog input'); box.value = 'register post'; box.oninput(); box.onkeydown({ key: 'Enter', preventDefault() {} })");
  assert.strictEqual(await run('tab().name'), 'Register User');

  const redirect = run("appRedirect(8766, 'abc', '')");
  await sleep(800);
  await fetch('http://127.0.0.1:8766/favicon.ico').then(r => r.text());
  await fetch('http://127.0.0.1:8766/callback?code=42&state=abc').then(r => r.text());
  assert.strictEqual(await redirect, '/callback?code=42&state=abc');

  // saved data is encrypted on Windows
  await sleep(600);
  const raw1 = readFileSync(join(data, 'data.json'));
  assert(raw1.subarray(0, 6).toString() === 'SMENC1' && !raw1.includes('Register User'), 'data.json must be sealed');

  // an expired OAuth 2.0 token is renewed with the refresh token before sending
  await load({ url: `${base}/echo`, auth: { type: 'oauth2', token: 'old', expiresAt: '1', refreshToken: 'r1', tokenUrl: `${base}/token`, clientId: 'c' } });
  await send();
  assert.strictEqual(await run('tab().req.auth.token'), 'renewed');
  assert.strictEqual(await run('tab().req.auth.refreshToken'), 'r1');

  // a collection synced to a folder: write, pick up outside edits, keep secrets out
  const folder = mkdtempSync(join(tmpdir(), 'sausage-folder-'));
  const read = name => readFileSync(join(folder, name), 'utf8');
  await run(`window.synced = { id: uid(), name: 'Team', auth: { type: 'bearer', token: 'hunter2' }, vars: [], dir: ${JSON.stringify(folder)},
    items: [{ id: uid(), name: 'Sub', items: [{ id: uid(), name: 'Ping: one', req: { ...newRequest(), url: 'http://h/a' } }] }] };
    state.collections.push(synced); folders[synced.id] = { wrote: {}, seen: {} }; flush()`);
  assert(read('Sub/Ping_ one.req.json').includes('http://h/a'));
  assert(!read('_folder.json').includes('hunter2'), 'secrets stay out of the files');
  writeFileSync(join(folder, 'Sub', 'Ping_ one.req.json'), read('Sub/Ping_ one.req.json').replace('http://h/a', 'http://h/pulled'));
  await run('readFolder(synced)');
  assert.strictEqual(await run('synced.items[0].items[0].req.url'), 'http://h/pulled');
  assert.strictEqual(await run('synced.auth.token'), 'hunter2');
  await run("synced.items[0].items[0].name = 'Renamed'; flush()");
  assert(read('Sub/Ping_ one.req.json').includes('Renamed'), 'a rename keeps the file');
  writeFileSync(join(folder, '_folder.json'), '<<<<<<< HEAD');
  await run('readFolder(synced, true)');
  await run("synced.name = 'Changed'; flush()");
  assert.strictEqual(read('_folder.json'), '<<<<<<< HEAD', 'a broken folder is never overwritten');
  await run("state.collections.splice(state.collections.indexOf(synced), 1); save()");
  writeFileSync(join(folder, '_folder.json'), '{"id":"shared","name":"Team","order":["Sub"]}');
  await run(`openFolder(${JSON.stringify(folder)})`);
  assert.strictEqual(await run('state.collections.at(-1).items[0].items[0].req.url'), 'http://h/pulled');
  await run("document.querySelector('#import').click()");
  assert(await run("!!document.querySelector('#openfolder')"));
  await run("document.querySelector('#dialog').close(); state.collections.pop(); save()");

  // websocket with a custom header
  await load({ url: base.replace('http', 'ws') + '/socket', headers: [{ k: 'X-Token', v: 'abc', on: true }] });
  await run("document.querySelector('#send').click()");
  await until("rt().messages.some(m => m.text === 'token abc')");
  await run("rt().socket.send('hi')");
  await until("rt().messages.some(m => m.text === 'echo hi')");
  await run('rt().socket.close()');
  await until('!rt().socket');

  // plugins: install every bundled one and use it
  for (const file of readdirSync('plugins')) {
    await run(`installPlugin(${JSON.stringify(file)}, ${JSON.stringify(readFileSync(join('plugins', file), 'utf8'))})`);
  }
  assert.strictEqual(await run("extensionsOf('tool').length + extensionsOf('response').length + extensionsOf('code').length + extensionsOf('import').length"), 12);
  // every example in the plugin guide loads and runs
  const examples = readFileSync('docs/PLUGINS.md', 'utf8').replace(/\r/g, '').match(/(?<=\`\`\`js\n)[\s\S]*?(?=\`\`\`)/g);
  await load({ url: `${base}/echo` });
  await send();
  for (const [i, source] of examples.entries()) {
    const name = `doc-${i}.js`;
    await run(`installPlugin(${JSON.stringify(name)}, ${JSON.stringify(source)})`);
    await run(`(async () => {
      for (const x of extensions.filter(e => e.plugin === '${name}')) {
        if (x.kind === 'response') x.run(rt().response);
        if (x.kind === 'code' && !x.run(prepare(tab().req, {}, null)).includes('/echo')) throw new Error(x.name);
        if (x.kind === 'import' && (x.run({}) !== null || x.run({ urls: ['http://a'] }).items.length !== 1)) throw new Error(x.name);
        if (x.kind === 'tool') { x.run().catch(e => { window.docError = e.message; }); await new Promise(r => setTimeout(r, 700)); }
      }
    })()`);
    assert(await run(`extensions.some(e => e.plugin === '${name}') && !window.docError`), `guide example ${i}`);
    await run(`unloadPlugin('${name}'); delete installed['${name}']; $('ask').close(); $('dialog').close()`);
  }
  assert.strictEqual(examples.length, 5);

  await load({ method: 'POST', url: `${base}/echo`, bodyType: 'raw', raw: '{"a":1}' });
  await send();
  for (const lang of ['Go', 'PHP', 'C#', 'Java']) {
    const code = await run(`extensionsOf('code').find(x => x.name === ${JSON.stringify(lang)}).run(prepare(tab().req, {}, null))`);
    assert(code.includes('/echo'), lang);
  }
  await run("view.res = 'Tree'; renderResponse()");
  assert(await run("document.querySelectorAll('#respane details').length > 0"), 'tree viewer');
  await run("view.res = 'Compare'; renderResponse(); [...document.querySelectorAll('#respane button')].find(b => b.textContent === 'Keep as baseline').click()");
  await send();
  assert(await run("document.querySelector('#respane').textContent.includes('Same as baseline') || document.querySelector('#respane .bad, #respane .ok') !== null"), 'compare');

  await run(`importText(JSON.stringify({ log: { entries: [{ request: { method: 'GET', url: '${base}/from-har', headers: [{ name: 'X-A', value: '1' }] } }] } }))`);
  assert.strictEqual(await run('state.collections.at(-1).items[0].req.url'), `${base}/from-har`);
  await run(`importText(JSON.stringify({ __export_format: 4, resources: [{ _type: 'request', _id: 'r', name: 'I', method: 'GET', url: '{{ base }}/x' }] }))`);
  assert.strictEqual(await run('state.collections.at(-1).items[0].req.url'), '{{base}}/x');

  await load({ url: `${base}/echo` });
  await run("extensionsOf('tool').find(x => x.name === 'Load test').run(); document.querySelector('#dialog button.primary').click()");
  await until("document.querySelector('#dialog').textContent.includes('50 ok')");
  await run("document.querySelector('#dialog').close(); extensionsOf('tool').find(x => x.name === 'Data runner').run()");
  await run(`const c = state.collections.at(-1); c.items[0].req.url = '${base}/echo?u={{user}}'; const boxes = document.querySelector('#dialog'); boxes.querySelector('select').value = c.id; boxes.querySelector('textarea').value = 'user\\nann\\nbob'; boxes.querySelector('button.primary').click()`);
  await until("document.querySelector('#dialog').textContent.includes('2 runs, 0 failed')");
  await run("document.querySelector('#dialog').close()");

  await sleep(800);
  app.kill();
  await sleep(1500);
  await launch();
  assert.strictEqual(await run('state.collections[0].items.length'), 2);
  // closing the window while a request is in flight exits cleanly
  await load({ url: `${base}/slow` });
  await run("document.querySelector('#send').click()");
  await sleep(500);
  const exited = new Promise(r => app.on('exit', r));
  spawn('taskkill', ['/PID', String(app.pid)]); // without /F this closes the window
  assert.strictEqual(await Promise.race([exited, sleep(10000).then(() => 'hung')]), 0);
  app = null;
  console.log('all app checks passed');
} finally {
  app?.kill();
  server.closeAllConnections();
  server.close();
  ws?.close();
}
