import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { removeLater } from '../../fixtures/remove-later.mjs';

const launcher = pathToFileURL(path.join(import.meta.dirname, 'launcher.mjs')).href;
const ROUNDS = 3;
const AT_ONCE = 16;

async function buildAtOnce(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'stand-in-launcher-'));
  t.after(() => removeLater(base));
  const code = `import { launcherIn } from ${JSON.stringify(launcher)}; console.log(launcherIn(${JSON.stringify(base)}));`;
  const built = await Promise.all(
    Array.from({ length: AT_ONCE }, () => promisify(execFile)(process.execPath, ['--input-type=module', '-e', code])),
  );
  const files = new Set(built.map(({ stdout }) => stdout.trim()));
  assert.equal(files.size, 1);
  const [file] = files;
  assert.deepEqual(readdirSync(path.dirname(file)), [path.basename(file)]);
}

test('processes that build the stand-in agent at once all get it, and no draft stays', async (t) => {
  for await (const _ of Array.from({ length: ROUNDS }, (__, round) => round)) {
    await buildAtOnce(t);
  }
});
