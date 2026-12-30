// Pure logic (no DOM), shared by the app and core.test.mjs.
const uid = () => Math.random().toString(36).slice(2, 10);
const row = (k = '', v = '', extra = {}) => ({ k, v, d: '', on: true, ...extra });
const active = rows => (rows || []).filter(r => r.on && r.k);

const newRequest = () => ({
  method: 'GET', url: '', params: [], headers: [], auth: { type: 'inherit' },
  bodyType: 'none', raw: '', rawType: 'JSON', form: [], urlencoded: [], binary: '',
  gqlQuery: '', gqlVars: '', pre: '', test: '',
  settings: { redirect: true, verify: true, timeout: 120, proxy: '', cert: '', key: '' },
});

const dynamic = {
  $guid: () => crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'
    .replace(/[018]/g, c => (c ^ (Math.random() * 16 >> c / 4)).toString(16)),
  $randomUUID: () => dynamic.$guid(),
  $timestamp: () => String(Math.floor(Date.now() / 1000)),
  $isoTimestamp: () => new Date().toISOString(),
  $randomInt: () => String(Math.floor(Math.random() * 1001)),
};

function resolveVars(text, vars, depth = 0) {
  return String(text ?? '').replace(/\{\{([^{}]+)\}\}/g, (match, name) => {
    if (dynamic[name]) return dynamic[name]();
    if (!Object.hasOwn(vars, name)) return match;
    // depth limit stops {{a}} -> {{b}} -> {{a}}
    return depth < 5 ? resolveVars(vars[name], vars, depth + 1) : vars[name];
  });
}

// Later scopes win: globals < collection and folders < environment < script locals.
const mergeVars = (...scopes) => Object.fromEntries(scopes.flatMap(s => active(s).map(r => [r.k, r.v])));

const parseParams = url => {
  const q = url.split('#')[0].split('?').slice(1).join('?');
  return q ? q.split('&').map(p => {
    const i = p.indexOf('=');
    return i < 0 ? row(p, '') : row(p.slice(0, i), p.slice(i + 1));
  }) : [];
};

