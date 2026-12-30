const $ = id => document.getElementById(id);

// DOM builder: text is always set as text, never parsed as HTML (replies and imports are untrusted).
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return el;
}
const btn = (text, onclick, props = {}) => h('button', { type: 'button', textContent: text, onclick, ...props });
// fixed markup of our own, never data
const ICONS = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  more: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  right: '<path d="M9 6l6 6-6 6"/>',
  code: '<path d="M8 7l-5 5 5 5M16 7l5 5-5 5"/>',
  save: '<path d="M5 3h11l3 3v15H5zM8 3v5h7V3M8 21v-7h8v7"/>',
  dot: '<circle cx="12" cy="12" r="4" fill="currentColor"/>',
};
function icon(name) {
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return t.content.firstChild;
}
function iconBtn(name, onclick, props, text = '') {
  const b = btn('', onclick, props);
  b.append(icon(name), text && ' ' + text);
  return b;
}
const select = (label, options, value, onchange) => {
  const el = h('select', { ariaLabel: label }, options.map(o => {
    const [v, t] = Array.isArray(o) ? o : [o, o];
    return h('option', { value: v, textContent: t });
  }));
  el.value = value;
  el.onchange = () => onchange(el.value);
  return el;
};

let state, cookieJar = '';
const view = { req: 'Params', res: 'Body', mode: 'Pretty', search: '' };
const runtime = {}; // per tab: response, tests, error, busy, socket

function freshState() {
  const tab = newTab();
  return { view: 'collections', collections: [], environments: [], globals: [], history: [], tabs: [tab], active: tab.id, env: '', light: false };
}
function newTab(req = newRequest(), ref = null, name = 'Untitled') {
  return { id: uid(), name, ref, req, dirty: false };
}

let saveTimer;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
}
async function flush() {
  clearTimeout(saveTimer);
  const problem = await appSave(JSON.stringify(state));
  if (problem) ask('Your data could not be saved: ' + problem);
  await writeFolders();
}

// Collections synced to a folder. Only files the app itself changed are written, so pulled edits survive.
const folders = {}; // collection id: { wrote: what we believe the app last saved, seen: what was on disk }
let folderWork = Promise.resolve();
const queued = job => (folderWork = folderWork.then(job, job));

const writeFolders = () => queued(async () => {
  for (const c of state.collections) {
    const known = c.dir && folders[c.id];
    if (!known) continue; // not read yet, or the folder is broken
    const files = folderFiles(c);
    for (const [path, text] of Object.entries(files)) {
      if (known.wrote[path] === text) continue;
      if (!await appWriteFile(c.dir, path, text)) { delete folders[c.id]; delete c.dir; save(); return ask(`Could not write ${path}. "${c.name}" is no longer synced.`); }
      known.seen[path] = text;
    }
    for (const path in known.wrote) {
      if (path in files) continue;
      await appRemoveFile(c.dir, path);
      delete known.seen[path];
    }
    known.wrote = files;
  }
});

const readFolder = (c, quiet) => queued(async () => {
  const { files, error } = await appReadFolder(c.dir);
  const known = folders[c.id];
  const same = known && !error && Object.keys(files).length === Object.keys(known.seen).length
    && Object.entries(files).every(([path, text]) => known.seen[path] === text);
  if (same) return;
  try {
    if (error) throw new Error(error);
    const loaded = folderCollection(files, c);
    for (const key of Object.keys(c)) if (key !== 'dir') delete c[key];
    Object.assign(c, loaded, { dir: c.dir });
    folders[c.id] = { wrote: folderFiles(c), seen: files };
    render();
    save();
  } catch (e) {
    delete folders[c.id];
    if (!quiet) ask(`"${c.name}" was not read from ${c.dir}: ${e.message}`);
  }
});

async function syncToFolder(c) {
  const dir = await appPickFolder();
  if (!dir) return;
  const { files, error } = await appReadFolder(dir);
  if (error) return ask(error);
  if (Object.keys(files).length) return ask('That folder already holds a collection. Use Import > Open folder.');
  c.dir = dir;
  folders[c.id] = { wrote: {}, seen: {} };
  await flush();
  render();
}

async function openFolder(dir) {
  dir ||= await appPickFolder();
  if (!dir) return;
  if (state.collections.some(c => c.dir === dir)) return ask('This folder is already open.');
  const c = { id: uid(), name: dir, items: [], auth: { type: 'none' }, vars: [], dir };
  const { files, error } = await appReadFolder(dir);
  try {
    if (error) throw new Error(error);
    // ids from the files are kept, so two people refer to the same requests
    Object.assign(c, folderCollection(files), { dir });
  } catch (e) { return ask(e.message); }
  // shared scripts run with your requests
  folders[c.id] = { wrote: folderFiles(c), seen: files };
  state.collections.push(c);
  state.view = 'collections';
  render();
  save();
}

const tab = () => state.tabs.find(t => t.id === state.active) || state.tabs[0];
const rt = () => runtime[tab().id] ||= {};

function findPath(id, nodes = state.collections, path = []) {
  for (const n of nodes) {
    if (n.id === id) return [...path, n];
    if (n.items) { const found = findPath(id, n.items, [...path, n]); if (found) return found; }
  }
  return null;
}
const parentList = id => { const p = findPath(id); return p.length > 1 ? p[p.length - 2].items : state.collections; };
const environment = () => state.environments.find(e => e.id === state.env);

function openTab(t) {
  const current = tab();
  // reuse an untouched blank tab
  if (current && !current.ref && !current.dirty && !current.req.url) state.tabs.splice(state.tabs.indexOf(current), 1);
  state.tabs.push(t);
  state.active = t.id;
  render();
}
function openNode(node) {
  const open = state.tabs.find(t => t.ref === node.id);
  if (open) { state.active = open.id; return render(); }
  openTab(newTab(structuredClone(node.req), node.id, node.name));
}
async function closeTab(t) {
  if (t.dirty && !await ask(`Close "${t.name}" without saving?`)) return;
  if (!state.tabs.includes(t)) return;
  runtime[t.id]?.socket?.close();
  delete runtime[t.id];
  const i = state.tabs.indexOf(t);
  state.tabs.splice(i, 1);
  if (!state.tabs.length) state.tabs.push(newTab());
  if (state.active === t.id) state.active = state.tabs[Math.max(0, i - 1)].id;
  render();
}
function changed() {
  const t = tab();
  if (!t.dirty) { t.dirty = true; renderTabs(); }
  save();
}

function modal(title, ...body) {
  const d = $('dialog');
  d.replaceChildren(h('h2', { textContent: title }), ...body.flat(), h('div', { className: 'bar' }, h('span', { className: 'grow' }), btn('Close', () => d.close())));
  if (!d.open) d.showModal();
}

function menu(event, items) {
  document.querySelector('.menu')?.remove();
  const box = h('div', { className: 'menu' }, items.map(([text, action]) => btn(text, () => { box.remove(); action(); }, { className: 'flat' })));
  document.body.append(box);
  const at = event.target.getBoundingClientRect();
  box.style.left = Math.min(at.left, innerWidth - box.offsetWidth - 4) + 'px';
  box.style.top = Math.min(at.bottom, innerHeight - box.offsetHeight - 4) + 'px';
  box.querySelector('button').focus();
  setTimeout(() => addEventListener('click', () => box.remove(), { once: true }));
}

