// Import HAR (browser network export) and Insomnia v4 JSON.
const folder = name => ({ id: SM.uid(), name, items: [], auth: { type: 'none' }, vars: [] });
const paramsOf = url => (url.split('?')[1] || '').split('&').filter(Boolean).map(p => {
  const [k, ...v] = p.split('=');
  return SM.row(k, v.join('='));
});

function request(name, method, url, headers, body, type) {
  const req = SM.newRequest();
  Object.assign(req, { method, url, params: paramsOf(url), headers });
  if (body) Object.assign(req, { bodyType: 'raw', raw: body, rawType: /json/.test(type) ? 'JSON' : 'Text' });
  return { id: SM.uid(), name, req };
}

SM.addImporter('HAR', json => {
  if (!json.log?.entries) return null;
  const root = folder('HAR import');
  root.items = json.log.entries.map(({ request: r }) => request(r.url.split('?')[0].split('/').pop() || r.url, r.method, r.url,
    // HTTP/2 pseudo headers and lengths are set by curl itself
    r.headers.filter(h => !h.name.startsWith(':') && h.name.toLowerCase() !== 'content-length').map(h => SM.row(h.name, h.value)),
    r.postData?.text, r.postData?.mimeType));
  return root;
});

SM.addImporter('Insomnia', json => {
  if (json.__export_format !== 4) return null;
  const tidy = s => String(s || '').replace(/\{\{\s*(?:_\.)?([\w.-]+)\s*\}\}/g, '{{$1}}');
  const root = folder('Insomnia import');
  const groups = Object.fromEntries(json.resources.filter(r => r._type === 'request_group').map(r => [r._id, folder(r.name)]));
  for (const r of json.resources) {
    const parent = groups[r.parentId] || root;
    if (r._type === 'request_group') parent.items.push(groups[r._id]);
    if (r._type === 'request') parent.items.push(request(r.name, r.method, tidy(r.url),
      (r.headers || []).map(h => SM.row(h.name, tidy(h.value), { on: !h.disabled })), tidy(r.body?.text), r.body?.mimeType));
  }
  return root;
});
