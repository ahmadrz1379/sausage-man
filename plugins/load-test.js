// Tools > Load test: send the current request many times and report latency.
const { h, btn } = SM;

SM.addTool('Load test', () => {
  const total = h('input', { type: 'number', min: 1, max: 10000, value: 50, ariaLabel: 'Requests' });
  const parallel = h('input', { type: 'number', min: 1, max: 20, value: 5, ariaLabel: 'Parallel' });
  const out = h('pre');
  let stop = false;
  const start = btn('Start', async () => {
    const { req, ref } = SM.current();
    const { flat, auth } = SM.scopes(ref);
    const prepared = SM.prepare(req, flat, auth);
    const times = [];
    let sent = 0, failed = 0;
    const goal = Math.min(10000, Number(total.value) || 1);
    start.disabled = true;
    stop = false;
    const began = performance.now();
    const report = () => {
      const sorted = [...times].sort((a, b) => a - b);
      const at = p => sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;
      out.textContent = `${times.length} ok, ${failed} failed of ${goal}\n` +
        `median ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${at(1)} ms\n` +
        `${((times.length + failed) / ((performance.now() - began) / 1000)).toFixed(1)} requests per second`;
    };
    const worker = async () => {
      while (!stop && sent < goal && out.isConnected) {
        sent++;
        try {
          const reply = await SM.transport(prepared, false);
          if (reply.code >= 400) failed++; else times.push(reply.time);
        } catch { failed++; }
        report();
      }
    };
    await Promise.all(Array.from({ length: Math.min(20, Number(parallel.value) || 1) }, worker));
    start.disabled = false;
  }, { className: 'primary' });
  SM.modal('Load test', h('div', { className: 'dim', textContent: 'Only test servers you are allowed to load.' }),
    h('div', { className: 'bar' }, 'Requests', total, 'Parallel', parallel, start, btn('Stop', () => { stop = true; })), out);
});