// Resolves to null on cancel; to the typed text, or true when there is no input.
function ask(message, value) {
  const d = $('ask');
  d.close();
  return new Promise(resolve => {
    const input = value === undefined ? null : h('input', { value, ariaLabel: message });
    let answer = null;
    const ok = () => { answer = input ? input.value : true; d.close(); };
    if (input) input.onkeydown = e => { if (e.key === 'Enter') ok(); };
    d.replaceChildren(h('div', { textContent: message }), ...(input ? [input] : []),
      h('div', { className: 'bar' }, h('span', { className: 'grow' }), btn('Cancel', () => d.close()), btn('OK', ok, { className: 'primary' })));
    d.onclose = () => resolve(answer);
    d.showModal();
    (input || d.querySelector('.primary')).focus();
    input?.select();
  });
}

function copy(text) {
  const fallback = () => {
    const area = h('textarea', { value: text });
    ($('dialog').open ? $('dialog') : document.body).append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  };
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(fallback); else fallback();
}

// Editable key/value table with an always-empty last row.
function kvTable(rows, onChange, { files = false, desc = true } = {}) {
  const body = h('tbody');
  const line = r => {
    const real = () => rows.includes(r);
    const tr = h('tr');
    const touch = () => {
      if (!real()) { rows.push(r); check.hidden = del.hidden = false; body.append(line(row())); }
      onChange();
    };
    const check = h('input', { type: 'checkbox', checked: r.on, hidden: !real(), ariaLabel: 'Enabled', onchange: () => { r.on = check.checked; onChange(); } });
    const input = (key, label) => h('input', { value: r[key] || '', placeholder: label, ariaLabel: label, spellcheck: false, oninput: e => { r[key] = e.target.value; touch(); } });
    const del = iconBtn('close', () => { rows.splice(rows.indexOf(r), 1); tr.remove(); onChange(); }, { className: 'flat', hidden: !real(), ariaLabel: 'Delete row' });
    let value = input('v', 'Value');
    if (files) {
      const type = select('Field type', [['text', 'Text'], ['file', 'File']], r.type || 'text', v => { r.type = v; r.v = ''; touch(); tr.replaceWith(line(r)); });
      if (r.type === 'file') value = btn(r.v || 'Select file…', async () => {
        const path = await appPickFile();
        if (path) { r.v = path; touch(); tr.replaceWith(line(r)); }
      }, { className: 'flat' });
      value = h('div', { className: 'url' }, value, type);
    }
    tr.append(h('td', { className: 'narrow' }, check), h('td', {}, input('k', 'Key')), h('td', {}, value),
      ...(desc ? [h('td', {}, input('d', 'Description'))] : []), h('td', { className: 'narrow' }, del));
    return tr;
  };
  body.append(...rows.map(line), line(row()));
  return h('table', {}, h('thead', {}, h('tr', {}, ['', 'Key', 'Value', ...(desc ? ['Description'] : []), ''].map(t => h('th', { textContent: t })))), body);
}

const AUTH = [['inherit', 'Inherit from parent'], ['none', 'No Auth'], ['basic', 'Basic Auth'], ['bearer', 'Bearer Token'],
  ['apikey', 'API Key'], ['oauth2', 'OAuth 2.0'], ['digest', 'Digest Auth'], ['ntlm', 'NTLM'], ['aws', 'AWS Signature'], ['oauth1', 'OAuth 1.0']];
const AUTH_FIELDS = { oauth1: ['consumerKey', 'consumerSecret', 'token', 'tokenSecret'], basic: ['username', 'password'], digest: ['username', 'password'], ntlm: ['username', 'password'],
  bearer: ['token'], apikey: ['key', 'value'], aws: ['accessKey', 'secretKey', 'region', 'service', 'sessionToken'],
  oauth2: ['token', 'tokenUrl', 'clientId', 'clientSecret', 'scope', 'username', 'password'] };

function authEditor(owner, onChange, redraw) {
  const auth = owner.auth ||= { type: 'inherit' };
  const field = key => h('label', { className: 'field' }, h('span', { textContent: key }),
    h('input', { type: /password|secret/i.test(key) ? 'password' : 'text', value: auth[key] || '', spellcheck: false,
      oninput: e => { auth[key] = e.target.value; onChange(); } }));
  return h('div', { className: 'pane' },
    h('label', { className: 'field' }, h('span', { textContent: 'Type' }),
      select('Auth type', AUTH, auth.type, v => { owner.auth = { type: v }; onChange(); redraw(); })),
    (AUTH_FIELDS[auth.type] || []).map(field),
    auth.type === 'apikey' && h('label', { className: 'field' }, h('span', { textContent: 'Add to' }),
      select('Add to', [['header', 'Header'], ['query', 'Query params']], auth.in || 'header', v => { auth.in = v; onChange(); })),
    auth.type === 'oauth2' && h('div', { className: 'bar' },
      btn('Get token (client credentials)', () => fetchToken(auth, 'client_credentials', onChange, redraw)),
      btn('Get token (password)', () => fetchToken(auth, 'password', onChange, redraw)),
      btn('Sign in with browser (PKCE)', () => signIn(auth, onChange, redraw))),
    auth.type === 'oauth2' && h('div', { className: 'dim', textContent: 'For browser sign in set authUrl and register http://127.0.0.1:8765/callback as the redirect URL.' }),
    auth.type === 'oauth2' && field('authUrl'));
}

async function signIn(auth, onChange, redraw) {
  const { flat } = scopes();
  const R = s => resolveVars(s || '', flat);
  if (!/^https?:\/\//i.test(R(auth.authUrl))) return ask('Set authUrl first');
  const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));
  const verifier = random(), expected = random();
  const redirect = 'http://127.0.0.1:8765/callback';
  const query = new URLSearchParams({ response_type: 'code', client_id: R(auth.clientId), redirect_uri: redirect,
    scope: R(auth.scope), state: expected, code_challenge: base64url(sha256(verifier)), code_challenge_method: 'S256' });
  const url = R(auth.authUrl) + (R(auth.authUrl).includes('?') ? '&' : '?') + query;
  const path = await appRedirect(8765, expected, url);
  const answer = new URLSearchParams(path.split('?')[1] || '');
  if (!answer.get('code')) return ask('Sign in failed: ' + (answer.get('error') || 'no answer within 2 minutes, or port 8765 is busy'));
  await fetchToken(auth, 'authorization_code', onChange, redraw, { code: answer.get('code'), redirect_uri: redirect, code_verifier: verifier });
}

async function fetchToken(auth, grant, onChange, redraw, extra = {}, vars = scopes().flat) {
  const req = newRequest();
  req.method = 'POST';
  req.url = auth.tokenUrl || '';
  req.auth = { type: 'none' };
  req.bodyType = 'urlencoded';
  const fields = { grant_type: grant, client_id: auth.clientId, client_secret: auth.clientSecret, scope: auth.scope,
    ...(grant === 'password' && { username: auth.username, password: auth.password }), ...extra };
  req.urlencoded = Object.entries(fields).filter(f => f[1]).map(([k, v]) => row(k, v));
  try {
    const reply = await transport(prepare(req, vars, null), false);
    const answer = JSON.parse(utf8(reply.body));
    if (!answer.access_token) throw new Error(utf8(reply.body).slice(0, 500));
    auth.token = answer.access_token;
    auth.expiresAt = answer.expires_in ? String(Date.now() + answer.expires_in * 1000) : '';
    // a refresh answer may leave out the refresh token: keep the old one
    if (answer.refresh_token) auth.refreshToken = answer.refresh_token;
    if (grant !== 'refresh_token') auth.grant = grant;
    onChange(); redraw();
  } catch (e) { ask('No token: ' + e.message); }
}

