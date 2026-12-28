import assert from 'node:assert/strict';
import { test } from 'node:test';
import { designAsk } from './codebase-design-ask.mjs';

test('a design review is asked about the place in focus, or about what the branch changes', () => {
  assert.equal(
    designAsk({ part: 'Store', area: 'Saves' }).text,
    'Review the design of Saves in Store, as the code is now.',
  );
  assert.equal(designAsk({ part: 'Store' }).text, 'Review the design of Store, as the code is now.');
  assert.equal(designAsk(null).text, 'Review the design of what this branch changes.');
  for (const place of [null, { part: 'Store' }]) {
    assert.match(designAsk(place).brief, /design-notes skill[\s\S]*report_design_notes/u);
  }
});
