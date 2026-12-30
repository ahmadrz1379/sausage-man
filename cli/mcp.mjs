#!/usr/bin/env node
// MCP server over stdio for one exported collection: node cli/mcp.mjs collection.json [environment.json]
import { createInterface } from 'node:readline';
import { load, runRequest } from './runner.mjs';

const session = load(process.argv[2], process.argv[3]);
const tools = [
  { name: 'list_requests', description: 'List the requests of the collection', inputSchema: { type: 'object', properties: {} } },
  { name: 'run_request', description: 'Send one request of the collection with its scripts. This really sends it.',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
];

async function call({ name, arguments: args }) {
  if (name === 'list_requests') return session.requests.map(r => `${r.req.method} ${r.name}`).join('\n');
  if (name !== 'run_request') throw new Error('Unknown tool');
  const item = session.requests.find(r => r.name === args?.name);
  if (!item) throw new Error('No request with that name');
  const { response, tests } = await runRequest(session, item);
  return JSON.stringify({ status: response.code, time: response.time, tests, body: response.body.slice(0, 20000) });
}

const reply = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
for await (const line of createInterface({ input: process.stdin })) {
  let message;
  try { message = JSON.parse(line); } catch { continue; }
  const { id, method, params } = message;
  if (id === undefined) continue; // notifications need no answer
  if (method === 'initialize') reply(id, { result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sausage-man', version: '1' } } });
  else if (method === 'tools/list') reply(id, { result: { tools } });
  else if (method === 'tools/call') {
    try { reply(id, { result: { content: [{ type: 'text', text: await call(params) }] } }); }
    catch (e) { reply(id, { result: { content: [{ type: 'text', text: e.message }], isError: true } }); }
  } else if (method === 'ping') reply(id, { result: {} });
  else reply(id, { error: { code: -32601, message: 'Method not found' } });
}
session.close();