const utf8 = bytes => new TextDecoder().decode(Uint8Array.from(bytes, c => c.charCodeAt(0)));
async function transport(prepared, cookies = true, key = '', saveTo = '') {
  let config = curlConfig(prepared, cookies ? cookieJar : '');
  // headers still come back to us, the body goes straight to the file
  if (saveTo) config = config.replace(/^include$/m, 'dump-header = "-"') + 'output = ' + quote(saveTo) + '\n';
  const { out, err, cut } = await appCurl(config, key);
  return { ...parseReply(atob(out), err), cut };
}

function scopes(ref = tab().ref) {
  const chain = (ref && findPath(ref)) || [];
  const folders = chain.filter(n => n.items);
  const env = environment();
  const flat = mergeVars(state.globals, ...folders.map(f => f.vars), env?.vars);
  const auth = [...folders].reverse().map(f => f.auth).find(a => a && a.type !== 'inherit') || null;
  return { folders, env, flat, auth };
}

function writeBack(rows, before, after) {
  for (const k in before) if (!(k in after)) rows.splice(0, rows.length, ...rows.filter(r => r.k !== k));
  for (const [k, v] of Object.entries(after)) {
    if (before[k] === v) continue;
    const found = rows.find(r => r.k === k);
    if (found) Object.assign(found, { v, on: true }); else rows.push(row(k, v));
  }
}

async function scriptRequest(input, vars, cookies) {
  const src = typeof input === 'string' ? { url: input } : input || {};
  const req = newRequest();
  req.method = String(src.method || 'GET').toUpperCase();
  req.url = String(src.url || '');
  req.auth = { type: 'none' };
  const header = src.header || src.headers || [];
  req.headers = typeof header === 'string' ? [] : Array.isArray(header) ? header.map(x => row(x.key, String(x.value)))
    : Object.entries(header).map(([k, v]) => row(k, String(v)));
  const body = src.body;
  if (typeof body === 'string') Object.assign(req, { bodyType: 'raw', raw: body, rawType: 'Text' });
  else if (body?.mode === 'raw') Object.assign(req, { bodyType: 'raw', raw: String(body.raw), rawType: 'Text' });
  else if (body?.mode === 'urlencoded') Object.assign(req, { bodyType: 'urlencoded', urlencoded: body.urlencoded.map(x => row(x.key, String(x.value))) });
  const reply = await transport(prepare(req, vars, null), cookies);
  reply.body = utf8(reply.body);
  return reply;
}

// Runs one request with its scripts. Used by Send and by the collection runner.
async function execute(req, ref, key = '', saveTo = '', locals = {}) {
  const { folders, env, flat, auth } = scopes(ref);
  const collectionRows = folders[0] ? folders[0].vars ||= [] : [];
  let vars = { globals: mergeVars(state.globals), collection: mergeVars(collectionRows), environment: mergeVars(env?.vars), locals: { ...locals } };
  const tests = [], logs = [];
  const used = req.auth.type === 'inherit' ? auth : req.auth;
  if (used?.type === 'oauth2' && used.expiresAt && Date.now() > used.expiresAt - 30000) {
    const grant = used.refreshToken ? 'refresh_token' : used.grant;
    if (grant === 'refresh_token' || grant === 'client_credentials' || grant === 'password')
      await fetchToken(used, grant, () => {}, () => {}, grant === 'refresh_token' ? { refresh_token: used.refreshToken } : {}, flat);
  }
  const copy = structuredClone(req);
  let headers = active(copy.headers).map(x => [x.k, x.v]);

  let next;
  const scripts = async (kind, response) => {
    const code = [...folders.map(f => f[kind]), req[kind]].filter(Boolean);
    for (const source of code) {
      const out = await runScript({ code: source, vars, response, request: { method: copy.method, url: copy.url, headers } },
        input => scriptRequest(input, { ...flat, ...vars.globals, ...vars.collection, ...vars.environment, ...vars.locals }, true));
      if (out.next !== undefined) next = out.next;
      writeBack(state.globals, vars.globals, out.vars.globals);
      if (folders[0]) writeBack(collectionRows, vars.collection, out.vars.collection);
      if (env) writeBack(env.vars, vars.environment, out.vars.environment);
      vars = out.vars;
      headers = out.headers;
      tests.push(...out.tests);
      logs.push(...out.logs);
      if (out.error) tests.push({ name: `${kind === 'pre' ? 'Pre-request' : 'Post-response'} script`, ok: false, error: out.error });
    }
  };

  await scripts('pre');
  copy.headers = headers.map(([k, v]) => row(k, v));
  const prepared = prepare(copy, { ...flat, ...vars.globals, ...vars.collection, ...vars.environment, ...vars.locals }, auth);
  if (runtime[key]?.cancelled) throw new Error('Cancelled');
  const response = await transport(prepared, true, key, saveTo);
  if (saveTo) response.savedTo = saveTo;
  response.base64 = btoa(response.body);
  response.body = utf8(response.body);
  const { base64, ...forScript } = response;
  await scripts('test', forScript);
  save();
  return { response, tests, logs, next };
}

const isSocket = req => /^wss?:\/\//i.test(req.url);
const isStream = req => active(req.headers).some(x => x.k.toLowerCase() === 'accept' && x.v.includes('text/event-stream'));
const streams = {};
function onStream(key, chunk) {
  streams[key]?.(Uint8Array.from(atob(chunk), c => c.charCodeAt(0)));
}

async function openStream(t, run) {
  if (run.socket) { run.socket.close(); return; }
  Object.assign(run, { messages: [], error: '', response: null });
  const key = uid();
  const log = (kind, text) => {
    run.messages.push({ kind, text });
    // keep long streams from growing without end
    if (run.messages.length > 1000) run.messages.shift();
    if (tab() === t) renderResponse();
  };
  const decoder = new TextDecoder();
  let buffer = '', inBody = false, closed = false;
  streams[key] = bytes => {
    buffer += decoder.decode(bytes, { stream: true });
    while (!inBody && buffer.includes('\r\n\r\n')) {
      const end = buffer.indexOf('\r\n\r\n');
      log('info', buffer.slice(0, buffer.indexOf('\r\n')));
      buffer = buffer.slice(end + 4);
      inBody = !buffer.startsWith('HTTP/');
    }
    if (!inBody) return;
    const events = buffer.split(/\r?\n\r?\n/);
    buffer = events.pop();
    events.filter(Boolean).forEach(event => log('received', event));
  };
  try {
    const { flat, auth, folders } = scopes(t.ref);
    const prepared = prepare(t.req, flat, auth);
    // no overall time limit: a stream stays open until stopped
    const config = curlConfig(prepared, cookieJar).replace(/^max-time = .*$/m, 'no-buffer');
    run.socket = { close: () => { closed = true; appStop(key); } };
    render();
    const { err } = await appStream(key, config);
    if (buffer) log('received', buffer);
    const message = err.replace(/\nMETA .*$/s, '').trim();
    if (message && !closed) run.error = message;
    log('info', 'Stream closed');
  } catch (e) { run.error = e.message; }
  delete streams[key];
  run.socket = null;
  if (tab() === t) { renderHead(); renderResponse(); }
}

