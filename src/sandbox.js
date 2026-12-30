// Runs user and imported scripts inside a Web Worker: no access to the app, curl or files.
function scriptWorker() {
  const show = v => typeof v === 'string' ? JSON.stringify(v) : String(JSON.stringify(v));
  const same = (a, b) => a === b || (a && b && typeof a === 'object' && typeof b === 'object' &&
    Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(k => same(a[k], b[k])));

  function expect(value, negated = false) {
    const check = (ok, what) => {
      if (!!ok === negated) throw new Error(`expected ${show(value)} ${negated ? 'not ' : ''}${what}`);
      return api;
    };
    const api = {
      equal: x => check(value === x, 'to equal ' + show(x)),
      eql: x => check(same(value, x), 'to deeply equal ' + show(x)),
      include: x => check(typeof value === 'string' || Array.isArray(value) ? value.includes(x)
        : Object.entries(x).every(([k, v]) => same(value?.[k], v)), 'to include ' + show(x)),
      property: (k, v) => check(value != null && k in Object(value) && (v === undefined || same(value[k], v)), 'to have property ' + k),
      lengthOf: n => check(value?.length === n, 'to have length ' + n),
      above: n => check(value > n, 'to be above ' + n),
      below: n => check(value < n, 'to be below ' + n),
      least: n => check(value >= n, 'to be at least ' + n),
      most: n => check(value <= n, 'to be at most ' + n),
      a: t => check((Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value) === t, 'to be ' + t),
      oneOf: list => check(list.includes(value), 'to be one of ' + show(list)),
      match: re => check(re.test(value), 'to match ' + re),
      status: s => check(typeof s === 'number' ? value.code === s : value.status === s, 'to have status ' + s),
      header: h => check(value.headers.has(h), 'to have header ' + h),
      jsonBody: () => check((() => { try { value.json(); return true; } catch { return false; } })(), 'to have a JSON body'),
    };
    api.equals = api.equal; api.contain = api.includes = api.include; api.an = api.a; api.length = api.lengthOf;
    api.greaterThan = api.above; api.lessThan = api.below; api.gte = api.least; api.lte = api.most;
    const flags = { ok: () => value?.code !== undefined ? value.code >= 200 && value.code < 300 : !!value,
      true: () => value === true, false: () => value === false, null: () => value === null,
      undefined: () => value === undefined, exist: () => value != null,
      empty: () => (typeof value === 'object' ? Object.keys(value || {}) : value).length === 0 };
    for (const [name, test] of Object.entries(flags))
      Object.defineProperty(api, name, { get: () => check(test(), 'to be ' + name) });
    for (const word of ['to', 'be', 'been', 'is', 'that', 'and', 'have', 'has', 'with', 'deep'])
      if (!(word in api)) Object.defineProperty(api, word, { get: () => api });
    Object.defineProperty(api, 'not', { get: () => expect(value, !negated) });
    return api;
  }

  const replies = {};
  let sent = 0, next;
  onmessage = async ({ data }) => {
    if (data.reply) return replies[data.reply.id](data.reply);
    const { code, vars, request, response } = data;
    const tests = [], logs = [], pending = [];
    const scope = store => ({
      get: k => store[k], set: (k, v) => { store[k] = typeof v === 'object' ? JSON.stringify(v) : String(v); },
      unset: k => { delete store[k]; }, has: k => k in store, clear: () => { for (const k in store) delete store[k]; },
      toObject: () => ({ ...store }),
    });
    const headerList = list => ({
      get: n => list.find(h => h[0].toLowerCase() === n.toLowerCase())?.[1],
      has: n => list.some(h => h[0].toLowerCase() === n.toLowerCase()),
      add: h => list.push([h.key, String(h.value)]),
      remove: n => { const i = list.findIndex(h => h[0].toLowerCase() === n.toLowerCase()); if (i >= 0) list.splice(i, 1); },
      upsert(h) { this.remove(h.key); this.add(h); },
    });
    const locals = { ...vars.locals };
    const merged = () => ({ ...vars.globals, ...vars.collection, ...vars.environment, ...locals });
    const pm = {
      environment: scope(vars.environment), globals: scope(vars.globals), collectionVariables: scope(vars.collection),
      variables: { get: k => merged()[k], has: k => k in merged(), set: (k, v) => scope(locals).set(k, v),
        replaceIn: s => s.replace(/\{\{([^{}]+)\}\}/g, (m, k) => merged()[k] ?? m) },
      request: { ...request, headers: headerList(request.headers) },
      expect: v => expect(v),
      test: (name, fn) => {
        const done = error => tests.push({ name, ok: !error, error: error ? String(error.message || error) : '' });
        try {
          const r = fn();
          if (r?.then) pending.push(r.then(() => done(), done)); else done();
        } catch (e) { done(e); }
      },
    };
    const wrap = r => ({ code: r.code, status: r.status, responseTime: r.time, responseSize: r.size,
      headers: headerList(r.headers), text: () => r.body, json: () => JSON.parse(r.body) });
    pm.setNextRequest = name => { next = name; };
    pm.execution = { setNextRequest: pm.setNextRequest };
    pm.sendRequest = (input, callback) => {
      const id = ++sent;
      const promise = new Promise(resolve => { replies[id] = resolve; postMessage({ send: { id, input } }); })
        .then(({ error, response }) => {
          const wrapped = response && wrap(response);
          if (callback) return callback(error ? new Error(error) : null, wrapped);
          if (error) throw new Error(error);
          return wrapped;
        });
      pending.push(promise);
      return promise;
    };
    if (response) {
      pm.response = wrap(response);
      Object.defineProperty(pm.response, 'to', { get: () => expect(pm.response) });
    }
    const log = (...a) => logs.push(a.map(x => typeof x === 'string' ? x : show(x)).join(' '));
    let error = '';
    try {
      const AsyncFunction = (async () => {}).constructor;
      await new AsyncFunction('pm', 'console', code)(pm, { log, info: log, warn: log, error: log });
      // callbacks may start more work, so the list can grow while we wait
      for (let i = 0; i < pending.length; i++) await pending[i];
    } catch (e) { error = String(e.message || e); }
    postMessage({ vars: { ...vars, locals }, headers: request.headers, tests, logs, error, next });
  };
}

const workerUrl = URL.createObjectURL(new Blob([`(${scriptWorker})()`], { type: 'text/javascript' }));

function runScript(input, sendRequest) {
  return new Promise(resolve => {
    const worker = new Worker(workerUrl);
    const finish = out => { clearTimeout(timer); worker.terminate(); resolve(out); };
    const fail = error => finish({ vars: input.vars, headers: input.request.headers, tests: [], logs: [], error });
    let timer;
    const arm = ms => { clearTimeout(timer); timer = setTimeout(() => fail('Script took too long'), ms); };
    arm(5000);
    worker.onmessage = async e => {
      if (!e.data.send) return finish(e.data);
      arm(130000); // a request may take as long as its own timeout
      const { id, input: request } = e.data.send;
      let reply;
      try { reply = { id, response: await sendRequest(request) }; } catch (error) { reply = { id, error: error.message }; }
      arm(5000);
      worker.postMessage({ reply });
    };
    worker.onerror = e => fail(e.message || 'Script failed');
    worker.postMessage(input);
  });
}
