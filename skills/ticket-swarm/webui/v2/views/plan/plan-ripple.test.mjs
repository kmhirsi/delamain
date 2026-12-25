import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { rippleStrip, rippleWords } = await import('./plan-ripple.mjs');

const ASK = 'Update the plan to match?';
const said = (kind, what, state = 'offered') => rippleWords({ kind, what, state });

test('the strip is a sentence for each kind of change', () => {
  assert.equal(
    said('answer', 'What happens when you turn it off?'),
    `You answered "What happens when you turn it off?". ${ASK}`,
  );
  assert.equal(said('choice', 'Tabs'), `You chose "Tabs". ${ASK}`);
  assert.equal(said('ask', 'Use fewer files.'), `You asked: "Use fewer files". ${ASK}`);
  assert.equal(said('impact', ''), `The impact is newer than the tickets. ${ASK}`);
  assert.equal(said('choice', 'Tabs', 'running'), 'You chose "Tabs". The rest of the plan follows.');
  assert.equal(said('choice', 'Tabs', 'done'), 'You chose "Tabs". The rest of the plan followed.');
});

test('a long ask is quoted by its first words, and one asked on a lens without the name of the lens', () => {
  const long = said('ask', `Put the switch in the head of the page ${'and more words '.repeat(10)}`);
  assert.match(long, /^You asked: "Put the switch in the head of the page and[^"]*…"\. Update/u);
  assert.ok(long.length < 120, long);
  assert.equal(said('ask', 'On the UX lens: About "remote": rename it'), `You asked: "rename it". ${ASK}`);
});

test('the strip shows the sentence and keeps the whole text in its title', () => {
  const what = `Rename the page ${'and the button '.repeat(10)}`.trim();
  const cascade = { kind: 'ask', what, state: 'offered', from: 1, steps: { spec: 'queued' } };
  const line = rippleStrip({ cascade, revisions: [] }, {}).querySelector('.pf-ripple-what');
  assert.equal(line.textContent, rippleWords(cascade));
  assert.equal(line.getAttribute('title'), what);
});
