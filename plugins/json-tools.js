// Two response tabs: a collapsible JSON tree and a comparison with a kept reply.
const { h, btn } = SM;

function node(key, value, depth) {
  if (value === null || typeof value !== 'object')
    return h('div', { className: 'mono', textContent: `${key}: ${JSON.stringify(value)}` });
  const entries = Object.entries(value);
  const box = h('details', { open: depth < 2 }, h('summary', { textContent: `${key} ${Array.isArray(value) ? `[${entries.length}]` : `{${entries.length}}`}` }));
  const kids = h('div', { className: 'kids' });
  // children are built on first open, so large replies stay quick
  const fill = () => {
    if (kids.childElementCount) return;
    kids.append(...entries.slice(0, 500).map(([k, v]) => node(k, v, depth + 1)));
    if (entries.length > 500) kids.append(h('div', { className: 'dim', textContent: `${entries.length - 500} more not shown` }));
  };
  if (box.open) fill(); else box.addEventListener('toggle', fill);
  box.append(kids);
  return box;
}

SM.addResponseTab('Tree', res => {
  try { return h('div', {}, node('root', JSON.parse(res.body), 0)); }
  catch { return h('div', { className: 'dim', textContent: 'The reply is not JSON.' }); }
});

let baseline = null;
SM.addResponseTab('Compare', res => {
  const lines = text => SM.prettyJson(text).split('\n');
  const box = h('div');
  const draw = () => {
    const out = [btn('Keep as baseline', () => { baseline = res.body; draw(); })];
    if (baseline !== null) {
      const before = lines(baseline), after = lines(res.body);
      const count = list => list.reduce((m, l) => m.set(l, (m.get(l) || 0) + 1), new Map());
      const minus = (a, b) => {
        const left = count(b);
        return a.filter(l => (left.get(l) > 0 ? (left.set(l, left.get(l) - 1), false) : true));
      };
      const removed = minus(before, after), added = minus(after, before);
      if (!removed.length && !added.length) out.push(h('div', { textContent: 'Same as baseline.' }));
      out.push(...removed.slice(0, 500).map(l => h('div', { className: 'bad mono', textContent: '- ' + l })),
        ...added.slice(0, 500).map(l => h('div', { className: 'ok mono', textContent: '+ ' + l })));
    }
    box.replaceChildren(...out);
  };
  draw();
  return box;
});
