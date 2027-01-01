import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { lookUp } from './look-up.mjs';
import { readSeen, writeSeen } from './look-boards.mjs';

const child = (n, title, more = {}) => ({ n, title, status: 'Ready', blockedBy: [], rounds: 0, cost: 0, ...more });
const boards = [
  {
    parent: { n: 12, title: 'Dark mode', status: 'In progress' },
    children: [
      child(13, 'Colours', { status: 'In review', step: 'review' }),
      child(14, 'Switch', {
        blockedBy: [13, 99],
        cost: 0.5,
        history: [{ findings: ['old'] }, { findings: [{ text: 'No label.' }] }],
      }),
    ],
  },
  null,
];

test('a ticket is looked up from what the server saw last', async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'seen-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(readSeen(root), []);
  writeSeen(root, boards);
  const ticket = await lookUp(root, { view: 'map', about: '#14' });
  assert.equal(ticket.place.hash, '#feature/12?sel=14');
  assert.deepEqual(ticket.place.trail, ['Execution', '#12 Dark mode']);
  assert.match(ticket.text, /Waits for: #13 Colours \(In review, review\), #99\./u);
  assert.match(ticket.text, /- No label\./u);
  assert.doesNotMatch(ticket.text, /old/u);
  const feature = await lookUp(root, { view: 'map', about: '12' });
  assert.equal(feature.place.hash, '#feature/12');
  assert.match(feature.text, /2 tickets.*- #13 Colours: In review, review/su);
  assert.match((await lookUp(root, { view: 'map', about: '#500' })).text, /gh issue view 500/u);
  assert.match((await lookUp(root, { view: 'map', about: 'dark' })).text, /number of a ticket/u);
});
