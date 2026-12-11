// The Web UI reads what a real `catchup` of the runner leaves behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { OPTIONS, PARENT, configOf, makeRepo as catchupRepo } from '../../fixtures/catchup-harness.mjs';
import { STARTS } from '../../runner/commands/start.mjs';
import { snapshot } from './webui-model.mjs';

/** The gate: fails with one failing test when `.claude/fail` exists. */
const GATE = `
import { existsSync } from 'node:fs';
import path from 'node:path';
if (existsSync(path.join(import.meta.dirname, 'fail'))) {
  console.log('✖ the parent keeps its totals (3ms)');
  process.exit(1);
}
`;

const makeRepo = (t) => catchupRepo(t, 'webui-catchup-e2e-', GATE);

async function runCatchUp(root) {
  const cfg = configOf(root, { checks: [`node "${path.join(root, '.claude', 'gate.mjs')}"`] });
  await STARTS.catchup({ cfg, current: 'main' }, [String(PARENT)]);
}

/** The catch-up of the parent as the Web UI shows it after its runner ended. */
const shown = (root) => snapshot(root, new Date(), { pidAlive: () => false }).parents?.[PARENT]?.catchUp;

void test('the Web UI shows a finished catch-up as done', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await runCatchUp(root);
  assert.equal(shown(root)?.phase, 'done');
});

void test('the Web UI shows the failing tests of a catch-up whose gate failed', OPTIONS, async (t) => {
  const root = makeRepo(t);
  writeFileSync(path.join(root, '.claude', 'fail'), '');
  await assert.rejects(runCatchUp(root), /catch-up gate failed/u);
  const c = shown(root);
  assert.equal(c?.phase, 'failed');
  assert.match((c.failedTests ?? []).join('\n'), /the parent keeps its totals/u);
});
