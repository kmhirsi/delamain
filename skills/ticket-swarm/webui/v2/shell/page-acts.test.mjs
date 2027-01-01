import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ideaOf, leaveSeed, saidIn, takeSeed } from './feature-seed.mjs';
import { actOnPage, onPageActs } from './page-acts.mjs';

function hostWith(run) {
  const sent = [];
  onPageActs({
    model: () => ({ runs: [{ key: 'p9', live: true }, run], features: [{ n: 12, tickets: [] }] }),
    post: async (_path, body) => sent.push(body) > 0,
  });
  return sent;
}

test('pause and resume find the run of the feature, and say when there is none', async () => {
  const sent = hostWith({ key: 'p12', live: true, pause: null });
  assert.equal(await actOnPage({ action: 'pause_run', ticket: 12 }), 'Paused the run of #12.');
  assert.deepEqual(sent, [{ key: 'p12', action: 'pause', args: {} }]);
  await assert.rejects(actOnPage({ action: 'resume_run', ticket: 12 }), /no run to resume/u);
  await assert.rejects(actOnPage({ action: 'pause_run', ticket: 13 }), /no run to pause/u);
  const held = hostWith({ key: 'p12', live: false, pause: { all: true } });
  await actOnPage({ action: 'resume_run', ticket: 12 });
  assert.deepEqual(held, [{ key: 'p12', action: 'resume', args: { all: true } }]);
});

test('a feature takes its words, files and findings along, and the end of a long chat', () => {
  const idea = ideaOf({ title: 'One folder', summary: 'Why.', files: ['src/a.js'], findings: ['x:y'] });
  assert.equal(idea, 'One folder\n\nWhy.\n\nIt is about:\n- src/a.js\n\nFindings it would settle:\n- x:y');
  const items = [
    { kind: 'you', text: 'a'.repeat(30_000) },
    { kind: 'work', steps: [] },
    { kind: 'text', text: 'the end' },
  ];
  const said = saidIn({ items });
  assert.match(said, /^The start is left out\./u);
  assert.match(said, /Delamain: the end$/u);
  leaveSeed({ idea });
  assert.deepEqual([takeSeed(), takeSeed()], [{ idea }, null]);
});
