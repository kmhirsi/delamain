import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { healthSource } from './webui-health.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.join(HERE, 'webui-health.mjs');

test('the scripts the health child runs are files', () => {
  const text = readFileSync(SOURCE, 'utf8');
  const scripts = [...text.matchAll(/path\.join\(import\.meta\.dirname,\s*([^)]*\.mjs'?)\)/g)].map((m) => m[1]);
  assert.ok(scripts.length >= 2, 'the script paths are found');
  for (const args of scripts) {
    const parts = [...args.matchAll(/'([^']*)'/g)].map((m) => m[1]);
    const file = path.join(HERE, ...parts);
    assert.ok(existsSync(file), `${path.relative(HERE, file)} exists`);
  }
});

const SLOW = `
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
const go = path.join(import.meta.dirname, 'go');
const nap = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
const strict = { id: 'lint-strict', status: 'fail', detail: 'from the full read' };
const say = (answers, reads) =>
  console.log(JSON.stringify({ checks: [strict, { id: 'reads', status: 'pass', detail: String(reads) }], answers }));
let answers = 0;
let reads = 1;
say(answers, reads);
createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line) {
    for (const until = Date.now() + 60_000; !existsSync(go) && Date.now() < until; ) nap();
    reads += 1;
  }
  answers += 1;
  say(answers, reads);
}).on('close', () => process.exit(0));
`;

test('a read of one check does not wait for a full read, and a full read does not take its answer', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'health-only-'));
  const script = path.join(root, 'slow.mjs');
  writeFileSync(script, SLOW);
  writeFileSync(path.join(root, '.oxlintrc.json'), JSON.stringify({ rules: { eqeqeq: 'off' } }));
  const source = healthSource(root, { script });
  t.after(async () => {
    await source.close();
    rmSync(root, { recursive: true, force: true });
  });
  const detail = async (id) => (await source.health()).checks.find((one) => one.id === id).detail;
  await source.health();
  let full = false;
  const reading = source.recheck().then(() => {
    full = true;
  });
  await source.recheck(['lint-strict']);
  assert.equal(full, false, 'the full read still runs');
  assert.match(await detail('lint-strict'), /eqeqeq/u);
  assert.equal(await detail('reads'), '1');
  writeFileSync(path.join(root, 'go'), '');
  await reading;
  await source.recheck();
  assert.equal(await detail('reads'), '3');
});