async function send(saveTo = '') {
  const t = tab(), run = rt();
  if (/^wss?:\/\//i.test(resolveVars(t.req.url, scopes().flat))) return connectSocket(t, run);
  if (isStream(t.req)) return openStream(t, run);
  run.messages = null;
  if (run.busy) return;
  Object.assign(run, { busy: true, cancelled: false, error: '', response: null, tests: [], logs: [] });
  render();
  try {
    Object.assign(run, await execute(t.req, t.ref, t.id, saveTo));
    state.history.unshift({ id: uid(), time: Date.now(), code: run.response.code, req: structuredClone(t.req) });
    state.history.length = Math.min(state.history.length, 100);
  } catch (e) { run.error = run.cancelled ? 'Cancelled' : e.message; }
  run.busy = false;
  save();
  render();
}

async function sendAndDownload() {
  const path = await appPickSave('response');
  if (path) send(path);
}

function cancel() {
  rt().cancelled = true;
  appStop(tab().id);
}

// looks like a WebSocket to the code below, but runs on WinHTTP
const nativeSockets = {};
function nativeSocket(key, prepared) {
  const socket = nativeSockets[key] = { readyState: 0,
    send: text => appWsSend(key, text), close: () => appWsClose(key) };
  const lines = prepared.headers.filter(h => !/[\r\n:]/.test(h[0])).map(([k, v]) => `${k}: ${v}`).join('\r\n');
  appWsOpen(key, prepared.url, lines).then(error => {
    if (error) socket.onmessage({ data: error });
    delete nativeSockets[key];
    socket.onclose({ code: error ? 1006 : 1000 });
  });
  return socket;
}
function onSocket(key, kind, data) {
  const socket = nativeSockets[key];
  if (!socket) return;
  if (kind === 'open') { socket.readyState = 1; socket.onopen(); return; }
  const bytes = atob(data);
  socket.onmessage({ data: kind === 'text' ? utf8(bytes) : { size: bytes.length } });
}

function connectSocket(t, run) {
  if (run.socket) { run.socket.close(); return; }
  run.messages = [];
  run.error = '';
  const log = (kind, text) => { run.messages.push({ kind, text }); if (tab() === t) renderResponse(); };
  try {
    const { flat } = scopes(t.ref);
    const { auth } = scopes(t.ref);
    const prepared = prepare({ ...t.req, method: 'GET', bodyType: 'none' }, flat, auth);
    const protocols = prepared.headers.filter(h => h[0].toLowerCase() === 'sec-websocket-protocol')
      .flatMap(h => h[1].split(',')).map(x => x.trim()).filter(Boolean);
    const custom = prepared.headers.some(h => h[0].toLowerCase() !== 'sec-websocket-protocol');
    if (custom && window.appWsOpen) run.socket = nativeSocket(t.id, prepared);
    else {
      if (custom) log('info', 'Custom headers are only sent on Windows');
      run.socket = new WebSocket(resolveVars(t.req.url, flat), protocols);
    }
    run.socket.onopen = () => { log('info', 'Connected'); renderHead(); };
    run.socket.onmessage = e => log('received', typeof e.data === 'string' ? e.data : `binary, ${e.data.size} bytes`);
    run.socket.onerror = () => log('info', 'Connection error');
    run.socket.onclose = e => { log('info', `Disconnected (${e.code})`); run.socket = null; if (tab() === t) renderHead(); };
  } catch (e) { run.error = e.message; }
  render();
}

function saveRequest() {
  const t = tab();
  const path = t.ref && findPath(t.ref);
  if (path) {
    const node = path[path.length - 1];
    node.req = structuredClone(t.req);
    t.dirty = false;
    save();
    return render();
  }
  const folders = [];
  const walk = (nodes, prefix) => nodes.filter(n => n.items).forEach(n => { folders.push([n.id, prefix + n.name]); walk(n.items, prefix + n.name + ' / '); });
  walk(state.collections, '');
  const name = h('input', { value: t.name === 'Untitled' ? '' : t.name, placeholder: 'Request name' });
  let target = folders[0]?.[0] || '';
  modal('Save request',
    h('label', { className: 'field' }, h('span', { textContent: 'Name' }), name),
    h('label', { className: 'field' }, h('span', { textContent: 'Save to' }),
      select('Collection', folders.length ? folders : [['', 'New collection "My Collection"']], target, v => { target = v; })),
    btn('Save', () => {
      let folder = target && findPath(target).pop();
      if (!folder) state.collections.push(folder = { id: uid(), name: 'My Collection', items: [], auth: { type: 'none' }, vars: [] });
      const node = { id: uid(), name: name.value.trim() || t.req.url || 'Request', req: structuredClone(t.req) };
      folder.items.push(node);
      folder.closed = false;
      Object.assign(t, { ref: node.id, name: node.name, dirty: false });
      $('dialog').close();
      save();
      render();
    }, { className: 'primary' }));
  name.focus();
}

async function download(name, content) {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
  const problem = await appSaveFile(name.replace(/[\\/:*?"<>|]/g, '_'), btoa(binary));
  if (problem) ask(problem);
}

async function renameNode(node) {
  const name = (await ask('Name', node.name))?.trim();
  if (!name) return;
  node.name = name;
  state.tabs.filter(t => t.ref === node.id).forEach(t => { t.name = name; });
  save(); render();
}
async function deleteNode(node) {
  if (!await ask(`Delete "${node.name}"${node.items ? ' and everything inside it' : ''}?`)) return;
  const list = parentList(node.id);
  list.splice(list.indexOf(node), 1);
  state.tabs.filter(t => t.ref && !findPath(t.ref)).forEach(t => { t.ref = null; t.dirty = true; });
  save(); render();
}
function cloneNode(node) {
  const copy = structuredClone(node);
  const renew = n => { n.id = uid(); n.items?.forEach(renew); };
  renew(copy);
  copy.name += ' copy';
  return copy;
}

function folderSettings(folder) {
  const redraw = () => folderSettings(folder);
  const script = (key, label) => h('label', {}, label, h('textarea', { value: folder[key] || '', spellcheck: false, oninput: e => { folder[key] = e.target.value; save(); } }));
  modal(folder.name, h('b', { textContent: 'Authorization' }), authEditor(folder, save, redraw),
    h('b', { textContent: 'Variables' }), kvTable(folder.vars ||= [], save, { desc: false }),
    script('pre', 'Pre-request script'), script('test', 'Post-response script'));
}

function runner(folder) {
  const requests = [];
  const walk = n => n.items ? n.items.forEach(walk) : requests.push(n);
  walk(folder);
  const results = h('div');
  const count = h('input', { type: 'number', min: 1, max: 1000, value: 1, ariaLabel: 'Iterations' });
  let stop = false;
  const start = btn('Run', async () => {
    start.disabled = true;
    stop = false;
    results.replaceChildren();
    let passed = 0, failed = 0;
    const summary = h('b');
    results.append(summary);
    let steps = 0;
    for (let i = 0; i < Number(count.value) && !stop; i++) for (let at = 0; at < requests.length;) {
      if (stop || !$('dialog').open) { stop = true; break; }
      // setNextRequest can loop; this bounds it
      if (++steps > 1000 * requests.length) { stop = true; break; }
      const node = requests[at++];
      let text, tests = [];
      try {
        const out = await execute(node.req, node.id);
        tests = out.tests;
        if (out.next === null) at = requests.length;
        else if (out.next !== undefined) {
          const found = requests.findIndex(r => r.name === out.next);
          at = found < 0 ? requests.length : found;
        }
        text = `${node.req.method} ${node.name} · ${out.response.code} · ${out.response.time} ms`;
      } catch (e) { text = `${node.req.method} ${node.name} · ${e.message}`; failed++; }
      passed += tests.filter(x => x.ok).length;
      failed += tests.filter(x => !x.ok).length;
      results.append(h('div', { textContent: text }), ...tests.map(x => h('div', { className: x.ok ? 'ok' : 'bad', textContent: `   ${x.ok ? 'PASS' : 'FAIL'} ${x.name} ${x.error}` })));
      summary.textContent = `${passed} passed, ${failed} failed`;
    }
    start.disabled = false;
  }, { className: 'primary' });
  modal('Run ' + folder.name, h('div', { className: 'bar' }, h('span', { textContent: `${requests.length} requests, iterations:` }), count, start, btn('Stop', () => { stop = true; })), results);
}

function nodeMenu(e, node) {
  const newIn = child => { node.items.push(child); node.closed = false; save(); render(); };
  menu(e, [
    ...(node.items ? [
      ['Add request', () => newIn({ id: uid(), name: 'New Request', req: newRequest() })],
      ['Add folder', () => newIn({ id: uid(), name: 'New Folder', items: [], vars: [] })],
      ['Run', () => runner(node)],
      ['Auth, variables, scripts', () => folderSettings(node)],
      ['Generate docs', () => download(node.name + '.md', toMarkdown(node))],
      ['Export', () => download(node.name + '.postman_collection.json', JSON.stringify(exportCollection(node), null, 2))],
      ...(state.collections.includes(node) ? node.dir
        ? [['Reload from folder', () => { delete folders[node.id]; readFolder(node); }], ['Stop syncing', () => { delete node.dir; delete folders[node.id]; save(); }]]
        : [['Sync to folder', () => syncToFolder(node)]] : []),
    ] : []),
    ['Rename', () => renameNode(node)],
    ['Duplicate', () => {
      const list = parentList(node.id), copy = cloneNode(node);
      delete copy.dir; // two collections must not write into one folder
      delete copy.file;
      list.splice(list.indexOf(node) + 1, 0, copy); save(); render();
    }],
    ...(node.examples ? [['Clear examples', () => { delete node.examples; save(); }]] : []),
    ['Delete', () => deleteNode(node)],
  ]);
}

function renderSide() {
  document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.view === state.view));
  const side = $('side');
  if (state.view === 'collections') {
    const filter = h('input', { placeholder: 'Filter', ariaLabel: 'Filter', value: view.filter || '', className: 'grow' });
    const list = h('div');
    const matches = n => !view.filter || n.name.toLowerCase().includes(view.filter.toLowerCase()) || n.items?.some(matches);
    const draw = n => {
      if (!matches(n)) return null;
      const label = n.items ? [icon(n.closed && !view.filter ? 'right' : 'down'), ' ' + n.name]
        : [h('span', { className: 'm ' + n.req.method, textContent: n.req.method }), n.name];
      const main = btn('', () => { if (n.items) { n.closed = !n.closed; save(); draw2(); } else openNode(n); }, { className: 'flat' });
      main.append(...label);
      const item = h('div', { className: 'item' + (n.id === tab().ref ? ' on' : '') }, main,
        iconBtn('more', e => nodeMenu(e, n), { className: 'flat more', ariaLabel: 'Actions for ' + n.name }));
      return n.items ? h('div', {}, item, (!n.closed || view.filter) && h('div', { className: 'kids' }, n.items.map(draw))) : item;
    };
    const draw2 = () => list.replaceChildren(...state.collections.map(draw).filter(Boolean),
      ...(state.collections.length ? [] : [h('p', { className: 'dim', textContent: 'No collections yet. Press the plus button or Import.' })]));
    filter.oninput = () => { view.filter = filter.value; draw2(); };
    draw2();
    side.replaceChildren(h('div', { className: 'url' }, iconBtn('plus', async () => {
      const name = (await ask('Collection name', 'New Collection'))?.trim();
      if (name) { state.collections.push({ id: uid(), name, items: [], auth: { type: 'none' }, vars: [] }); save(); render(); }
    }, { className: 'flat', ariaLabel: 'New collection' }), filter), list);
  } else if (state.view === 'environments') {
    const edit = (title, rows, extra) => modal(title, kvTable(rows, save, { desc: false }), extra || []);
    side.replaceChildren(
      iconBtn('plus', async () => {
        const name = (await ask('Environment name', 'New Environment'))?.trim();
        if (name) { const env = { id: uid(), name, vars: [] }; state.environments.push(env); state.env = env.id; save(); render(); edit(name, env.vars); }
      }, { className: 'flat' }, 'New environment'),
      h('div', { className: 'item' }, btn('Globals', () => edit('Globals', state.globals), { className: 'flat' })),
      ...state.environments.map(env => h('div', { className: 'item' + (env.id === state.env ? ' on' : '') },
        btn(env.name, () => edit(env.name, env.vars), { className: 'flat' }),
        iconBtn('more', e => menu(e, [
          ['Set active', () => { state.env = env.id; save(); render(); }],
          ['Rename', async () => { const n = (await ask('Name', env.name))?.trim(); if (n) { env.name = n; save(); render(); } }],
          ['Export', () => download(env.name + '.postman_environment.json', JSON.stringify({ name: env.name, values: env.vars.map(r => ({ key: r.k, value: r.v, enabled: r.on })) }, null, 2))],
          ['Delete', async () => { if (await ask(`Delete environment "${env.name}"?`)) { state.environments.splice(state.environments.indexOf(env), 1); if (state.env === env.id) state.env = ''; save(); render(); } }],
        ]), { className: 'flat more', ariaLabel: 'Actions for ' + env.name }))));
  } else {
    side.replaceChildren(
      btn('Clear history', async () => { if (await ask('Clear all history?')) { state.history = []; save(); render(); } }, { className: 'flat' }),
      ...state.history.map(entry => {
        const b = btn('', () => openTab(newTab(structuredClone(entry.req))), { className: 'flat', title: new Date(entry.time).toLocaleString() });
        b.append(h('span', { className: 'm ' + entry.req.method, textContent: entry.req.method }), `${entry.code} ${entry.req.url}`);
        return h('div', { className: 'item' }, b);
      }));
  }
}

function renderTabs() {
  $('tabs').replaceChildren(...state.tabs.map(t => {
    const b = btn('', () => { state.active = t.id; render(); }, { className: 'flat' });
    b.append(h('span', { className: 'm ' + t.req.method, textContent: t.req.method }), (t.name === 'Untitled' && t.req.url) || t.name, t.dirty ? icon('dot') : '');
    return h('div', { className: 'tab' + (t.id === state.active ? ' on' : '') }, b, iconBtn('close', () => closeTab(t), { className: 'flat', ariaLabel: 'Close tab' }));
  }));
}

function renderHead() {
  const t = tab(), req = t.req, run = rt();
  const socket = isSocket(req), live = socket || isStream(req);
  const path = (t.ref && findPath(t.ref)) || [];
  const url = h('input', { id: 'url', value: req.url, placeholder: 'Enter URL or paste a cURL command', ariaLabel: 'URL', spellcheck: false,
    oninput: () => {
      req.url = url.value;
      req.params = [...parseParams(req.url), ...req.params.filter(p => !p.on)];
      changed();
      if (view.req === 'Params') renderRequest();
      if (/^wss?:\/\//i.test(req.url) !== socket) { renderHead(); $('url').focus(); }
    },
    onpaste: e => {
      const text = e.clipboardData.getData('text').trim();
      if (!text.startsWith('curl ')) return;
      e.preventDefault();
      try {
        const { ignored, ...parsed } = fromCurl(text);
        t.req = parsed;
        changed(); render();
        if (ignored) ask('These curl options were not imported: ' + ignored.join(' '));
      } catch (error) { ask(error.message); }
    },
    onkeydown: e => { if (e.key === 'Enter') send(); } });
  $('reqhead').replaceChildren(
    h('div', { className: 'bar' },
      h('span', { className: 'dim', textContent: path.slice(0, -1).map(n => n.name + ' / ').join('') }),
      h('b', { textContent: t.name }), h('span', { className: 'grow' }),
      iconBtn('code', showCode, {}, 'Code'), iconBtn('save', saveRequest, { id: 'save' }, 'Save')),
    h('div', { className: 'bar' },
      h('div', { className: 'url' }, select('Method', ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].concat(
        ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(req.method) ? [] : [req.method]),
        req.method, v => { req.method = v; changed(); renderTabs(); }), url),
      run.busy ? btn('Cancel', cancel, { id: 'cancel', className: 'primary' })
        : btn(live ? (run.socket ? 'Disconnect' : 'Connect') : 'Send', () => send(), { id: 'send', className: 'primary' }),
      !live && !run.busy && iconBtn('down', e => menu(e, [['Send and download', sendAndDownload]]), { ariaLabel: 'Send options' })));
}

function showCode() {
  let lang = 'cURL';
  const out = h('textarea', { readOnly: true, rows: 16, ariaLabel: 'Code' });
  const draw = () => {
    try {
      const { flat, auth } = scopes();
      const prepared = prepare(tab().req, flat, auth);
      const extra = extensionsOf('code').find(x => x.name === lang);
      out.value = extra ? extra.run(prepared) : codeSnippet(lang, prepared);
    } catch (e) { out.value = e.message; }
  };
  draw();
  modal('Code snippet', select('Language', ['cURL', 'JavaScript', 'Python', ...extensionsOf('code').map(x => x.name)], lang, v => { lang = v; draw(); }), out,
    btn('Copy', () => copy(out.value)));
}

function renderRequest() {
  const t = tab(), req = t.req;
  const count = rows => active(rows).length;
  const labels = { Params: count(req.params), Authorization: '', Headers: count(req.headers), Body: req.bodyType === 'none' ? '' : '•', Scripts: req.pre || req.test ? '•' : '', Settings: '' };
  $('reqtabs').replaceChildren(...Object.entries(labels).map(([name, mark]) =>
    btn(name + (mark ? ` (${mark})` : ''), () => { view.req = name; renderRequest(); }, { className: view.req === name ? 'on' : '' })));
  const pane = $('reqpane');
  const area = (key, label, placeholder = '') => h('textarea', { value: req[key], placeholder, ariaLabel: label, spellcheck: false,
    oninput: e => { req[key] = e.target.value; changed(); },
    onkeydown: e => { if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); document.execCommand('insertText', false, '  '); } } });
  const filePicker = (label, get, set) => h('div', { className: 'bar' }, h('span', { textContent: label }),
    btn(get() || 'Select file…', async () => { const p = await appPickFile(); if (p) { set(p); changed(); renderRequest(); } }),
    get() && iconBtn('close', () => { set(''); changed(); renderRequest(); }, { className: 'flat', ariaLabel: 'Remove file' }));

  let content;
  if (view.req === 'Params') content = [kvTable(req.params, () => { req.url = buildUrl(req.url, req.params); $('url').value = req.url; changed(); })];
  if (view.req === 'Authorization') content = [authEditor(req, changed, renderRequest)];
  if (view.req === 'Headers') content = [kvTable(req.headers, () => { changed(); if ($('send') && isStream(req) !== ($('send').textContent !== 'Send')) renderHead(); })];
  if (view.req === 'Body') {
    const radios = h('div', { className: 'radios' }, ['none', 'form-data', 'urlencoded', 'raw', 'binary', 'graphql'].map(type => h('label', {},
      h('input', { type: 'radio', name: 'body', checked: req.bodyType === type, onchange: () => { req.bodyType = type; changed(); renderRequest(); } }),
      { urlencoded: ' x-www-form-urlencoded', graphql: ' GraphQL' }[type] || ' ' + type)),
      req.bodyType === 'raw' && select('Raw type', ['JSON', 'Text', 'XML', 'HTML', 'JavaScript'], req.rawType, v => { req.rawType = v; changed(); }),
      req.bodyType === 'raw' && req.rawType === 'JSON' && btn('Beautify', () => { req.raw = prettyJson(req.raw); changed(); renderRequest(); }, { className: 'flat' }));
    content = [radios,
      req.bodyType === 'form-data' && kvTable(req.form, changed, { files: true }),
      req.bodyType === 'urlencoded' && kvTable(req.urlencoded, changed),
      req.bodyType === 'raw' && area('raw', 'Body'),
      req.bodyType === 'binary' && filePicker('File', () => req.binary, p => { req.binary = p; }),
      req.bodyType === 'graphql' && area('gqlQuery', 'GraphQL query', 'query { ... }'),
      req.bodyType === 'graphql' && area('gqlVars', 'GraphQL variables', '{ "id": 1 }')];
  }
  if (view.req === 'Scripts') content = [
    h('span', { textContent: 'Pre-request' }), area('pre', 'Pre-request script', 'pm.environment.set("time", Date.now());'),
    h('span', { textContent: 'Post-response (tests)' }), area('test', 'Post-response script', 'pm.test("status is 200", () => pm.response.to.have.status(200));')];
  if (view.req === 'Settings') {
    const s = req.settings;
    const check = (key, label) => h('label', {}, h('input', { type: 'checkbox', checked: s[key], onchange: e => { s[key] = e.target.checked; changed(); } }), ' ' + label);
    const text = (key, label) => h('label', { className: 'field' }, h('span', { textContent: label }), h('input', { value: s[key], oninput: e => { s[key] = e.target.value; changed(); } }));
    content = [check('redirect', 'Follow redirects'), check('verify', 'Verify SSL certificates'), text('timeout', 'Timeout (seconds)'), text('proxy', 'Proxy URL'),
      filePicker('Client certificate', () => s.cert, p => { s.cert = p; }), filePicker('Client key', () => s.key, p => { s.key = p; })];
  }
  pane.replaceChildren(...content.filter(Boolean));
}

