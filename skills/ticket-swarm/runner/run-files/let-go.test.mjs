import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { letGo } from './let-go.mjs';

const HOLDER = `
  const { spawn } = require('node:child_process');
  const long = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], {
    stdio: ['ignore', 'inherit', 'inherit'],
    detached: true,
    windowsHide: true,
  });
  long.unref();
  process.stdout.write(String(long.pid) + ' said');
`;

test('a command that ended is done, also while another program holds its output', async (t) => {
  const child = letGo(spawn(process.execPath, ['-e', HOLDER], { windowsHide: true }), 300);
  let said = '';
  child.stdout.on('data', (chunk) => {
    said += chunk;
  });
  t.after(() => process.kill(Number.parseInt(said, 10)));
  await once(child, 'exit');
  const ended = Date.now();
  const [code] = await once(child, 'close');
  assert.equal(code, 0);
  assert.match(said, /^\d+ said$/u);
  assert.ok(Date.now() - ended < 10_000, `closed ${Date.now() - ended} ms after its end`);
});

test('a command keeps all its output', async () => {
  const script = `process.stdout.write('x'.repeat(3_000_000))`;
  const child = letGo(spawn(process.execPath, ['-e', script], { windowsHide: true }), 50);
  let size = 0;
  child.stdout.on('data', (chunk) => {
    size += chunk.length;
  });
  await once(child, 'close');
  assert.equal(size, 3_000_000);
});
