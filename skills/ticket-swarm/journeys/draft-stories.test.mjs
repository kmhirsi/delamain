import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OPEN } from './draft-steps.mjs';
import map from './stories/draft-map.mjs';
import ui from './stories/draft-ui.mjs';
import { TARGETS, stepFor } from './targets.mjs';

test('a story that changes a draft goes on when the new draft is there, not while the old one is open', () => {
  for (const story of [map, ui]) {
    const revise = story.steps.find((step) => step.id === 'revise');
    for (const { id } of TARGETS) {
      const { settle } = stepFor(revise, id);
      assert.ok(settle && settle !== OPEN, `${story.id} on ${id} waits for ${settle}`);
    }
  }
});
