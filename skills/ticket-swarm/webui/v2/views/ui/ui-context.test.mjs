import { test } from 'node:test';
import assert from 'node:assert/strict';
import { uiContext } from './ui-context.mjs';

test('a section of the rules names the section and the files', () => {
  const seen = uiContext({ spec: false, name: 'Rules: Colour', files: ['a.mjs', 'b.css'] });

  assert.equal(seen.title, 'UI: Rules: Colour');
  assert.deepEqual(
    seen.items.map((i) => i.id),
    ['section', 'files'],
  );
  assert.equal(seen.items[0].detail, 'Rules: Colour');
  assert.deepEqual(seen.items[1].files, ['a.mjs', 'b.css']);
});

test('the design spec is one item and sends no files', () => {
  const seen = uiContext({ spec: true, name: 'x', files: ['a.mjs'] });

  assert.equal(seen.title, 'UI: the design spec');
  assert.equal(seen.items.length, 1);
  assert.equal(seen.items[0].files, undefined);
});