function highlight(text, term) {
  if (!term) return [text];
  const parts = [], lower = text.toLowerCase(), find = term.toLowerCase();
  let from = 0;
  for (let at; parts.length < 2000 && (at = lower.indexOf(find, from)) >= 0; from = at + find.length)
    parts.push(text.slice(from, at), h('mark', { textContent: text.slice(at, at + find.length) }));
  return [...parts, text.slice(from)];
}

function renderResponse() {
  const run = rt(), box = $('respane'), res = run.response;
  if (run.messages) {
    const input = h('input', { className: 'grow', placeholder: 'Message', ariaLabel: 'Message' });
    const post = () => {
      if (run.socket?.readyState !== 1 || !input.value) return;
      run.socket.send(input.value);
      run.messages.push({ kind: 'sent', text: input.value });
      renderResponse();
    };
    input.onkeydown = e => { if (e.key === 'Enter') post(); };
    box.replaceChildren(isSocket(tab().req) ? h('div', { className: 'bar' }, input, btn('Send message', post)) : '',
      h('div', { className: 'pane' }, run.error && h('div', { className: 'bad', textContent: run.error }),
        [...run.messages].reverse().map(m => h('div', { className: 'mono', textContent: `${m.kind}: ${m.text}` }))));
    return;
  }
  if (!res) {
    box.replaceChildren(h('div', { className: 'empty', role: 'status' }, run.busy ? 'Sending…' : run.error
      ? h('span', { className: 'bad', textContent: run.error }) : 'Press Send (Ctrl+Enter) to get a response'));
    return;
  }
  const failed = run.tests.filter(x => !x.ok).length;
  const names = { Body: 'Body', Cookies: `Cookies (${res.cookies.length})`, Headers: `Headers (${res.headers.length})`,
    Tests: `Test Results (${run.tests.length - failed}/${run.tests.length})`, Console: 'Console',
    ...Object.fromEntries(extensionsOf('response').map(x => [x.name, x.name])) };
  if (!(view.res in names)) view.res = 'Body';
  const size = res.size < 1024 ? res.size + ' B' : (res.size / 1024).toFixed(1) + ' KB';
  const head = h('div', { className: 'subtabs' },
    Object.entries(names).map(([k, v]) => btn(v, () => { view.res = k; renderResponse(); }, { className: view.res === k ? 'on' : '' })),
    h('span', { className: 'grow' }),
    h('b', { id: 'status', role: 'status', className: res.code < 400 ? 'ok' : 'bad', textContent: `${res.code} ${res.status}` }),
    h('span', { className: 'dim', textContent: `${res.time} ms · ${size}` }));
  const pane = h('div', { className: 'pane' });
  if (res.savedTo) pane.append(h('div', { textContent: 'Body saved to ' + res.savedTo }));
  if (res.cut) pane.append(h('div', { id: 'cut', className: 'bad', textContent: 'Reply is larger than 10 MB. Only the first 10 MB was kept, also in Copy and Save.' }));
  else if (view.res === 'Body' && res.body.length > 2e6)
    pane.append(h('div', { className: 'dim', textContent: 'Large reply: the view shows the first 2 MB. Save to file keeps all of it.' }));
  const table = (cols, rows) => h('table', {}, h('tr', {}, cols.map(c => h('th', { textContent: c }))),
    rows.map(r => h('tr', {}, r.map(c => h('th', { textContent: c })))));
  if (view.res === 'Headers') pane.append(table(['Key', 'Value'], res.headers));
  if (view.res === 'Cookies') pane.append(table(['Name', 'Value', 'Attributes'], res.cookies.map(c => [c.name, c.value, c.attributes])),
    btn('Clear stored cookies', () => appClearCookies()));
  if (view.res === 'Tests') pane.append(...run.tests.map(x => h('div', { className: x.ok ? 'ok' : 'bad', textContent: `${x.ok ? 'PASS' : 'FAIL'}  ${x.name}  ${x.error}` })),
    run.tests.length ? '' : h('span', { className: 'dim', textContent: 'No tests. Add some under Scripts.' }));
  const custom = extensionsOf('response').find(x => x.name === view.res);
  if (custom) {
    try { pane.append(custom.run(res)); } catch (e) { pane.append(h('div', { className: 'bad', textContent: e.message })); }
  }
  if (view.res === 'Console') pane.append(...run.logs.map(l => h('div', { className: 'mono', textContent: l })));
  if (view.res === 'Body') {
    const type = res.headers.find(x => x[0].toLowerCase() === 'content-type')?.[1].split(';')[0] || '';
    const pre = h('pre', { id: 'body', tabIndex: 0, ariaLabel: 'Response body' });
    const draw = () => {
      // big replies are shown raw and cut, or the window freezes
      const big = res.body.length > 2e6;
      const text = view.mode === 'Pretty' && !big ? prettyJson(res.body) : res.body.slice(0, 2e6);
      pre.replaceChildren(...highlight(text, view.search));
    };
    let shown = pre;
    if (view.mode === 'Preview') {
      shown = type.startsWith('image/') ? h('img', { src: `data:${type};base64,${res.base64}`, alt: 'Response image', style: 'max-width:100%;align-self:flex-start' })
        : h('iframe', { sandbox: '', srcdoc: `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` + res.body, title: 'Preview', style: 'flex:1;min-height:200px;background:#fff;border:0' });
    } else draw();
    pane.append(h('div', { className: 'bar' },
      select('View', ['Pretty', 'Raw', 'Preview'], view.mode, v => { view.mode = v; renderResponse(); }),
      h('span', { className: 'dim', textContent: type }), h('span', { className: 'grow' }),
      h('input', { placeholder: 'Search', ariaLabel: 'Search response', value: view.search, oninput: e => { view.search = e.target.value; draw(); } }),
      btn('Copy', () => copy(res.body)),
      tab().ref && btn('Save as example', () => saveExample(res)),
      btn('Save to file', () => download('response' + ({ 'application/json': '.json', 'text/html': '.html', 'image/png': '.png', 'image/jpeg': '.jpg', 'application/pdf': '.pdf' }[type] || '.txt'),
        Uint8Array.from(atob(res.base64), c => c.charCodeAt(0))))), shown);
  }
  box.replaceChildren(head, pane);
}

