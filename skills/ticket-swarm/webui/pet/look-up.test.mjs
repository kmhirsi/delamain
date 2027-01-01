import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import { LOOK_COMMAND } from './look-up.mjs';

const ROOT = path.join(import.meta.dirname, '../../../..');
const SERVER = path.join(import.meta.dirname, '../..', 'mcp', 'home-mcp.mjs');

test('the real tool process looks a real file up through its command', () => {
  const call = {
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'look', arguments: { view: 'codebase', about: 'pet-session.mjs' } },
  };
  const out = execFileSync(process.execPath, [SERVER, ROOT, 'none', LOOK_COMMAND], {
    input: `${JSON.stringify(call)}\n`,
    encoding: 'utf8',
  });
  const { result } = JSON.parse(out);
  assert.equal(result.isError, false, result.content[0].text);
  assert.match(result.content[0].text, /webui\/pet\/pet-session\.mjs: \d+ lines/u);
});
