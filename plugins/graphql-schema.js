// Tools > GraphQL schema: ask the current endpoint what queries and types it has.
const { h } = SM;

const QUERY = `{ __schema { types { name kind description
  fields { name args { name type { ...T } } type { ...T } } inputFields { name type { ...T } } enumValues { name } } } }
  fragment T on __Type { name kind ofType { name kind ofType { name kind ofType { name } } } }`;

const typeName = t => !t ? '' : t.kind === 'NON_NULL' ? typeName(t.ofType) + '!' : t.kind === 'LIST' ? `[${typeName(t.ofType)}]` : t.name;

SM.addTool('GraphQL schema', async () => {
  const { req, ref } = SM.current();
  const { flat, auth } = SM.scopes(ref);
  const ask = { ...req, method: 'POST', bodyType: 'graphql', gqlQuery: QUERY, gqlVars: '' };
  const reply = await SM.transport(SM.prepare(ask, flat, auth), false);
  const schema = JSON.parse(SM.utf8(reply.body)).data?.__schema;
  if (!schema) throw new Error('This endpoint did not return a schema');
  const list = h('div');
  const search = h('input', { placeholder: 'Filter types', ariaLabel: 'Filter types' });
  const draw = () => list.replaceChildren(...schema.types
    .filter(t => !t.name.startsWith('__') && t.name.toLowerCase().includes(search.value.toLowerCase()))
    .map(t => h('details', {}, h('summary', { textContent: `${t.kind.toLowerCase()} ${t.name}` }),
      ...(t.fields || t.inputFields || []).map(f => h('div', { className: 'mono kids',
        textContent: `${f.name}${f.args?.length ? `(${f.args.map(a => `${a.name}: ${typeName(a.type)}`).join(', ')})` : ''}: ${typeName(f.type)}` })),
      ...(t.enumValues || []).map(v => h('div', { className: 'mono kids', textContent: v.name })))));
  search.oninput = draw;
  draw();
  SM.modal('GraphQL schema', search, list);
});
