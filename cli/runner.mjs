// Runs exported collections outside the app, with the same core.js and script code.
// shortcut: scripts run in a vm context, which keeps mistakes in but not hostile code. Run collections you trust.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';

const source = name => readFileSync(new URL(`../src/${name}`, import.meta.url), 'utf8');
const module_ = { exports: {} };
new Function('module', source('core.js'))(module_);
const c = module_.exports;
const scriptWorker = source('sandbox.js').split('const workerUrl')[0];

function curl(config) {
  return new Promise((resolve, reject) => {
    const child = spawn('curl', ['-q', '-K', '-']);
    const out = [], err = [];
    child.stdout.on('data', d => out.push(d));
    child.stderr.on('data', d => err.push(d));
    child.on('error', reject);
    child.on('close', () => {
      try { resolve(c.parseReply(Buffer.concat(out).toString('latin1'), Buffer.concat(err).toString())); }
      catch (e) { reject(e); }
    });
    child.stdin.end(config);
  });
}
const text = bytes => Buffer.from(bytes, 'latin1').toString();

function runScript(input, send) {
  return new Promise(resolve => {
    const fail = error => resolve({ vars: input.vars, headers: input.request.headers, tests: [], logs: [], error });
    const timer = setTimeout(() => fail('Script took too long'), 130000);
    const context = vm.createContext({});
    context.postMessage = async message => {
      if (!message.send) { clearTimeout(timer); return resolve(message); }
      const { id, input: request } = message.send;
      let reply;
      try { reply = { id, response: await send(request) }; } catch (e) { reply = { id, error: e.message }; }
      context.onmessage({ data: { reply } });
    };
    vm.runInContext(`${scriptWorker}\nscriptWorker();`, context);
    context.onmessage({ data: structuredClone(input) }).catch(e => fail(e.message));
  });
}

export function load(collectionFile, environmentFile) {
  const read = file => c.importPostman(JSON.parse(readFileSync(file, 'utf8')));
  const { collection } = read(collectionFile);
  if (!collection) throw new Error(`${collectionFile} is not a collection`);
  const requests = [];
  const walk = (node, folders, prefix) => node.items
    ? node.items.forEach(n => walk(n, [...folders, node], node === collection ? '' : `${prefix}${node.name}/`))
    : requests.push({ name: prefix + node.name, req: node.req, folders });
  walk(collection, [], '');
  const environment = environmentFile ? c.mergeVars(read(environmentFile).environment.vars) : {};
  const jar = join(mkdtempSync(join(tmpdir(), 'sausage-')), 'cookies.txt');
  const close = () => rmSync(join(jar, '..'), { recursive: true, force: true });
  return { requests, jar, close, vars: { globals: {}, collection: c.mergeVars(collection.vars), environment, locals: {} } };
}

export async function runRequest(session, { req, folders }) {
  const tests = [], logs = [];
  const copy = structuredClone(req);
  let headers = copy.headers.filter(h => h.on && h.k).map(h => [h.k, h.v]);
  let next;
  const flat = () => ({ ...session.vars.globals, ...session.vars.collection,
    ...c.mergeVars(...folders.slice(1).map(f => f.vars)), ...session.vars.environment, ...session.vars.locals });
  const send = async input => {
    const src = typeof input === 'string' ? { url: input } : input;
    const request = { ...c.newRequest(), method: String(src.method || 'GET').toUpperCase(), url: String(src.url || ''), auth: { type: 'none' } };
    const header = src.header || src.headers || [];
    request.headers = (Array.isArray(header) ? header.map(h => [h.key, h.value]) : Object.entries(header)).map(([k, v]) => c.row(k, String(v)));
    const body = src.body?.mode === 'raw' ? src.body.raw : src.body;
    if (typeof body === 'string') Object.assign(request, { bodyType: 'raw', raw: body, rawType: 'Text' });
    const reply = await curl(c.curlConfig(c.prepare(request, flat(), null), session.jar));
    return { ...reply, body: text(reply.body) };
  };
  const scripts = async (kind, response) => {
    for (const code of [...folders.map(f => f[kind]), req[kind]].filter(Boolean)) {
      const out = await runScript({ code, vars: session.vars, response, request: { method: copy.method, url: copy.url, headers } }, send);
      if (out.next !== undefined) next = out.next;
      session.vars = out.vars;
      headers = out.headers;
      tests.push(...out.tests);
      logs.push(...out.logs);
      if (out.error) tests.push({ name: `${kind} script`, ok: false, error: out.error });
    }
  };

  await scripts('pre');
  copy.headers = [...headers].map(([k, v]) => c.row(k, v));
  const auth = [...folders].reverse().map(f => f.auth).find(a => a && a.type !== 'inherit') || null;
  const response = await curl(c.curlConfig(c.prepare(copy, flat(), auth), session.jar));
  response.body = text(response.body);
  await scripts('test', response);
  return { response, tests, logs, next };
}
