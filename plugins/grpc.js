// Tools > gRPC: call a gRPC method through grpcurl (install it from github.com/fullstorydev/grpcurl).
const { h, btn } = SM;
const last = { address: '', method: '', data: '{}', headers: '', proto: '', plaintext: false };

SM.addTool('gRPC', () => {
  const { req, ref } = SM.current();
  last.address ||= req.url.replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '');
  const field = (key, label, tag = 'input', props = {}) =>
    h(tag, { value: last[key], placeholder: label, ariaLabel: label, ...props, oninput: e => { last[key] = e.target.value; } });
  const methods = h('datalist', { id: 'grpc-methods' });
  const out = h('pre');
  const plaintext = h('input', { type: 'checkbox', checked: last.plaintext, onchange: e => { last.plaintext = e.target.checked; } });

  const run = async (verb, data) => {
    const { flat } = SM.scopes(ref);
    const R = s => SM.resolveVars(s, flat).trim();
    const address = R(last.address);
    if (!address || address.startsWith('-')) throw new Error('Enter host:port');
    const args = ['-max-time', '30'];
    if (last.plaintext) args.push('-plaintext');
    for (const line of last.headers.split('\n')) if (line.includes(':')) args.push('-H', R(line));
    if (last.proto) {
      const cut = Math.max(last.proto.lastIndexOf('/'), last.proto.lastIndexOf('\\'));
      args.push('-import-path', last.proto.slice(0, cut), '-proto', last.proto.slice(cut + 1));
    }
    if (data !== undefined) args.push('-d', '@');
    const reply = await SM.grpcurl([...args, address, ...verb], data === undefined ? '' : R(data));
    if (reply.err.trim()) out.textContent = reply.err + reply.out;
    else out.textContent = reply.out;
    return reply;
  };
  const guard = job => async () => {
    out.textContent = 'Working...';
    try { await job(); } catch (e) { out.textContent = e.message; }
  };

  const list = guard(async () => {
    const services = (await run(['list'])).out.split('\n').map(s => s.trim()).filter(s => s && !s.startsWith('grpc.reflection'));
    const all = [];
    for (const service of services) all.push(...(await run(['list', service])).out.split('\n').map(s => s.trim()).filter(Boolean));
    methods.replaceChildren(...all.map(value => h('option', { value })));
    if (all.length) out.textContent = all.join('\n');
  });
  const call = guard(() => {
    if (!/^[\w.]+[./]\w+$/.test(last.method)) throw new Error('Enter a method, such as package.Service/Method');
    return run([last.method], last.data || '{}');
  });

  const method = field('method', 'package.Service/Method', 'input', { className: 'grow' });
  method.setAttribute('list', 'grpc-methods');
  SM.modal('gRPC',
    h('div', { className: 'bar' }, field('address', 'host:port', 'input', { className: 'grow' }), h('label', {}, plaintext, ' Plaintext'),
      btn('Proto file', async () => { last.proto = await SM.pickFile(); out.textContent = last.proto ? 'Using ' + last.proto : 'Using server reflection'; })),
    h('div', { className: 'bar' }, method, methods, btn('List methods', list), btn('Call', call, { className: 'primary' })),
    field('data', 'Request message (JSON)', 'textarea', { rows: 6 }),
    field('headers', 'Metadata, one name: value per line', 'textarea', { rows: 2 }),
    out);
});
