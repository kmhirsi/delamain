// The probe input of the UI check: one selector per key; `probePage` with a fake page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { probePage, probeSelectors } from './webui-probe.mjs';

const BELL = { role: 'button', name: 'Inbox*', within: { role: 'banner' } };
const ROW = { role: 'button', within: { role: 'listitem' } };

test('probeSelectors gives one key per selector and none for look checks', () => {
  const out = probeSelectors([
    { id: 'bell', kind: 'present', text: 'A bell', a: BELL },
    { id: 'pair', kind: 'layout', relation: 'above', text: 'x', a: BELL, b: ROW },
    { id: 'look', kind: 'look', text: 'Same tones' },
  ]);
  assert.deepEqual(out, { 'bell.a': BELL, 'pair.a': BELL, 'pair.b': ROW });
});

test('probeSelectors gives nothing for no checks', () => {
  assert.deepEqual(probeSelectors([]), {});
});

test('probePage returns an entry with boxes and overflow for each key', async () => {
  const page = {
    evaluate: async () => ({ 'bell.a': { boxes: [{ x: 1, y: 2, width: 3, height: 4 }], overflow: [false] } }),
  };
  const out = await probePage(page, { 'bell.a': BELL });
  assert.deepEqual(out['bell.a'].boxes, [{ x: 1, y: 2, width: 3, height: 4 }]);
  assert.deepEqual(out['bell.a'].overflow, [false]);
});