function buildUrl(url, params) {
  const [beforeHash, ...hash] = url.split('#');
  const esc = s => s.replace(/&/g, '%26').replace(/#/g, '%23');
  const q = params.filter(r => r.on && (r.k || r.v))
    .map(r => esc(r.k).replace(/=/g, '%3D') + (r.v === '' ? '' : '=' + esc(r.v))).join('&');
  return beforeHash.split('?')[0] + (q ? '?' + q : '') + (hash.length ? '#' + hash.join('#') : '');
}

const quote = s => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  .replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';
const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

// Turns a saved request into what actually goes on the wire.
function prepare(req, vars, inheritedAuth) {
  const R = s => resolveVars(s, vars);
  let url = R(req.url.trim());
  if (!url) throw new Error('Enter a URL');
  if (!url.includes('://')) url = 'http://' + url;
  const headers = active(req.headers).map(h => [R(h.k).trim(), R(h.v).replace(/[\r\n]+/g, ' ')]);
  const has = name => headers.some(h => h[0].toLowerCase() === name.toLowerCase());
  const add = (name, value) => { if (!has(name)) headers.push([name, value]); };
  const extra = [];

  const auth = req.auth.type === 'inherit' ? inheritedAuth || { type: 'none' } : req.auth;
  const a = Object.fromEntries(Object.entries(auth).map(([k, v]) => [k, R(v)]));
  if (a.type === 'bearer' && a.token) add('Authorization', 'Bearer ' + a.token);
  if (a.type === 'oauth2' && a.token) add('Authorization', 'Bearer ' + a.token);
  if (a.type === 'basic') add('Authorization', 'Basic ' + b64(`${a.username || ''}:${a.password || ''}`));
  if (a.type === 'apikey' && a.key) {
    if (a.in === 'query') url = buildUrl(url, [...parseParams(url), row(a.key, a.value || '')]);
    else add(a.key, a.value || '');
  }
  if (a.type === 'digest' || a.type === 'ntlm') extra.push([a.type], ['user', `${a.username || ''}:${a.password || ''}`]);
  if (a.type === 'aws') {
    extra.push(['aws-sigv4', `aws:amz:${a.region || 'us-east-1'}:${a.service || 'execute-api'}`],
      ['user', `${a.accessKey || ''}:${a.secretKey || ''}`]);
    if (a.sessionToken) add('X-Amz-Security-Token', a.sessionToken);
  }

  let data = null;
  const form = [];
  if (a.type === 'oauth1') {
    const signed = req.bodyType === 'urlencoded' ? active(req.urlencoded).map(r => [R(r.k), R(r.v)]) : [];
    add('Authorization', oauth1Header(req.method, url, signed, a));
  }
  if (req.bodyType === 'raw' && req.raw) {
    data = R(req.raw);
    add('Content-Type', { JSON: 'application/json', XML: 'application/xml', HTML: 'text/html',
      JavaScript: 'application/javascript', Text: 'text/plain' }[req.rawType]);
  } else if (req.bodyType === 'urlencoded') {
    data = active(req.urlencoded).map(r => `${encodeURIComponent(R(r.k))}=${encodeURIComponent(R(r.v))}`).join('&');
    add('Content-Type', 'application/x-www-form-urlencoded');
  } else if (req.bodyType === 'graphql') {
    let variables = {};
    const text = R(req.gqlVars).trim();
    if (text) try { variables = JSON.parse(text); } catch { throw new Error('GraphQL variables are not valid JSON'); }
    data = JSON.stringify({ query: R(req.gqlQuery), variables });
    add('Content-Type', 'application/json');
  } else if (req.bodyType === 'form-data') {
    for (const r of active(req.form)) form.push(r.type === 'file' ? { k: R(r.k), file: r.v } : { k: R(r.k), v: R(r.v) });
  }
  url = url.replace(/[^\x21-\x7E]/gu, c => encodeURIComponent(c));
  return { method: req.method, url, headers, data, form, extra,
    binary: req.bodyType === 'binary' ? req.binary : '', settings: req.settings };
}

function curlConfig(p, cookieJar) {
  const s = p.settings;
  const lines = ['silent', 'show-error', 'include', 'globoff', 'compressed',
    'proto = "=http,https"', 'max-time = ' + (Number(s.timeout) || 120), 'url = ' + quote(p.url)];
  const set = (name, value) => lines.push(`${name} = ${quote(value)}`);
  if (s.redirect) lines.push('location');
  if (!s.verify) lines.push('insecure');
  if (s.proxy) set('proxy', s.proxy);
  if (s.cert) set('cert', s.cert);
  if (s.key) set('key', s.key);
  if (cookieJar) { set('cookie', cookieJar); set('cookie-jar', cookieJar); }
  const hasBody = p.data !== null || p.form.length || p.binary;
  if (p.method === 'HEAD') lines.push('head');
  else if (p.method !== (hasBody ? 'POST' : 'GET')) set('request', p.method);
  for (const [k, v] of p.headers) {
    // "@file" would make curl read a local file into a header
    if (k.startsWith('@')) throw new Error('A header cannot start with @');
    set('header', v === '' ? `${k};` : `${k}: ${v}`);
  }
  if (p.data !== null) set('data-raw', p.data);
  for (const f of p.form) {
    if (f.file !== undefined) {
      if (f.file) set('form', `${f.k}=@"${f.file.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);
    } else set('form-string', `${f.k}=${f.v}`);
  }
  if (p.binary) {
    set('data-binary', '@' + p.binary);
    if (!p.headers.some(h => h[0].toLowerCase() === 'content-type')) set('header', 'Content-Type: application/octet-stream');
  }
  for (const [k, v] of p.extra) v === undefined ? lines.push(k) : set(k, v);
  lines.push('write-out = "%{stderr}\\nMETA %{http_code} %{time_total} %{size_download}"');
  return lines.join('\n') + '\n';
}

// `out` is the raw reply as a byte string (one char per byte), as atob() returns it.
function parseReply(out, err) {
  const meta = err.match(/\nMETA (\d+) ([\d.]+) (\d+)\s*$/);
  if (!meta || meta[1] === '000') throw new Error(err.replace(/\nMETA .*$/, '').trim() || 'Request failed');
  const [, code, seconds, size] = meta;
  let rest = out, head = '';
  const cookies = [];
  // skip the header blocks of proxies, redirects, auth challenges and "100 Continue"
  while (/^HTTP\/[\d.]+ \d{3}/.test(rest)) {
    const end = rest.indexOf('\r\n\r\n');
    head = end < 0 ? rest : rest.slice(0, end);
    rest = end < 0 ? '' : rest.slice(end + 4);
    for (const m of head.matchAll(/^set-cookie:\s*([^=;\r\n]+)=([^;\r\n]*)(.*)$/gim))
      cookies.push({ name: m[1], value: m[2], attributes: m[3].replace(/^;\s*/, '') });
    if (head.split(/\s+/)[1] === code) break;
  }
  const [statusLine, ...lines] = head.split('\r\n');
  const headers = lines.map(l => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]);
  return { code: Number(code), status: statusLine.split(' ').slice(2).join(' '), time: Math.round(seconds * 1000),
    size: Number(size), headers, cookies, body: rest };
}

// Re-indents JSON text without parsing numbers, so big integers stay exact.
function prettyJson(text) {
  try { JSON.parse(text); } catch { return text; }
  let out = '', depth = 0;
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g) || [];
  const nl = () => '\n' + '  '.repeat(depth);
  tokens.forEach((t, i) => {
    if (t === '{' || t === '[') {
      out += t;
      if (tokens[i + 1] !== '}' && tokens[i + 1] !== ']') { depth++; out += nl(); }
    } else if (t === '}' || t === ']') {
      if (tokens[i - 1] !== '{' && tokens[i - 1] !== '[') { depth--; out += nl(); }
      out += t;
    } else out += t === ',' ? ',' + nl() : t === ':' ? ': ' : t;
  });
  return out;
}

function splitShell(text) {
  const words = [];
  const re = /\$'((?:\\.|[^'\\])*)'|'([^']*)'|"((?:\\.|[^"\\])*)"|\\\r?\n|\\(.)|(\s+)|([^\s'"\\$]+|\$)/g;
  let word = null;
  for (const m of text.matchAll(re)) {
    const [, ansi, single, double, escaped, space, plain] = m;
    if (space) { if (word !== null) words.push(word); word = null; continue; }
    const part = ansi !== undefined ? ansi.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' }[c] ?? c))
      : single ?? (double !== undefined ? double.replace(/\\(["\\$`])/g, '$1') : escaped ?? plain);
    if (part !== undefined) word = (word ?? '') + part;
  }
  if (word !== null) words.push(word);
  return words;
}