function render() {
  document.documentElement.classList.toggle('light', state.light);
  $('env').replaceChildren(h('option', { value: '', textContent: 'No Environment' }), ...state.environments.map(e => h('option', { value: e.id, textContent: e.name })));
  $('env').value = state.env;
  renderTabs(); renderSide(); renderHead(); renderRequest(); renderResponse();
  save();
}

function importText(text) {
  text = text.trim();
  if (text.startsWith('curl ')) {
    const { ignored, ...req } = fromCurl(text);
    openTab(newTab(req));
    if (ignored) ask('These curl options were not imported: ' + ignored.join(' '));
    return;
  }
  const json = JSON.parse(text);
  let fromPlugin = null;
  for (const x of extensionsOf('import')) if ((fromPlugin = x.run(json))) break;
  const { collection, environment: env } = fromPlugin ? { collection: fromPlugin } : importPostman(json);
  if (collection) {
    state.collections.push(collection);
    state.view = 'collections';
    const scripted = n => !!(n.pre || n.test || n.req?.pre || n.req?.test || n.items?.some(scripted));
    if (scripted(collection)) ask('This collection has scripts. They run when you send its requests and can make network requests, so check them if you do not trust the source.');
  }
  else { state.environments.push(env); state.view = 'environments'; }
  render();
}

