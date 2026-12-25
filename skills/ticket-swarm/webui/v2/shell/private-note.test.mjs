import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawPrivate } from './private-note.mjs';

const repo = { sharedRepo: 'acme/payments', ticketRepo: 'me/payments-notes', alert: null };
const alert = {
  tone: 'red',
  text: 'Your files were changed in the same place on two machines.',
  detail: 'Nothing more is saved.',
  prompt: 'Merge my files.',
};

function parts() {
  return { chip: document.createElement('span'), strip: document.createElement('section') };
}

void test('outside private mode there is no chip and no banner', () => {
  const at = parts();
  drawPrivate(at, { webui: {} });
  assert.equal(at.chip.hidden, true);
  assert.equal(at.strip.hidden, true);
});

void test('private mode shows the chip, and a sync conflict is a banner with a chat button', () => {
  const at = parts();
  drawPrivate(at, { webui: { private: repo } });
  assert.equal(at.chip.hidden, false);
  assert.equal(at.strip.hidden, true);
  const drafts = [];
  drawPrivate(at, { webui: { private: { ...repo, alert } } }, { draft: (text) => drafts.push(text) });
  assert.equal(at.strip.hidden, false);
  assert.match(at.strip.textContent, /two machines/u);
  const button = [...at.strip.querySelectorAll('button')].at(0);
  assert.ok(button.querySelector('img.dm'));
  button.fire('click');
  assert.deepEqual(drafts, ['Merge my files.']);
});

void test('a failed save with nothing to merge points at Health', () => {
  const at = parts();
  drawPrivate(at, { webui: { private: { ...repo, alert: { ...alert, prompt: undefined } } } });
  assert.equal(at.strip.querySelectorAll('button').length, 0);
  assert.equal(at.strip.querySelector('a').getAttribute('href'), '#health');
});