function fromCurl(text) {
  const words = splitShell(text.trim());
  if (words.shift() !== 'curl') throw new Error('Not a curl command');
  const req = newRequest();
  req.settings.redirect = false;
  let method = '', get = false;
  const data = [], ignored = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i], next = () => words[++i] ?? '';
    if (w === '-X' || w === '--request') method = next();
    else if (w === '-H' || w === '--header') {
      const h = next(), c = h.indexOf(':');
      req.headers.push(row(h.slice(0, c).trim(), h.slice(c + 1).trim()));
    } else if (/^(-d|--data(-raw|-binary|-ascii|-urlencode)?)$/.test(w)) data.push(next());
    else if (w === '--json') { data.push(next()); req.headers.push(row('Content-Type', 'application/json')); }
    else if (w === '-F' || w === '--form') {
      const f = next(), c = f.indexOf('='), v = f.slice(c + 1);
      req.bodyType = 'form-data';
      // file paths from pasted text are dropped: the user picks files themselves
      req.form.push(v.startsWith('@') || v.startsWith('<') ? row(f.slice(0, c), '', { type: 'file' }) : row(f.slice(0, c), v));
    } else if (w === '-u' || w === '--user') {
      const [username, ...password] = next().split(':');
      req.auth = { type: 'basic', username, password: password.join(':') };
    } else if (w === '-b' || w === '--cookie') req.headers.push(row('Cookie', next()));
    else if (w === '-A' || w === '--user-agent') req.headers.push(row('User-Agent', next()));
    else if (w === '--url') req.url = next();
    else if (w === '-G' || w === '--get') get = true;
    else if (w === '-I' || w === '--head') method = 'HEAD';
    else if (w === '-L' || w === '--location') req.settings.redirect = true;
    else if (w === '-k' || w === '--insecure') req.settings.verify = false;
    else if (w === '-o' || w === '--output' || w === '-m' || w === '--max-time') next();
    else if (!w.startsWith('-')) req.url = w;
    else if (!['-s', '--silent', '-S', '--show-error', '-i', '--include', '-v', '--verbose', '--compressed'].includes(w)) ignored.push(w);
  }
  if (ignored.length) req.ignored = ignored;
  const body = data.join('&');
  if (get && body) req.url += (req.url.includes('?') ? '&' : '?') + body;
  else if (data.length) {
    const type = req.headers.find(h => h.k.toLowerCase() === 'content-type')?.v || '';
    if (!type || type.includes('x-www-form-urlencoded')) {
      req.bodyType = 'urlencoded';
      const decode = s => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };
      req.urlencoded = parseParams('?' + body).map(r => row(decode(r.k), decode(r.v)));
    } else {
      req.bodyType = 'raw';
      req.raw = body;
      req.rawType = type.includes('json') ? 'JSON' : type.includes('xml') ? 'XML' : 'Text';
    }
  }
  req.method = method || (data.length && !get || req.form.length ? 'POST' : 'GET');
  req.params = parseParams(req.url);
  return req;
}

