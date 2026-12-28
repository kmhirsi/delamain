import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { agentFiles } from '../agent-streams/agent-files/agent-files.mjs';
import { claudeProvider } from './claude.mjs';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const WINDOWS_LIMIT = 32_767;

test('an agent gets its own definition alone, so that its command stays far under the limit of Windows', () => {
  const roles = [...agentFiles(ROOT).keys()].filter((name) => name.startsWith('swarm-'));
  assert.ok(roles.length > 1);
  for (const role of roles) {
    const args = claudeProvider.workerArgs({ root: ROOT, role, model: 'haiku', effort: 'medium', schema: {} });
    const defs = JSON.parse(args[args.indexOf('--agents') + 1]);
    assert.deepEqual(Object.keys(defs), [role]);
    assert.ok(JSON.stringify(args).length < WINDOWS_LIMIT / 2, role);
  }
});

test('a role with no definition, or a run with no role, names none', () => {
  for (const role of [undefined, 'swarm-nobody']) {
    assert.ok(!claudeProvider.workerArgs({ root: ROOT, role }).includes('--agents'));
  }
});
