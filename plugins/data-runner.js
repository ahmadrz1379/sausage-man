// Tools > Data runner: run a collection once per CSV or JSON row and save a JUnit report.
const { h, btn } = SM;

function parseRows(text) {
  text = text.trim();
  if (text.startsWith('[')) return JSON.parse(text);
  const rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') cell += text[++i];
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell); cell = ''; rows.push([]); }
    else if (c !== '\r') cell += c;
  }
  rows.at(-1).push(cell);
  const [names, ...values] = rows;
  return values.map(v => Object.fromEntries(names.map((n, i) => [n, v[i] ?? ''])));
}

const xml = s => String(s).replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

SM.addTool('Data runner', () => {
  const collections = SM.state().collections;
  const pick = h('select', { ariaLabel: 'Collection' }, collections.map(c => h('option', { value: c.id, textContent: c.name })));
  const data = h('textarea', { rows: 6, ariaLabel: 'Data', placeholder: 'user,password\nann,secret\n\nor a JSON array of objects' });
  const out = h('div');
  const cases = [];
  const report = btn('Save JUnit report', () => SM.download('report.xml',
    `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="collection" tests="${cases.length}" failures="${cases.filter(c => c.error).length}">\n` +
    cases.map(c => `  <testcase name="${xml(c.name)}">${c.error ? `<failure message="${xml(c.error)}"/>` : ''}</testcase>`).join('\n') + '\n</testsuite>\n'), { disabled: true });
  const start = btn('Run', async () => {
    const root = collections.find(c => c.id === pick.value);
    const requests = [];
    const walk = n => n.items ? n.items.forEach(walk) : requests.push(n);
    walk(root);
    let rows;
    try { rows = parseRows(data.value); } catch (e) { return SM.ask('Data is not valid: ' + e.message); }
    start.disabled = true;
    cases.length = 0;
    const summary = h('b');
    out.replaceChildren(summary);
    let runs = 0, failed = 0;
    for (const values of rows) {
      for (const node of requests) {
        if (!out.isConnected) return;
        const name = `${node.name} [${++runs}]`;
        let errors = [];
        try {
          const result = await SM.execute(node.req, node.id, '', '', values);
          errors = result.tests.filter(t => !t.ok).map(t => `${t.name}: ${t.error}`);
          if (!result.tests.length && result.response.code >= 400) errors = ['status ' + result.response.code];
        } catch (e) { errors = [e.message]; }
        if (errors.length) failed++;
        cases.push({ name, error: errors.join('; ') });
        out.append(h('div', { className: errors.length ? 'bad' : 'ok', textContent: `${name} ${errors.join('; ') || 'PASS'}` }));
        summary.textContent = `${runs} runs, ${failed} failed`;
      }
    }
    start.disabled = false;
    report.disabled = false;
  }, { className: 'primary' });
  SM.modal('Data runner', h('div', { className: 'bar' }, pick, start, report), data, out);
});
