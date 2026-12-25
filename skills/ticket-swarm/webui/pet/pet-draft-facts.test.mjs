import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { mapFacts, stepChanges, stepFacts, storyFacts, storyOf, tokenChanges, tokenFacts } from './pet-draft-facts.mjs';

const STORY = `import { open } from '../steps.mjs';

export default {
  id: 'notes',
  order: 3,
  story: 'Writing a note',
  about: \`The owner writes a note.\`,
  steps: [
    { id: 'open', action: 'Open the app', caption: 'The list of notes.', go: async () => {} },
    open('write', 'Press New', { wait: 2 }, 'An empty note.'),
  ],
};
`;

describe('the facts of a draft', () => {
  it('finds the tokens a stylesheet changes, adds and drops', () => {
    const before = ':root {\n  --accent: #06c;\n  --gap: 4px;\n  --old: 1;\n}\n.dark { --accent: #9cf; }\n';
    const after = ':root {\n  --accent:  light-dark(#c60, #fa3);\n  --gap: 4px;\n  --ring: 2px;\n}\n';
    const tokens = tokenChanges(before, after);
    assert.deepEqual(tokens, [
      { name: 'accent', where: ':root', before: '#06c', after: 'light-dark(#c60, #fa3)' },
      { name: 'ring', where: ':root', before: null, after: '2px' },
      { name: 'old', where: ':root', before: '1', after: null },
      { name: 'accent', where: '.dark', before: '#9cf', after: null },
    ]);
    assert.deepEqual(
      tokenFacts(tokens).map((fact) => fact.text),
      ['1 token changes', '1 new token', '2 tokens removed'],
    );
    const themed =
      '/* --accent: no; */\n:root { --accent: #06c; }\n@media (prefers-color-scheme: dark) {\n  :root { --accent: #9cf; }\n}\n';
    assert.deepEqual(tokenChanges(themed, themed.replace('#9cf', '#fc9')), [
      { name: 'accent', where: '@media (prefers-color-scheme: dark) :root', before: '#9cf', after: '#fc9' },
    ]);
    assert.deepEqual(tokenChanges(null, 'a { color: red; }'), []);
  });

  it('reads the steps of a story file without running it', () => {
    assert.deepEqual(storyOf(STORY), {
      id: 'notes',
      story: 'Writing a note',
      about: 'The owner writes a note.',
      steps: [
        { id: 'open', action: 'Open the app', caption: 'The list of notes.' },
        { id: 'write', action: 'Press New', caption: 'An empty note.' },
      ],
    });
    assert.equal(storyOf('export default 4;'), null);
    assert.equal(storyOf('export default {'), null);
    assert.equal(storyOf(null), null);
  });

  it('names a step that a helper or another file builds, and does not call it new', () => {
    const story = [
      "import { chat, asks, commits } from '../kit.mjs';",
      "const first = { id: 'map', action: 'Opens the map', caption: 'The map.' };",
      'const more = [];',
      'export default {',
      "  id: 'talk',",
      "  story: 'Talk',",
      '  steps: [',
      '    first,',
      '    chat,',
      "    asks('ask', WORDS[0], { caption: 'A draft.' }),",
      "    asks('revise', WORDS[1], { action: `replies: “${WORDS[1]}”`, caption: 'A newer draft.' }),",
      "    commits('MAP.md'),",
      '    ...more,',
      '  ],',
      '};',
    ].join('\n');
    assert.deepEqual(storyOf(story).steps, [
      { id: 'map', action: 'Opens the map', caption: 'The map.' },
      { id: 'chat', action: 'chat', caption: 'Defined outside this list.' },
      { id: 'ask', action: 'asks: ask', caption: 'A draft.' },
      { id: 'revise', action: 'replies: “…”', caption: 'A newer draft.' },
      { id: 'MAP.md', action: 'commits: MAP.md', caption: '' },
      { id: 'more', action: 'more', caption: 'Defined outside this list.' },
    ]);
    const longer = story.replace(
      "    commits('MAP.md'),",
      "    { id: 'look', action: 'Looks at the map', caption: 'The map.' },\n    commits('MAP.md'),",
    );
    const reworded = story.replace(
      "    commits('MAP.md'),",
      "    { ...commits('MAP.md'), caption: 'With their own message.' },",
    );
    assert.deepEqual(storyOf(reworded).steps[4], {
      id: 'MAP.md',
      action: 'commits: MAP.md',
      caption: 'With their own message.',
    });
    assert.equal(stepChanges(story, reworded).steps[4].mark, 'changed');
    assert.deepEqual(
      stepChanges(story, longer).steps.map((step) => step.mark),
      ['same', 'same', 'same', 'same', 'new', 'same', 'same'],
    );
  });

  it('marks the steps a draft adds, changes and drops', () => {
    const after = STORY.replace('The list of notes.', 'Every note, newest first.').replace(
      "    open('write', 'Press New', { wait: 2 }, 'An empty note.'),\n",
      "    { id: 'share', action: 'Press Share', caption: 'A link to the note.' },\n",
    );
    const story = stepChanges(STORY, after);
    assert.deepEqual(
      story.steps.map((step) => [step.id, step.mark]),
      [
        ['open', 'changed'],
        ['share', 'new'],
      ],
    );
    assert.deepEqual(
      story.removed.map((step) => step.id),
      ['write'],
    );
    assert.deepEqual(
      stepFacts(story).map((fact) => fact.text),
      ['1 new step', '1 step changes', '1 step removed'],
    );
    assert.deepEqual(stepFacts(stepChanges(null, STORY)), [{ tone: 'green', text: 'New story, 2 steps' }]);
    assert.equal(stepChanges(STORY, 'not a story'), null);
    assert.deepEqual(stepFacts(null), []);
  });

  it('says what a draft of the map and of the stories changes', () => {
    const map = {
      parts: { Notes: 'same', Sync: 'new', Store: 'changed', Shelf: 'renamed' },
      areas: { 'Sync\nQueue': 'new', 'Store\nShelf files': 'renamed' },
      removed: ['Old'],
    };
    assert.deepEqual(
      mapFacts(map).map((fact) => `${fact.tone}: ${fact.text}`),
      [
        'green: 1 new part',
        'blue: 1 part changes',
        'blue: 1 part renamed',
        'green: 1 new area',
        'blue: 1 area renamed',
        'red: 1 part removed',
      ],
    );
    const stories = { stories: { a: 'new', b: 'new', c: 'same' }, removed: [] };
    assert.deepEqual(storyFacts(stories), [{ tone: 'green', text: '2 new stories' }]);
  });
});
