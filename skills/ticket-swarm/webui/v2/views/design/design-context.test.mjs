import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designContext } from './design-context.mjs';

const map = {
  places: [
    { id: 'home', name: 'Home' },
    { id: 'inbox', name: 'Inbox' },
  ],
  stories: [
    {
      id: 's1',
      story: 'Answer a question',
      steps: [
        { action: 'Open the Inbox', place: 'inbox', caption: 'One thing waits', state: 'walked' },
        { action: 'Press accept', place: 'inbox', state: 'blocked' },
      ],
    },
  ],
};

const byId = (seen, id) => seen.items.find((i) => i.id === id);

test('with nothing selected the map is sent and the rest says nothing now', () => {
  const seen = designContext({}, map);

  assert.equal(seen.title, 'UX: the journey map');
  assert.equal(byId(seen, 'map').detail, '2 places, 1 journey');
  assert.deepEqual(byId(seen, 'story').lines, []);
  assert.deepEqual(byId(seen, 'step').lines, []);
  assert.deepEqual(byId(seen, 'place').lines, []);
});

test('a place gets its own item', () => {
  const seen = designContext({ place: 'inbox' }, map);

  assert.equal(seen.title, 'UX: Inbox');
  assert.deepEqual(byId(seen, 'place').lines, ['The owner looks at the place Inbox on the UX map.']);
});

test('a step gives the journey, the step and its place', () => {
  const seen = designContext({ story: 's1', step: 0 }, map);

  assert.equal(seen.title, 'UX: Answer a question, step 1');
  assert.equal(byId(seen, 'story').detail, 'Answer a question');
  assert.deepEqual(byId(seen, 'step').lines, [
    'Step 1 of 2: Open the Inbox',
    'The step happens at the place Inbox.',
    'Caption of the step: One thing waits',
  ]);
  assert.equal(byId(seen, 'place').detail, 'Inbox');
});

test('a step that is not walked says its state', () => {
  const seen = designContext({ story: 's1', step: 1 }, map);

  assert.ok(byId(seen, 'step').lines.includes('State of the step: blocked'));
});