const sh = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

function codeSnippet(lang, p) {
  const headers = Object.fromEntries(p.headers);
  if (lang === 'cURL') {
    const out = [`curl -X ${p.method} ${sh(p.url)}`];
    for (const [k, v] of p.headers) out.push(`-H ${sh(`${k}: ${v}`)}`);
    if (p.data !== null) out.push(`--data-raw ${sh(p.data)}`);
    for (const f of p.form) out.push(f.file !== undefined ? `-F ${sh(`${f.k}=@${f.file}`)}` : `--form-string ${sh(`${f.k}=${f.v}`)}`);
    if (p.binary) out.push(`--data-binary ${sh('@' + p.binary)}`);
    for (const [k, v] of p.extra) out.push(v === undefined ? `--${k}` : `--${k} ${sh(v)}`);
    return out.join(' \\\n  ');
  }
  const j = v => JSON.stringify(v, null, 2);
  if (lang === 'JavaScript') {
    const files = p.binary || p.form.some(f => f.file !== undefined) ? 'import { openAsBlob } from "node:fs";\n\n' : '';
    const form = p.form.length ? 'const form = new FormData();\n' + p.form.map(f =>
      `form.append(${j(f.k)}, ${f.file !== undefined ? `await openAsBlob(${j(f.file)})` : j(f.v)});`).join('\n') + '\n\n' : '';
    const body = p.data !== null ? `,\n  body: ${j(p.data)}` : p.form.length ? ',\n  body: form'
      : p.binary ? `,\n  body: await openAsBlob(${j(p.binary)})` : '';
    return `${files}${form}const response = await fetch(${j(p.url)}, {\n  method: ${j(p.method)},\n  headers: ${j(headers)}${body}\n});\nconsole.log(await response.text());`;
  }
  const files = p.form.map(f => f.file !== undefined ? `${j(f.k)}: open(${j(f.file)}, "rb")` : `${j(f.k)}: (None, ${j(f.v)})`);
  const body = p.data !== null ? `,\n    data=${j(p.data)}.encode()` : p.binary ? `,\n    data=open(${j(p.binary)}, "rb")` : files.length ? `,\n    files={${files.join(', ')}}` : '';
  return `import requests\n\nresponse = requests.request(\n    ${j(p.method)},\n    ${j(p.url)},\n    headers=${j(headers)}${body},\n)\nprint(response.status_code, response.text)`;
}

// own SHA-1: crypto.subtle is not available on an about:blank page
function sha1(bytes) {
  const size = ((bytes.length + 8 >> 6) + 1) * 16;
  const words = new Int32Array(size);
  for (let i = 0; i < bytes.length; i++) words[i >> 2] |= bytes[i] << (24 - i % 4 * 8);
  words[bytes.length >> 2] |= 0x80 << (24 - bytes.length % 4 * 8);
  words[size - 1] = bytes.length * 8;
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const rot = (x, n) => x << n | x >>> (32 - n);
  for (let at = 0; at < size; at += 16) {
    const w = Array.from(words.subarray(at, at + 16));
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i++) {
      if (i > 15) w[i] = rot(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
      const [f, k] = i < 20 ? [b & c | ~b & d, 0x5a827999] : i < 40 ? [b ^ c ^ d, 0x6ed9eba1]
        : i < 60 ? [b & c | b & d | c & d, 0x8f1bbcdc] : [b ^ c ^ d, 0xca62c1d6];
      [a, b, c, d, e] = [rot(a, 5) + f + e + k + w[i] | 0, a, rot(b, 30), c, d];
    }
    h = [a, b, c, d, e].map((v, i) => h[i] + v | 0);
  }
  return h.flatMap(v => [v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255]);
}

