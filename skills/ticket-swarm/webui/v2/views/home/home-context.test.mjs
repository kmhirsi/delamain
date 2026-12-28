import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homeContext } from './home-context.mjs';
import { AXES } from './home-status.mjs';

const model = (over = {}) => ({
  inbox: [],
  features: [],
  runs: [],
  shipped: [],
  status: { agents: 0, free: 0, spendToday: 0 },
  health: null,
  webui: { read: { sources: { health: true } } },
  ...over,
});

test('Home gives the sentence on top and one line per status tile', () => {
  const seen = homeContext(model({ inbox: [{}] }), { name: 'delamain' });

  assert.equal(seen.title, 'Home: delamain');
  assert.deepEqual(
    seen.items.map((i) => i.id),
    ['brief', 'status'],
  );
  assert.match(seen.items[0].lines[0], /One thing waits for you/u);
  assert.equal(seen.items[1].lines.length, AXES.length);
  assert.equal(seen.items[1].detail, `${AXES.length} views`);
});

test('Home names each plan in planning with the words of its row, in place of a sentence on top', () => {
  const plans = [{ name: 'Chat parity', station: 'Questions', word: 'Q16 asks you' }];
  const seen = homeContext(model(), { name: 'x', drafts: 1, plans });

  assert.deepEqual(
    seen.items.map((i) => i.id),
    ['plans', 'status'],
  );
  assert.deepEqual(seen.items[0].lines, ['Chat parity. Questions. Q16 asks you']);
  assert.equal(seen.items[0].detail, '1 plan');
});
