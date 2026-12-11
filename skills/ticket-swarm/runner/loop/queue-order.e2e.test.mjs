// The run loop starts the tickets of each queue group by what they unblock, and logs the new order.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
// The loop, the board reads and the run log are real; the tracker is fake and a ticket "run" only closes it.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { boardWrite } from '../../fixtures/board-write.mjs';
import { FIELDS, OPTIONS, REAL, makeRepo } from '../../fixtures/pipeline-work-harness.mjs';
import { Swarm } from './loop.mjs';

const PARENT = 100;

/** `blocks` maps a ticket to the tickets it blocks; a blocker counts while it is open. */
function fakeTracker({ numbers, blocks, closed }) {
  const state = new Map([PARENT, ...numbers].map((n) => [n, closed.includes(n) ? 'CLOSED' : 'OPEN']));
  const reads = [];
  const status = new Map();
  const ref = (n) => ({ number: n, state: state.get(n) });
  const issueOf = (n) => ({
    id: `N${n}`,
    number: n,
    state: state.get(n),
    title: `Ticket ${n}`,
    body: '## What to build\n\nA thing.',
    projectItems: {
      nodes: [
        {
          id: `I${n}`,
          project: { id: 'P' },
          fieldValues: {
            nodes: [
              { name: status.get(n) ?? 'Ready', field: { id: 'S' } },
              { name: 'Sonnet', field: { id: 'M' } },
            ],
          },
        },
      ],
    },
    blockedBy: { nodes: numbers.filter((b) => blocks[b]?.includes(n)).map(ref) },
    blocking: { nodes: (blocks[n] ?? []).map(ref) },
    subIssues: { nodes: n === PARENT ? numbers.map(ref) : [] },
  });
  const gh = (args) => {
    const write = boardWrite(args);
    if (write) {
      if (write.fieldId === 'S') {
        status.set(Number(write.itemId.slice(1)), write.value);
      }
      return write.answer;
    }
    if (args[0] === 'api' && args[1] === 'graphql') {
      const arg = args.find((a) => /^n=\d+$/u.test(a));
      if (!arg) {
        return '{"data":{}}';
      }
      const n = Number(arg.slice(2));
      reads.push(n);
      return JSON.stringify({ data: { repository: { issue: state.has(n) ? issueOf(n) : null } } });
    }
    return args[0] === 'api' || args[0] === 'project' ? '' : '[]';
  };
  return { gh, reads, close: (n) => state.set(n, 'CLOSED') };
}

/**
 * Run the loop with one slot. `states` seeds the run state; `again` lists tickets whose first run
 * leaves them as they were, so the next scan sees the same queue.
 */
async function run(t, { numbers, blocks = {}, closed = [], only = numbers, parent, states = {}, again = [] }) {
  const root = makeRepo(t, []);
  const tracker = fakeTracker({ numbers, blocks, closed });
  t.after(() => {
    childProcess.execFileSync = REAL.execFileSync;
    syncBuiltinESMExports();
  });
  childProcess.execFileSync = (cmd, args, opts) =>
    cmd === 'gh' ? tracker.gh(args) : REAL.execFileSync(cmd, args, opts);
  syncBuiltinESMExports();
  t.mock.method(console, 'log', () => null);
  const swarmCfg = {
    claudeBin: path.join(root, '.claude', 'claude-fake'),
    autoPause: false,
    agentTimeoutMin: 10,
    slots: 1,
  };
  const cfg = { root, repo: 'o/r', o: 'o', r: 'r', owner: 'o', number: 1, projectId: 'P', fields: FIELDS };
  const swarm = new Swarm({ ...cfg, swarm: swarmCfg }, `t${PARENT}`, 'base');
  // One copy per ticket: tickets that share a seed object must not share their phase.
  for (const [n, T] of Object.entries(states)) {
    swarm.state.tickets[n] = { ...T };
  }

  const started = [];
  const held = new Set(again);
  swarm.runTicket = async (n) => {
    started.push(n);
    assert.ok(started.length <= 30, 'the loop keeps starting tickets');
    if (held.delete(n)) {
      return;
    }
    tracker.close(n);
    if (swarm.state.tickets[n]) {
      swarm.state.tickets[n].phase = 'done';
    }
  };
  /** The issue numbers read during each queue scan. */
  const scans = [];
  const queue = swarm.queue.bind(swarm);
  swarm.queue = (...args) => {
    const from = tracker.reads.length;
    const order = queue(...args);
    scans.push(tracker.reads.slice(from));
    return order;
  };

  await swarm.loop(parent ? { parent } : { only });
  const lines = readFileSync(swarm.logPath, 'utf8')
    .split(/\r?\n/u)
    .map((l) => /\bqueue(?: \d+\(\d+\))+\s*$/u.exec(l)?.[0].trim())
    .filter(Boolean);
  return { started, lines, scans };
}

