// The run after an optimizer split: the real runner and git, a fake agent runner and tracker.
// End-to-end: the file is stopped 30 s over its slowest recorded passing run (`bin/test-unit.mjs`).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  SOURCE,
  HANG_TIMEOUT_MIN,
  commitFile,
  work,
  fail,
  runSwarm,
  OPTIONS,
  tooBig,
  splitRanToTheEnd,
} from '../../fixtures/optimizer-loop-harness.mjs';
import { readEvents } from './optimizer-events.mjs';

void test('after a split a ticket run takes the sub-tickets and closes the source', OPTIONS, async (t) => {
  const run = await runSwarm(t, { script: tooBig });
  splitRanToTheEnd(run);
  const after = run.tracker.events.slice(run.tracker.events.indexOf(`start optimizer ${SOURCE}`) + 1);
  assert.deepEqual(
    after.filter((e) => e === `start coder ${SOURCE}`),
    [],
    'the split source was coded again',
  );
});

void test('after a split a parent run takes the sub-tickets and closes the source', OPTIONS, async (t) => {
  const run = await runSwarm(t, { script: tooBig, parent: 1 });
  splitRanToTheEnd(run);
});

/** The first coder run commits half of its work and leaves a file uncommitted, then hangs. */
function halfDone(it) {
  commitFile(it.cwd, 'source.txt', 'half\n');
  writeFileSync(path.join(it.cwd, 'wip.txt'), 'not committed\n');
}

void test('uncommitted work of a timed-out attempt is not lost in a split', OPTIONS, async (t) => {
  const run = await runSwarm(t, {
    timeoutMin: HANG_TIMEOUT_MIN,
    script: (r) => {
      if (r.n === SOURCE && r.role === 'coder' && r.index === 1) {
        return { hang: true, before: halfDone };
      }
      if (r.n === SOURCE && r.role === 'coder') {
        return { out: work }; // a retry that commits nothing
      }
      return r.role === 'reviewer' && r.n === SOURCE ? { out: fail } : null;
    },
  });
  assert.ok(run.sub('a'), run.log);
  const [first] = run.agents.of('coder', run.sub('a').n);
  assert.ok(first?.has['source.txt'], `the committed work is not in the sub-ticket base\n${run.log}`);
  assert.ok(first.has['wip.txt'], `the uncommitted work is not in the sub-ticket base\n${run.log}`);
  assert.ok(run.files.includes('source.txt'), run.log);
  assert.ok(run.files.includes('wip.txt'), run.log);
});

void test('SKILL.md documents the optimizer role and config, with no repo specifics', () => {
  const text = readFileSync(new URL('../../SKILL.md', import.meta.url), 'utf8');
  assert.match(text, /swarm-optimizer/u);
  assert.match(text, /swarm\.optimizer|"optimizer"/u);
  for (const key of ['compactions', 'failRounds', 'cost']) {
    assert.match(text, new RegExp(`\\b${key}\\b`, 'u'));
  }
  assert.doesNotMatch(text, /pipeline[- ]city|kodawari/iu);
});

void test('the answer event of a split names the new children', OPTIONS, async (t) => {
  const run = await runSwarm(t, { script: tooBig });
  const answer = readEvents(run.swarm.dir, `t${SOURCE}`).find((e) => e.event === 'answer');
  assert.equal(answer?.answer, 'split', run.log);
  assert.deepEqual(
    answer.children.toSorted((a, b) => a - b),
    run.subs.map((i) => i.n).toSorted((a, b) => a - b),
  );
});

void test('SKILL.md says the optimizer is on by default and false turns it off', () => {
  const text = readFileSync(new URL('../../SKILL.md', import.meta.url), 'utf8');
  const line = text.split('\n').find((l) => /swarm\.optimizer|"optimizer"/u.test(l) && /config/iu.test(l));
  assert.ok(line, 'no config line for the optimizer');
  assert.match(line, /on by default/iu);
  assert.match(line, /optimizer"?\s*:\s*false|optimizer: false|`false`/u);
});
