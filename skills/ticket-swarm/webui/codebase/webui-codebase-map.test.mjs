import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { MAP, makeArchitectureRepo } from '../../fixtures/architecture-harness.mjs';
import { mapGaps, mapNow, mapRun } from './webui-codebase-map.mjs';

const OLD_MAP = MAP.replace('`cli/export.mjs`', '`cli/export.mjs`, `cli/gone.mjs`');
const HALF_MAP = OLD_MAP.replace(', `cli/gone.mjs`', '');
const NEW_MAP = OLD_MAP.replace(', `cli/gone.mjs`', ', `tools/stray.mjs`');

function repoWith(t, map) {
  const repo = makeArchitectureRepo();
  t.after(() => repo.cleanup());
  const file = path.join(repo.root, 'docs', 'MAP.md');
  writeFileSync(file, map);
  execFileSync('git', ['add', '-A'], { cwd: repo.root });
  return { root: repo.root, file };
}

function answers(...maps) {
  const calls = [];
  const run = async (options) => {
    calls.push(options);
    return { status: 'pass', map: maps[Math.min(calls.length, maps.length) - 1], costUsd: 0.1 };
  };
  return { calls, run };
}

const draw = async () => null;

test('a whole update repairs what the first answer left out, with the model it was given', async (t) => {
  const { root } = repoWith(t, OLD_MAP);
  const before = await mapGaps(root);
  assert.deepEqual([before.made, before.gone], [true, ['cli/gone.mjs']]);
  assert.ok(before.unmapped.includes('tools/stray.mjs'));
  const { calls, run } = answers(HALF_MAP, NEW_MAP);
  const by = { model: 'opus', effort: 'high', provider: 'claude' };
  await mapRun({ root, mode: 'update', dryRun: true, whole: true, by, run, draw });
  assert.deepEqual(
    calls.map(({ model, effort, provider }) => [model, effort, provider]),
    [
      ['opus', 'high', 'claude'],
      ['opus', 'high', 'claude'],
    ],
  );
  const after = await mapGaps(root);
  assert.deepEqual([after.unmapped, after.gone, Boolean(after.draft)], [[], [], true]);
});

test('the update waits for the owner to save it, and the plan reads it before that', async (t) => {
  const { root, file } = repoWith(t, OLD_MAP);
  const { run, calls } = answers(NEW_MAP);
  await mapRun({ root, mode: 'update', dryRun: true, whole: true, run, draw });
  assert.equal(mapNow(root).text.trimEnd(), NEW_MAP.trimEnd());
  assert.match(mapNow(root).diff, /^\+.*tools\/stray\.mjs/mu);
  await mapRun({ root, mode: 'update', dryRun: true, whole: true, run, draw });
  assert.equal(calls.length, 1, 'a draft that places everything is not written again');
  assert.equal(mapNow(root).text.trimEnd(), NEW_MAP.trimEnd());
  writeFileSync(file, `${OLD_MAP}\nAnother hand changed it.\n`);
  assert.equal(mapNow(root).diff, null, 'a draft of an older map is not read');
});
