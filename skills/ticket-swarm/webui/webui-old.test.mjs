// Closed issues in the Web UI: they ask for nothing, and their finished runs are old.
// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { allDecisions } from '../runner/decisions.mjs';
import { snapshot } from './webui-model.mjs';

const ROOT = fileURLToPath(new URL('../fixtures/webui', import.meta.url));
const DIR = fileURLToPath(new URL('../fixtures/webui/.claude/swarm', import.meta.url));
const NOW = new Date('2026-11-20T12:00:00.000Z');
const dead = () => false;
const view = (opts) => snapshot(ROOT, NOW, { key: 'p200', pidAlive: dead, ...opts });
const stopped = (list) => list.map((x) => x.ticket).filter((n) => n !== null);

void test('a closed ticket has no decision', () => {
  assert.ok(stopped(allDecisions(DIR, NOW)).includes(204));
  const open = stopped(allDecisions(DIR, NOW, new Set([204])));
  assert.ok(!open.includes(204));
  assert.ok(open.includes(203));
});

void test('a closed ticket of a run with no runner shows closed and has no alert', () => {
  const { run } = view({ closed: new Set([204]) });
  assert.equal(run.tickets.find((x) => x.n === 204).phase, 'closed');
  assert.ok(!stopped(run.alerts).includes(204));
  assert.ok(stopped(run.alerts).includes(203));
});

void test('a run of a closed parent is old, comes last and asks for nothing', () => {
  const { runs, run } = view({ closed: new Set([200]) });
  assert.deepEqual(
    runs.map((r) => [r.key, r.old]),
    [
      ['p100', false],
      ['p200', true],
    ],
  );
  assert.equal(run.died, false);
  assert.deepEqual(run.alerts, []);
});

void test('a run of an open parent is not old', () => {
  assert.deepEqual(
    view({ closed: new Set([101]) }).runs.map((r) => r.old),
    [false, false],
  );
});