// SHA-256 for PKCE; crypto.subtle is not available on an about:blank page.
function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const size = ((bytes.length + 8 >> 6) + 1) * 16;
  const words = new Int32Array(size);
  for (let i = 0; i < bytes.length; i++) words[i >> 2] |= bytes[i] << (24 - i % 4 * 8);
  words[bytes.length >> 2] |= 0x80 << (24 - bytes.length % 4 * 8);
  words[size - 1] = bytes.length * 8;
  const primes = [];
  for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p)) primes.push(n);
  const frac = x => (x - Math.floor(x)) * 0x100000000 | 0;
  const k = primes.map(p => frac(Math.cbrt(p)));
  let h = primes.slice(0, 8).map(p => frac(Math.sqrt(p)));
  const rot = (x, n) => x >>> n | x << (32 - n);
  for (let at = 0; at < size; at += 16) {
    const w = Array.from(words.subarray(at, at + 16));
    let [a, b, c, d, e, f, g, last] = h;
    for (let i = 0; i < 64; i++) {
      if (i > 15) w[i] = w[i - 16] + (rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ w[i - 15] >>> 3) + w[i - 7]
        + (rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ w[i - 2] >>> 10) | 0;
      const one = last + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + (e & f ^ ~e & g) + k[i] + w[i] | 0;
      const two = (rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + (a & b ^ a & c ^ b & c) | 0;
      [a, b, c, d, e, f, g, last] = [one + two | 0, a, b, c, d + one | 0, e, f, g];
    }
    h = [a, b, c, d, e, f, g, last].map((v, i) => h[i] + v | 0);
  }
  return h.flatMap(v => [v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255]);
}
const base64url = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

function hmacSha1(key, message) {
  const utf = s => Array.from(new TextEncoder().encode(s));
  let k = utf(key);
  if (k.length > 64) k = sha1(k);
  const pad = x => Array.from({ length: 64 }, (_, i) => (k[i] || 0) ^ x);
  return btoa(String.fromCharCode(...sha1([...pad(0x5c), ...sha1([...pad(0x36), ...utf(message)])])));
}

// RFC 5849, HMAC-SHA1.
function oauth1Header(method, url, bodyParams, a) {
  const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const dec = s => { try { return decodeURIComponent(s); } catch { return s; } };
  const oauth = { oauth_consumer_key: a.consumerKey || '', oauth_nonce: a.nonce || uid() + uid(),
    oauth_signature_method: 'HMAC-SHA1', oauth_timestamp: a.timestamp || String(Math.floor(Date.now() / 1000)),
    ...(a.token && { oauth_token: a.token }), oauth_version: '1.0' };
  const parsed = new URL(url);
  const pairs = [...parseParams(url).map(r => [dec(r.k), dec(r.v)]), ...bodyParams, ...Object.entries(oauth)]
    .map(([k, v]) => [enc(k), enc(v)]).sort(([k1, v1], [k2, v2]) => k1 === k2 ? (v1 < v2 ? -1 : 1) : (k1 < k2 ? -1 : 1));
  const base = [method, enc(parsed.origin + parsed.pathname), enc(pairs.map(p => p.join('=')).join('&'))].join('&');
  oauth.oauth_signature = hmacSha1(`${enc(a.consumerSecret || '')}&${enc(a.tokenSecret || '')}`, base);
  return 'OAuth ' + Object.entries(oauth).map(([k, v]) => `${k}="${enc(v)}"`).join(', ');
}