function saveExample(res) {
  const node = findPath(tab().ref)?.at(-1);
  if (!node) return;
  const example = { name: `${res.code} ${res.status}`, code: res.code, status: res.status,
    originalRequest: { method: tab().req.method, url: { raw: tab().req.url } },
    header: res.headers.filter(h => h[0].toLowerCase() !== 'set-cookie').map(([key, value]) => ({ key, value })), body: res.body };
  node.examples = [...(node.examples || []).filter(x => x.code !== res.code), example];
  save();
  ask('Saved. Export the collection and serve it with node cli/mock.mjs.');
}

function showImport() {
  const text = h('textarea', { rows: 10, placeholder: 'Paste a cURL command, Postman JSON or OpenAPI JSON', ariaLabel: 'Import text', id: 'importtext' });
  const run = source => { try { importText(source); $('dialog').close(); } catch (e) { ask('Import failed: ' + e.message); } };
  const file = h('input', { type: 'file', accept: '.json', multiple: true, ariaLabel: 'Import files',
    onchange: async () => { for (const f of file.files) run(await f.text()); } });
  modal('Import (Postman v2.1, OpenAPI JSON, cURL)', file, text, btn('Import text', () => run(text.value), { className: 'primary', id: 'doimport' }),
    btn('Open folder', () => { $('dialog').close(); openFolder(); }, { id: 'openfolder' }));
}

