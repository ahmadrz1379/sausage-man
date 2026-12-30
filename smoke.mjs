// Cross-platform smoke test of a test build (build.sh test / build.ps1 -Test). Run: node smoke.mjs
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const server = http.createServer((req, res) => {
  if (req.url === '/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    return res.write('data: héllo\n\n'); // stays open until the app stops it
  }
  let body = '';
  req.setEncoding('utf8');
  req.on('data', d => body += d);
  req.on('end', () => res.writeHead(201, { 'content-type': 'application/json', 'set-cookie': 'sid=1; Path=/' })
    .end(JSON.stringify({ body, cookie: req.headers.cookie })));
}).listen(0, '127.0.0.1');
await new Promise(r => server.on('listening', r));

// runs inside the app
async function check(base) {
  const must = (ok, what) => { if (!ok) throw new Error(what); };
  const until = async (test, what) => {
    for (let i = 0; i < 100; i++) { if (test()) return; await new Promise(r => setTimeout(r, 100)); }
    throw new Error('timed out: ' + what);
  };
  try {
    await until(() => typeof state === 'object' && document.querySelector('#send'), 'app start');
    const load = req => openTab(newTab(Object.assign(newRequest(), req)));
    load({ method: 'POST', url: base + '/echo', bodyType: 'raw', raw: '{"a":"héllo"}',
      test: 'pm.test("s", () => pm.response.to.have.status(201)); await pm.sendRequest("' + base + '/x")' });
    await send();
    must(rt().response, rt().error);
    must(JSON.parse(rt().response.body).body === '{"a":"héllo"}', 'body: ' + rt().response.body);
    must(rt().tests.length === 1 && rt().tests[0].ok, 'script sandbox: ' + JSON.stringify(rt().tests));
    await send();
    must(JSON.parse(rt().response.body).cookie === 'sid=1', 'cookie jar');

    load({ url: base + '/events', headers: [row('Accept', 'text/event-stream')] });
    send();
    await until(() => rt().messages?.some(m => m.text === 'data: héllo'), 'stream event');
    send();
    await until(() => !rt().socket, 'stream stop');

    const answer = ask('Name', 'typed');
    document.querySelector('#ask .primary').click();
    must(await answer === 'typed', 'dialog');
    await new Promise(r => setTimeout(r, 600));
    must((await appLoad()).data.includes('/events'), 'saved data');
    appExit(0, 'ok');
  } catch (e) { appExit(1, String(e.message)); }
}

const dir = mkdtempSync(join(tmpdir(), 'sausage-smoke-'));
const script = join(dir, 'smoke.js'), result = join(dir, 'result.txt');
// the init script also runs in the preview iframe and workers have none, so only the top page runs it
writeFileSync(script, `if (window === top) addEventListener('DOMContentLoaded', () => setTimeout(() => (${check})('http://127.0.0.1:${server.address().port}'), 0));`);

const exe = process.platform === 'win32' ? 'build/sausage-man-test.exe' : 'build/sausage-man-test';
const app = spawn(exe, [], { stdio: 'inherit',
  env: { ...process.env, SAUSAGE_DATA: dir, SAUSAGE_TEST_SCRIPT: script, SAUSAGE_TEST_RESULT: result } });
const timer = setTimeout(() => app.kill(), 60000);
app.on('exit', code => {
  clearTimeout(timer);
  server.closeAllConnections();
  server.close();
  const text = existsSync(result) ? readFileSync(result, 'utf8') : 'the app gave no result';
  console.log(code === 0 && text === 'ok' ? 'smoke test passed' : `smoke test failed (${code}): ${text}`);
  process.exitCode = code === 0 && text === 'ok' ? 0 : 1;
});