// OpenAPI 3 and Swagger 2 (JSON).
function importOpenApi(doc) {
  const deref = o => o?.$ref?.startsWith('#/') ? o.$ref.slice(2).split('/')
    .reduce((x, key) => x?.[key.replace(/~1/g, '/').replace(/~0/g, '~')], doc) : o;
  const example = (node, depth = 0) => {
    const s = deref(node) || {};
    if (s.example !== undefined) return s.example;
    if (s.default !== undefined) return s.default;
    if (s.enum) return s.enum[0];
    if (depth > 5) return null;
    if (s.allOf) return Object.assign({}, ...s.allOf.map(x => example(x, depth + 1)));
    if (s.oneOf || s.anyOf) return example((s.oneOf || s.anyOf)[0], depth + 1);
    if (s.type === 'array') return [example(s.items, depth + 1)];
    if (s.properties || s.type === 'object')
      return Object.fromEntries(Object.entries(s.properties || {}).map(([k, v]) => [k, example(v, depth + 1)]));
    return { string: 'string', integer: 0, number: 0, boolean: true }[s.type] ?? null;
  };
  const server = doc.servers?.[0]?.url ?? (doc.host ? (doc.schemes?.[0] || 'https') + '://' + doc.host + (doc.basePath || '') : '');
  const root = { id: uid(), name: doc.info?.title || 'API', items: [], auth: { type: 'none' }, vars: [row('baseUrl', server.replace(/\/$/, ''))] };
  const folders = {};
  for (const [path, entry] of Object.entries(doc.paths || {})) {
    for (const [method, op] of Object.entries(entry)) {
      if (!['get', 'post', 'put', 'patch', 'delete', 'head', 'options'].includes(method)) continue;
      const req = newRequest();
      req.method = method.toUpperCase();
      req.url = '{{baseUrl}}' + path.replace(/\{([^}]+)\}/g, '{{$1}}');
      const query = [];
      let body = op.requestBody && deref(op.requestBody);
      for (const p of [...(entry.parameters || []), ...(op.parameters || [])].map(deref)) {
        const value = String(p.example ?? p.schema?.example ?? p.schema?.default ?? p.default ?? '');
        const extra = { on: !!p.required, d: p.description || '' };
        if (p.in === 'query') query.push(row(p.name, value, extra));
        if (p.in === 'header') req.headers.push(row(p.name, value, extra));
        if (p.in === 'body') body = { content: { 'application/json': { schema: p.schema } } };
      }
      req.url = buildUrl(req.url, query);
      req.params = [...parseParams(req.url), ...query.filter(q => !q.on)];
      const content = body?.content || {};
      const json = content['application/json'];
      const urlencoded = content['application/x-www-form-urlencoded'];
      if (json) {
        req.bodyType = 'raw';
        req.raw = JSON.stringify(json.example ?? example(json.schema), null, 2);
      } else if (urlencoded) {
        req.bodyType = 'urlencoded';
        req.urlencoded = Object.entries(example(urlencoded.schema) || {}).map(([k, v]) => row(k, String(v)));
      }
      const tag = op.tags?.[0];
      let target = root;
      if (tag) {
        target = Object.hasOwn(folders, tag) ? folders[tag] : (folders[tag] = { id: uid(), name: tag, items: [], vars: [] });
        if (!root.items.includes(target)) root.items.push(target);
      }
      target.items.push({ id: uid(), name: op.summary || op.operationId || `${req.method} ${path}`, req });
    }
  }
  return root;
}

// Markdown documentation for a collection. Secrets in headers are left out.
function toMarkdown(node, level = 1) {
  const title = '#'.repeat(Math.min(level, 6)) + ' ' + node.name + '\n\n';
  if (node.items) return title + node.items.map(n => toMarkdown(n, level + 1)).join('');
  const r = node.req;
  let out = title + '`' + r.method + ' ' + r.url + '`\n\n';
  const headers = active(r.headers);
  if (headers.length) out += '**Headers**\n\n' + headers.map(x => `- \`${x.k}\`: ` +
    (/auth|cookie|token|key|secret/i.test(x.k) && !x.v.includes('{{') ? '(hidden)' : x.v)).join('\n') + '\n\n';
  const query = (r.params || []).filter(p => p.k);
  if (query.length) out += '**Query parameters**\n\n' + query.map(p => `- \`${p.k}\` ${p.d || ''}`).join('\n') + '\n\n';
  const body = { raw: r.raw, graphql: r.gqlQuery, urlencoded: active(r.urlencoded).map(x => x.k + '=' + x.v).join('\n'),
    'form-data': active(r.form).map(x => x.k + (x.type === 'file' ? ' (file)' : '=' + x.v)).join('\n') }[r.bodyType];
  if (body) out += '**Body**\n\n~~~\n' + body + '\n~~~\n\n';
  return out;
}

// Postman collection v2.1 import and export.
const kv = list => (Array.isArray(list) ? list : []).map(x => row(x.key ?? '', String(x.value ?? ''),
  { on: !x.disabled && x.enabled !== false, d: typeof x.description === 'string' ? x.description : '' }));
const script = (events, listen) => [events?.find(e => e.listen === listen)?.script?.exec || []].flat().join('\n');

function importAuth(auth) {
  if (!auth) return { type: 'inherit' };
  const type = { noauth: 'none', awsv4: 'aws' }[auth.type] || auth.type;
  const raw = auth[auth.type];
  const f = Array.isArray(raw) ? Object.fromEntries(raw.map(x => [x.key, x.value])) : { ...raw };
  if (type === 'oauth2') return { type, token: f.accessToken || '', tokenUrl: f.accessTokenUrl || '',
    clientId: f.clientId || '', clientSecret: f.clientSecret || '', scope: f.scope || '' };
  return { ...f, type };
}

