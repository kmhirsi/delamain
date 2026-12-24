import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const ROOT = path.join(import.meta.dirname, '..', '..');
const STARTS = /\b(?:findBin|findClaude|findAgy|claudeBin)\(/u;
const WRITES = /appendFileSync\([^)]*usage\.jsonl/su;
const LEDGER = 'usage/ledger.mjs';

const NO_AGENT_RUN = new Map([
  ['health/runtime/runtime.mjs', 'asks the CLI for its version'],
  ['providers/antigravity.mjs', 'defines the lookup of the program'],
  ['providers/claude.mjs', 'defines the lookup of the program'],
  ['providers/model-list.mjs', 'lists the models, with no model call'],
  ['runner/commands/commands.mjs', 'reads the plan usage, with no model call'],
  ['runner/loop/base.mjs', 'finds the program that runner/loop/agentrun.mjs starts and records'],
  ['webui/model/webui-providers.mjs', 'checks that the program is installed'],
  [
    'webui/orchestrators/webui-procs.mjs',
    'starts the orchestrator that webui/orchestrators/webui-orch-spend.mjs records',
  ],
  ['webui/server/webui-control.mjs', 'opens the CLI for a person, who sees its cost there'],
]);

function sources(dir = ROOT) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return ['node_modules', 'fixtures', 'journeys', 'v2'].includes(entry.name) ? [] : sources(file);
    }
    return entry.name.endsWith('.mjs') && !entry.name.endsWith('.test.mjs') ? [file] : [];
  });
}

const named = (file) => path.relative(ROOT, file).replaceAll('\\', '/');

test('every file that starts an agent CLI records the run in the usage ledger', () => {
  const silent = sources()
    .filter((file) => STARTS.test(readFileSync(file, 'utf8')))
    .filter((file) => !readFileSync(file, 'utf8').includes(LEDGER))
    .map(named)
    .filter((name) => !NO_AGENT_RUN.has(name));
  assert.deepEqual(silent, [], 'record the run with agent-streams/usage/ledger.mjs, or say why there is no agent run');
});

test('only the ledger writes to usage.jsonl', () => {
  const writers = sources()
    .filter((file) => WRITES.test(readFileSync(file, 'utf8')))
    .map(named);
  assert.deepEqual(writers, ['agent-streams/usage/ledger.mjs']);
});

test('every file listed as having no agent run still exists', () => {
  const all = new Set(sources().map(named));
  assert.deepEqual(
    [...NO_AGENT_RUN.keys()].filter((name) => !all.has(name)),
    [],
  );
});
