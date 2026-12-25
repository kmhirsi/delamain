import '../agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captureStage, storyItems } from './design-draft.mjs';

const FILES = [{ path: 'journeys/stories/find-a-note.mjs' }];

void test('a drafted story shows its steps in order, with a chip on what is new or changed and the removed ones apart', () => {
  const items = storyItems(
    {
      id: 'find-a-note',
      story: 'Find a note',
      about: 'The owner types a word.',
      fresh: false,
      steps: [
        { id: 'open', action: 'The owner opens Notes', mark: 'same' },
        { id: 'type', action: 'types a word', caption: 'Only the notes that hold the word stay.', mark: 'changed' },
        { id: 'clear', action: 'clears the search', mark: 'new' },
      ],
      removed: [{ id: 'sort', action: 'sorts the notes' }],
    },
    FILES,
  );
  const [title, about, steps, gone] = items;
  assert.equal(title.textContent, 'Find a note');
  assert.equal(about.textContent, 'The owner types a word.');
  assert.deepEqual(
    steps.children.map((row) => [row.dataset.mark, row.textContent]),
    [
      ['same', 'The owner opens Notes'],
      ['changed', 'types a wordChangedOnly the notes that hold the word stay.'],
      ['new', 'clears the searchNew'],
    ],
  );
  assert.deepEqual(
    gone.children.map((row) => [row.dataset.mark, row.textContent]),
    [['removed', 'sorts the notesRemoved']],
  );
});

void test('a new story says so, and a file that does not read as a story sends the owner to the chat', () => {
  const [title] = storyItems({ id: 'x', story: 'Share a note', fresh: true, steps: [], removed: [] }, FILES);
  assert.equal(title.textContent, 'Share a noteNew story');
  const [note, ...rest] = storyItems(null, FILES);
  assert.equal(rest.length, 0);
  assert.match(note.textContent, /^journeys\/stories\/find-a-note\.mjs does not read as a story\./u);
});

void test('a capture started from the box runs once the view sees it, and is over when the view sees it end', () => {
  assert.equal(captureStage('asked', true), 'asked');
  assert.equal(captureStage('started', false), 'started');
  assert.equal(captureStage('started', true), 'running');
  assert.equal(captureStage('running', true), 'running');
  assert.equal(captureStage('running', false), 'done');
  assert.equal(captureStage('done', false), 'done');
  assert.equal(captureStage(null, true), null);
});