test('the second ready ticket blocks a third: it starts first and the log holds the order', OPTIONS, async (t) => {
  const { started, lines } = await run(t, { numbers: [1, 2, 3], blocks: { 2: [3] } });
  assert.deepEqual(started, [2, 1, 3]);
  assert.deepEqual(lines, ['queue 2(1) 1(0)']);
});

test('the children of a parent are ranked the same way', OPTIONS, async (t) => {
  const { started, lines } = await run(t, { numbers: [1, 2, 3], blocks: { 2: [3] }, parent: PARENT });
  assert.deepEqual(started, [2, 1, 3]);
  assert.deepEqual(lines, ['queue 2(1) 1(0)']);
});

test('transitive dependents count, not only the direct ones', OPTIONS, async (t) => {
  const { started, lines } = await run(t, {
    numbers: [1, 2, 3, 4, 5, 6, 7],
    blocks: { 1: [6, 7], 2: [3], 3: [4], 4: [5] },
  });
  // Once 2 is done, 3 and 1 both unblock two; the longer chain of 3 goes first.
  assert.deepEqual(started.slice(0, 2), [2, 3]);
  assert.equal(lines[0], 'queue 2(3) 1(2)');
});

test('a closed dependent and one outside the run do not count; no line when the order stays', OPTIONS, async (t) => {
  const { started, lines } = await run(t, {
    numbers: [1, 2, 3, 4],
    blocks: { 2: [3, 4] },
    closed: [3],
    only: [1, 2, 3],
  });
  assert.deepEqual(started, [1, 2]);
  assert.deepEqual(lines, []);
});

test(
  'resumed tickets start before sub-tickets, and those before ready ones; each group is ranked',
  OPTIONS,
  async (t) => {
    const resumed = { phase: 'resume', rounds: 1 };
    const sub = { phase: 'new', rounds: 0, source: 100 };
    const { started } = await run(t, {
      numbers: [1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 24, 25],
      // The ready group unblocks the most, the resume group the least.
      blocks: { 2: [3], 12: [13, 4], 22: [23, 24, 25] },
      only: [1, 2, 3, 4, 21, 22, 23, 24, 25],
      states: { 1: resumed, 2: resumed, 11: sub, 12: sub, 13: sub },
    });
    assert.deepEqual(started.slice(0, 6), [2, 1, 12, 11, 13, 22]);
  },
);

test('each issue is read at most once in one queue scan', OPTIONS, async (t) => {
  const { scans } = await run(t, {
    numbers: [1, 2, 3, 4, 5],
    blocks: { 2: [3], 3: [4] },
    closed: [5],
    parent: PARENT,
    states: { 1: { phase: 'resume', rounds: 1 } },
  });
  assert.ok(scans.length > 1);
  for (const reads of scans) {
    assert.deepEqual(
      reads.toSorted((a, b) => a - b),
      [...new Set(reads)].toSorted((a, b) => a - b),
    );
  }
});

test('the same queue line is not logged twice in a row; a changed order is logged again', OPTIONS, async (t) => {
  const { started, lines } = await run(t, {
    numbers: [1, 2, 3, 4, 5, 6, 7],
    blocks: { 2: [3, 5], 6: [7] },
    only: [1, 2, 3, 4, 5, 6, 7],
    again: [2],
  });
  assert.deepEqual(started.slice(0, 3), [2, 2, 6]);
  assert.deepEqual(lines, ['queue 2(2) 6(1) 1(0) 4(0)', 'queue 6(1) 1(0) 3(0) 4(0) 5(0)']);
});