function importItem(item) {
  if (item.item) return { id: uid(), name: item.name || 'Folder', items: item.item.map(importItem),
    auth: importAuth(item.auth), vars: kv(item.variable), pre: script(item.event, 'prerequest'), test: script(item.event, 'test') };
  const src = typeof item.request === 'string' ? { url: item.request } : item.request || {};
  const req = newRequest();
  req.method = src.method || 'GET';
  const u = src.url || '';
  req.url = typeof u === 'string' ? u : u.raw || '';
  for (const v of u.variable || []) req.url = req.url.replace(':' + v.key, () => v.value ?? '');
  const off = kv(u.query).filter(r => !r.on);
  req.params = [...parseParams(req.url), ...off];
  req.headers = kv(src.header);
  req.auth = importAuth(src.auth);
  req.pre = script(item.event, 'prerequest');
  req.test = script(item.event, 'test');
  const b = src.body;
  if (b?.mode === 'raw') {
    req.bodyType = 'raw';
    req.raw = b.raw || '';
    const lang = b.options?.raw?.language;
    req.rawType = { json: 'JSON', xml: 'XML', html: 'HTML', javascript: 'JavaScript' }[lang] || 'Text';
  } else if (b?.mode === 'urlencoded') { req.bodyType = 'urlencoded'; req.urlencoded = kv(b.urlencoded); }
  else if (b?.mode === 'formdata') {
    req.bodyType = 'form-data';
    // file paths are not taken from imported files, or a shared collection could upload any file of yours
    req.form = (b.formdata || []).map(x => x.type === 'file'
      ? row(x.key, '', { type: 'file', on: !x.disabled }) : kv([x])[0]);
  } else if (b?.mode === 'graphql') {
    req.bodyType = 'graphql';
    req.gqlQuery = b.graphql?.query || '';
    req.gqlVars = b.graphql?.variables || '';
  } else if (b?.mode === 'file') req.bodyType = 'binary';
  return { id: uid(), name: item.name || 'Request', req, ...(item.response?.length && { examples: item.response }) };
}

// A collection as one small file per request, so teams can share it with Git.
const SECRETS = ['token', 'password', 'clientSecret', 'secretKey', 'sessionToken', 'refreshToken', 'accessKey', 'consumerSecret', 'tokenSecret', 'value'];
const secretName = /authorization|cookie|token|secret|password|api[-_]?key/i;
const literal = v => typeof v === 'string' && v !== '' && !v.includes('{{');

function withoutSecrets(node) {
  const copy = structuredClone(node);
  const rows = list => (list || []).forEach(r => { if (secretName.test(r.k) && literal(r.v)) r.v = ''; });
  const auth = a => a && SECRETS.forEach(k => { if (literal(a[k])) a[k] = ''; });
  if (copy.req) { auth(copy.req.auth); rows(copy.req.headers); rows(copy.req.params); rows(copy.req.urlencoded); }
  auth(copy.auth);
  rows(copy.vars);
  return copy;
}

// what was left out of the files stays in the local copy
function restoreSecrets(node, old) {
  if (!old) return;
  const rows = (list, was) => (list || []).forEach(r => { if (secretName.test(r.k) && !r.v) r.v = was?.find(x => x.k === r.k)?.v || ''; });
  const auth = (a, was) => a && was && SECRETS.forEach(k => { if (a[k] === '' && was[k]) a[k] = was[k]; });
  if (node.req && old.req) {
    auth(node.req.auth, old.req.auth);
    for (const list of ['headers', 'params', 'urlencoded']) rows(node.req[list], old.req[list]);
  }
  auth(node.auth, old.auth);
  rows(node.vars, old.vars);
}

const fileName = name => {
  const clean = String(name).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 80) || 'unnamed';
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? '_' + clean : clean;
};

function folderFiles(collection) {
  const files = {};
  const json = value => JSON.stringify(value, null, 2) + '\n';
  const write = (node, dir) => {
    const taken = new Set();
    const order = node.items.map(child => {
      // the name on disk is picked once, so a rename does not move files around
      const base = child.file || fileName(child.name) + (child.items ? '' : '.req.json');
      let name = base;
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = base.replace(/(\.req\.json)?$/, ` ${n}$1`);
      taken.add(name.toLowerCase());
      if (child.items) write(child, dir + name + '/');
      else {
        const { file, ...rest } = withoutSecrets(child);
        files[dir + name] = json(rest);
      }
      return name;
    });
    const { items, file, dir: ignored, ...rest } = withoutSecrets({ ...node, items: [] });
    files[dir + '_folder.json'] = json({ ...rest, order });
  };
  write(collection, '');
  return files;
}