// Ctrl+K: find any saved request by name, method or URL
function quickOpen() {
  const all = [];
  const walk = (nodes, prefix) => nodes.forEach(n => n.items ? walk(n.items, prefix + n.name + ' / ')
    : all.push({ node: n, label: `${n.req.method}  ${prefix}${n.name}`, text: `${n.req.method} ${prefix}${n.name} ${n.req.url}`.toLowerCase() }));
  walk(state.collections, '');
  const list = h('div', { className: 'pane' });
  let found = [];
  const open = entry => { $('dialog').close(); openNode(entry.node); };
  const draw = () => {
    const words = input.value.toLowerCase().split(/\s+/);
    found = all.filter(e => words.every(w => e.text.includes(w))).slice(0, 50);
    list.replaceChildren(...found.map(e => btn(e.label, () => open(e), { className: 'flat' })));
  };
  const input = h('input', { placeholder: 'Search requests', ariaLabel: 'Search requests', oninput: draw,
    onkeydown: e => { if (e.key === 'Enter' && found[0]) { e.preventDefault(); open(found[0]); } } });
  draw();
  modal('Open request', input, list);
  input.focus();
}

// Plugins are JavaScript files the user installs by hand. They run with the app's own rights.
let installed = {};
const extensions = []; // { plugin, kind, name, run }

function pluginApi(plugin) {
  const add = kind => (name, run) => extensions.push({ plugin, kind, name, run });
  return { addTool: add('tool'), addResponseTab: add('response'), addCodeLanguage: add('code'), addImporter: add('import'),
    h, btn, modal, ask, download, row, newRequest, uid, resolveVars, prettyJson, prepare, transport, execute, scopes, utf8, render,
    grpcurl: async (args, input = '') => {
      const { out, err } = await appGrpcurl(JSON.stringify(args.map(String).filter(Boolean)), input);
      return { out: utf8(atob(out)), err };
    },
    pickFile: () => appPickFile(),
    state: () => state, current: () => ({ req: tab().req, ref: tab().ref, response: rt().response }) };
}
const extensionsOf = kind => extensions.filter(e => e.kind === kind);

function unloadPlugin(name) {
  for (let i = extensions.length - 1; i >= 0; i--) if (extensions[i].plugin === name) extensions.splice(i, 1);
}
function loadPlugin(name, source) {
  unloadPlugin(name);
  try { new Function('SM', source)(pluginApi(name)); }
  catch (e) { unloadPlugin(name); return e.message; }
  return '';
}
async function installPlugin(name, source) {
  const problem = loadPlugin(name, source);
  if (problem) return ask(`${name} did not load: ${problem}`);
  installed[name] = source;
  if (!await appSavePlugins(JSON.stringify(installed))) ask('The plugin could not be saved');
}

function showPlugins() {
  const file = h('input', { type: 'file', accept: '.js', multiple: true, ariaLabel: 'Plugin files', onchange: async () => {
    const files = [...file.files];
    $('dialog').close();
    if (!await ask('A plugin can read your requests and tokens, send data anywhere and write files you pick. Install only plugins you trust.')) return;
    for (const f of files) await installPlugin(f.name, await f.text());
    render();
    showPlugins();
  } });
  modal('Plugins', h('div', { className: 'dim', textContent: 'Add .js plugin files.' }), file,
    ...Object.keys(installed).map(name => h('div', { className: 'bar' }, h('span', { className: 'grow', textContent: name }),
      btn('Remove', async () => {
        unloadPlugin(name);
        delete installed[name];
        await appSavePlugins(JSON.stringify(installed));
        render();
        showPlugins();
      }))));
}

async function start() {
  const stored = await appLoad();
  cookieJar = stored.cookieJar;
  try { state = stored.data ? { ...freshState(), ...JSON.parse(stored.data) } : freshState(); }
  catch {
    await appBackup();
    ask('The data file was damaged. A copy was kept as data.json.bak and a new one was started.');
    state = freshState();
  }
  try { installed = JSON.parse(await appLoadPlugins() || '{}'); } catch { installed = {}; }
  const broken = Object.entries(installed).map(([name, source]) => [name, loadPlugin(name, source)]).filter(p => p[1]);
  $('tools').onclick = e => menu(e, [...extensionsOf('tool').map(x => [x.name, async () => {
    try { await x.run(); } catch (error) { ask(`${x.name}: ${error.message}`); }
  }]), ['Plugins…', showPlugins]]);
  $('new').onclick = $('newtab').onclick = () => openTab(newTab());
  $('import').onclick = showImport;
  $('env').onchange = () => { state.env = $('env').value; save(); renderSide(); };
  $('theme').onclick = () => { state.light = !state.light; render(); };
  document.querySelectorAll('nav button').forEach(b => { b.onclick = () => { state.view = b.dataset.view; render(); }; });
  addEventListener('keydown', e => {
    if ($('dialog').open || $('ask').open) return;
    if (e.ctrlKey || e.metaKey) {
      if (e.key === 'Enter') { e.preventDefault(); send(); }
      if (e.code === 'KeyK') { e.preventDefault(); quickOpen(); }
      if (e.code === 'KeyS') { e.preventDefault(); saveRequest(); }
      if (e.code === 'KeyT') { e.preventDefault(); openTab(newTab()); }
      if (e.code === 'KeyW') { e.preventDefault(); closeTab(tab()); }
    }
  });
  render();
  for (const c of state.collections) if (c.dir) await readFolder(c);
  // pick up changes made outside, such as a git pull
  addEventListener('focus', async () => {
    await flush();
    for (const c of state.collections) if (c.dir) await readFolder(c, true);
  });
  if (broken.length) ask('Some plugins did not load: ' + broken.map(p => p.join(': ')).join(', '));
}
start();
