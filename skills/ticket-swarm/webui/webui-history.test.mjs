// The round history in the Web UI view model, from a state file as the runner writes it.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { roundHistory } from './webui-history.mjs';
import { snapshot } from './webui-model.mjs';

const N = 100;

/** The ticket of the view model for a run whose state file holds `ticket`. */
function viewTicket(t, ticket) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-history-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const state = { key: `t${N}`, base: 'base', tickets: { [N]: ticket } };
  writeFileSync(path.join(dir, `t${N}.json`), JSON.stringify(state));
  return snapshot(root, new Date()).run.tickets.find((x) => x.n === N);
}

const OLD = { phase: 'done', failures: 1, rounds: 2, rows: [], findings: [] };

void test('the view model shows the recorded rounds in order, with verdict and stage', (t) => {
  const history = [
    { round: 1, verdict: 'fail', stage: 'review', agents: [], gates: [], findings: [] },
    { round: 2, verdict: 'pass', agents: [], gates: [], findings: [] },
  ];
  const ticket = { ...OLD, history };
  const view = viewTicket(t, ticket);
  assert.deepEqual(view.history, history);
  assert.deepEqual(roundHistory(ticket), view.history);
});

void test('a state with no history gives an empty list', (t) => {
  assert.deepEqual(roundHistory(OLD), []);
  assert.deepEqual(roundHistory({}), []);
  assert.deepEqual(viewTicket(t, OLD).history, []);
});