// Throws on a broken file (a merge conflict, say), so that nothing gets overwritten.
function folderCollection(files, old) {
  const known = {};
  const index = n => { known[n.id] = n; n.items?.forEach(index); };
  if (old) index(old);
  const parse = path => {
    try { return JSON.parse(files[path]); } catch { throw new Error(path + ' is not valid JSON'); }
  };
  const read = dir => {
    const { order = [], ...node } = parse(dir + '_folder.json');
    const names = new Set(Object.keys(files).filter(p => p.startsWith(dir)).map(p => p.slice(dir.length))
      .map(p => p.includes('/') ? p.slice(0, p.indexOf('/')) : p)
      .filter(n => n.endsWith('.req.json') || files[dir + n + '/_folder.json'] !== undefined));
    const listed = order.filter(n => names.has(n));
    node.items = [...listed, ...[...names].filter(n => !listed.includes(n)).sort()].map(name => {
      const child = name.endsWith('.req.json') ? parse(dir + name) : read(dir + name + '/');
      child.file = name;
      child.id ||= uid();
      if (!child.items) child.req = { ...newRequest(), ...child.req };
      restoreSecrets(child, known[child.id]);
      return child;
    });
    return node;
  };
  if (files['_folder.json'] === undefined) throw new Error('No collection in this folder');
  const root = read('');
  root.id = old?.id || root.id || uid();
  restoreSecrets(root, old);
  return root;
}

function importPostman(json) {
  if ((json?.openapi || json?.swagger) && json.paths) return { collection: importOpenApi(json) };
  if (json?.info && Array.isArray(json.item))
    return { collection: importItem({ ...json, name: json.info.name }) };
  if (Array.isArray(json?.values))
    return { environment: { id: uid(), name: json.name || 'Imported', vars: kv(json.values) } };
  throw new Error('Not a Postman v2.1 collection or environment');
}

const exportKv = rows => (rows || []).filter(r => r.k || r.v)
  .map(r => ({ key: r.k, value: r.v, ...(r.d && { description: r.d }), ...(!r.on && { disabled: true }) }));
const exportEvents = (pre, test) => [['prerequest', pre], ['test', test]].filter(e => e[1])
  .map(([listen, text]) => ({ listen, script: { type: 'text/javascript', exec: text.split('\n') } }));

function exportAuth(auth) {
  if (!auth || auth.type === 'inherit') return undefined;
  if (auth.type === 'none') return { type: 'noauth' };
  const { type, ...f } = auth;
  const name = type === 'aws' ? 'awsv4' : type;
  if (type === 'oauth2' && f.token !== undefined) { f.accessToken = f.token; f.accessTokenUrl = f.tokenUrl; delete f.token; delete f.tokenUrl; }
  return { type: name, [name]: Object.entries(f).map(([key, value]) => ({ key, value, type: 'string' })) };
}

function exportItem(node) {
  const event = exportEvents(node.req?.pre ?? node.pre, node.req?.test ?? node.test);
  if (node.items) return { name: node.name, item: node.items.map(exportItem), auth: exportAuth(node.auth), event };
  const r = node.req;
  const body = {
    raw: { mode: 'raw', raw: r.raw, options: { raw: { language: r.rawType.toLowerCase() } } },
    urlencoded: { mode: 'urlencoded', urlencoded: exportKv(r.urlencoded) },
    'form-data': { mode: 'formdata', formdata: r.form.map(f => ({ key: f.k, type: f.type === 'file' ? 'file' : 'text',
      ...(f.type === 'file' ? { src: f.v } : { value: f.v }), ...(!f.on && { disabled: true }) })) },
    graphql: { mode: 'graphql', graphql: { query: r.gqlQuery, variables: r.gqlVars } },
    binary: { mode: 'file', file: { src: r.binary } },
  }[r.bodyType];
  const query = exportKv(r.params);
  return { name: node.name, event, response: node.examples, request: { method: r.method, header: exportKv(r.headers), body,
    auth: exportAuth(r.auth), url: { raw: r.url, ...(query.length && { query }) } } };
}

const exportCollection = node => ({
  info: { name: node.name, schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  item: node.items.map(exportItem), auth: exportAuth(node.auth), variable: exportKv(node.vars),
  event: exportEvents(node.pre, node.test),
});

if (typeof module !== 'undefined') module.exports = { row, newRequest, resolveVars, mergeVars, parseParams, buildUrl,
  prepare, curlConfig, parseReply, hmacSha1, sha256, base64url, toMarkdown, folderFiles, folderCollection, prettyJson, fromCurl, codeSnippet, importPostman, exportCollection };
