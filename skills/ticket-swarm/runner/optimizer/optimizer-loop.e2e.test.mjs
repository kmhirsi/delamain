import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SOURCE,
  HANG_TIMEOUT_MIN,
  fail,
  KEEP,
  runSwarm,
  optimizerRuns,
  OPTIONS,
  sizeScript,
  noLadderStep,
} from '../../fixtures/optimizer-loop-harness.mjs';
import { readEvents } from './optimizer-events.mjs';

void test('with swarm.optimizer false, a FAIL climbs the ladder and no optimizer runs', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    optimizer: false,
    script: (r) => {
      if (r.role === 'coder' && r.index === 1) {
        return { compactions: 9, cost: 50 };
      }
      return r.role === 'reviewer' && r.index === 1 ? { out: fail } : null;
    },
  });
  assert.equal(optimizerRuns(run).length, 0, run.log);
  assert.deepEqual(
    run.agents.of('coder').map((r) => r.effort),
    ['medium', 'high'],
    run.log,
  );
  assert.equal(run.subs.length, 0);
  assert.equal(run.tracker.get(SOURCE).state, 'CLOSED', run.log);
  assert.ok(run.files.includes('source.txt'), run.log);
});

void test('a ticket inside every limit starts no optimizer', OPTIONS, async (t) => {
  const run = await runSwarm(t);
  assert.equal(optimizerRuns(run).length, 0, run.log);
  assert.equal(run.tracker.get(SOURCE).state, 'CLOSED', run.log);
});

void test(
  'with no swarm.optimizer key, a scripted ticket that hits a trigger runs the optimizer',
  OPTIONS,
  async (t) => {
    const run = await runSwarm(t, { optimizer: null, script: sizeScript });
    assert.equal(optimizerRuns(run).length, 1, run.log);
    noLadderStep(run);
    assert.equal(run.subs.length, 2, run.log);
  },
);

void test('with swarm.optimizer false, a size FAIL starts no optimizer and climbs the ladder', OPTIONS, async (t) => {
  const run = await runSwarm(t, { optimizer: false, script: sizeScript });
  assert.equal(optimizerRuns(run).length, 0, run.log);
  assert.equal(run.subs.length, 0, run.log);
  assert.ok(
    run.agents.of('coder').some((r) => r.effort !== 'medium'),
    run.log,
  );
});

void test('a cost trigger starts the optimizer once, and running agents are not cut', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    optimizer: { cost: 1 },
    script: (r) => {
      if (r.role === 'coder') {
        return { cost: 5 };
      }
      if (r.role === 'tester' && r.index === 1) {
        return { delay: 400 };
      }
      if (r.role === 'optimizer') {
        return { out: KEEP };
      }
      return r.role === 'reviewer' && r.index <= 2 ? { out: fail } : null;
    },
  });
  assert.equal(optimizerRuns(run).length, 1, run.log);
  assert.deepEqual(
    run.agents.runs.filter((r) => r.killed),
    [],
    'an agent was cut',
  );
  assert.ok(run.agents.of('tester')[0].ended, run.log);
  assert.equal(run.tracker.get(SOURCE).state, 'CLOSED', run.log);
});

void test('a timeout trigger starts the optimizer once, also when a later round times out', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    timeoutMin: HANG_TIMEOUT_MIN,
    script: (r) => {
      if (r.role === 'coder' && (r.index === 1 || r.index === 3)) {
        return { hang: true };
      }
      if (r.role === 'optimizer') {
        return { out: KEEP };
      }
      return r.role === 'reviewer' && r.index === 1 ? { out: fail } : null;
    },
  });
  assert.equal(optimizerRuns(run).length, 1, run.log);
});

void test('the runner writes a start event and an answer event of the optimizer', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    optimizer: { failRounds: 1 },
    script: (r) => {
      if (r.role === 'optimizer') {
        return { out: KEEP, cost: 0.25 };
      }
      return r.role === 'reviewer' && r.index === 1 ? { out: fail } : null;
    },
  });
  const events = readEvents(run.swarm.dir, `t${SOURCE}`);
  assert.deepEqual(
    events.map((e) => e.event),
    ['start', 'answer'],
    run.log,
  );
  const [start, answer] = events;
  assert.equal(start.ticket, SOURCE);
  assert.equal(start.trigger, 'failRounds');
  assert.ok(start.reason, 'the start event has no reason');
  assert.equal(answer.id, start.id);
  assert.equal(answer.ticket, SOURCE);
  assert.equal(answer.answer, 'keep');
  assert.equal(answer.reasons, KEEP.reason);
  assert.equal(answer.costUsd, 0.25);
});

void test('the optimizer prompt holds the findings of each round', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    optimizer: { failRounds: 1 },
    script: (r) => {
      if (r.role === 'optimizer') {
        return { out: KEEP };
      }
      return r.role === 'reviewer' && r.index === 1 ? { out: fail } : null;
    },
  });
  const [{ prompt }] = optimizerRuns(run);
  assert.match(prompt, /Round 1 \(tier2 medium, ended at: review\):/, run.log);
  assert.match(prompt, /- coder, large: source\.txt: half of the work is not done/, run.log);
});
