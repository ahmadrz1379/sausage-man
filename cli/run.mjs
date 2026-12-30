#!/usr/bin/env node
// node cli/run.mjs collection.json [-e environment.json] [--junit report.xml] [--bail]
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { load, runRequest } from './runner.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true,
  options: { env: { type: 'string', short: 'e' }, junit: { type: 'string' }, bail: { type: 'boolean' } } });
if (positionals.length !== 1) {
  console.error('usage: node cli/run.mjs collection.json [-e environment.json] [--junit report.xml] [--bail]');
  process.exit(2);
}

const session = load(positionals[0], values.env);
const cases = [];
// setNextRequest can loop, so stop somewhere
for (let i = 0, count = 0; i < session.requests.length && count < 1000; count++) {
  const item = session.requests[i];
  let errors = [], next;
  try {
    const result = await runRequest(session, item);
    next = result.next;
    errors = result.tests.filter(t => !t.ok).map(t => `${t.name}: ${t.error}`);
    if (!result.tests.length && result.response.code >= 400) errors = [`status ${result.response.code}`];
    console.log(`${errors.length ? 'FAIL' : 'ok  '} ${item.name}  ${result.response.code}  ${result.response.time} ms`);
    result.logs.forEach(line => console.log('     ' + line));
  } catch (e) {
    errors = [e.message];
    console.log(`FAIL ${item.name}`);
  }
  errors.forEach(e => console.log('     ' + e));
  cases.push({ name: item.name, error: errors.join('; ') });
  if (values.bail && errors.length) break;
  if (next === null) break;
  i = next === undefined ? i + 1 : session.requests.findIndex(r => r.name.split('/').pop() === next);
  if (i < 0) break;
}
session.close();

const failed = cases.filter(t => t.error).length;
console.log(`\n${cases.length} requests, ${failed} failed`);
if (values.junit) {
  const xml = s => String(s).replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]));
  writeFileSync(values.junit, `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="collection" tests="${cases.length}" failures="${failed}">\n` +
    cases.map(t => `  <testcase name="${xml(t.name)}">${t.error ? `<failure message="${xml(t.error)}"/>` : ''}</testcase>`).join('\n') + '\n</testsuite>\n');
}
process.exitCode = failed || !cases.length ? 1 : 0;
