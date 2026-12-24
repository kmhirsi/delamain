import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ACCEPT, HOLD, readState, updateState } from './demo-gaps.mjs';
import { approve, humanCommand, sendBack } from './demo-owner.mjs';

const PARENT = 7;
const HUMAN = 20;
const AT = { parent: PARENT, milestone: `human-${HUMAN}` };

function setup(t, { planned = 'Human', state = 'OPEN' } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'demo-owner-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const calls = [];
  const note =
    (name, value) =>
    (...args) => {
      calls.push([name, ...args]);
      return value;
    };
  const tracker = {
    getIssue: () => ({ state, item: { planned } }),
    createIssue: note('create', 41),
    addSubIssue: note('sub'),
    setPlanned: note('planned'),
    setStatus: note('status'),
    addBlockedBy: note('blocked'),
  };
  const close = (_cfg, n, { body }) => calls.push(['close', n, body]);
  const own = () => readState(root, PARENT).milestones?.[AT.milestone];
  const answer = (id) =>
    JSON.parse(readFileSync(path.join(root, '.claude', 'swarm', 'ask', `${id}.answer.json`), 'utf8')).label;
  return { root, calls, own, answer, deps: { cfg: { root }, tracker, close } };
}

test('an approval closes the ticket with the note of the owner', (t) => {
  const { calls, deps } = setup(t);
  approve({ parent: PARENT, n: HUMAN, text: ' Looks right. ' }, deps);

  assert.deepEqual(calls, [['close', HUMAN, 'Approved by the owner in the Web UI.\n\nLooks right.']]);
});

test('an approval answers the open question of the demo, so that it is not asked twice', (t) => {
  const { root, own, answer, deps } = setup(t);
  updateState(root, AT, () => ({ pending: { id: 'p7-20-demo' } }));
  approve({ parent: PARENT, n: HUMAN }, deps);

  assert.equal(answer('p7-20-demo'), ACCEPT);
  assert.equal(own().pending, null);
});

test('sent back, the words of the owner become a ticket that blocks theirs', (t) => {
  const { root, calls, own, answer, deps } = setup(t);
  updateState(root, AT, () => ({ pending: { id: 'p7-20-demo' } }));
  const child = sendBack({ parent: PARENT, n: HUMAN, text: 'The list is empty.\nIt must show all.' }, deps);
  const [[, issue], ...links] = calls;

  assert.equal(child, 41);
  assert.match(issue.body, /## What to build\n\nThe list is empty\.\nIt must show all\./u);
  assert.match(issue.body, /## Parent\n\n#7/u);
  assert.ok(!issue.title.includes('\n'));
  assert.deepEqual(links, [
    ['sub', PARENT, 41],
    ['planned', 41, 'Tier 2'],
    ['status', 41, 'Ready'],
    ['blocked', HUMAN, 41],
  ]);
  assert.equal(answer('p7-20-demo'), HOLD);
  assert.deepEqual([own().gaps, own().pending], [[41], null]);
});

test('sending back needs words, and only an open ticket for a person takes an answer', (t) => {
  const open = setup(t);
  const agent = setup(t, { planned: 'Tier 1' });
  const closed = setup(t, { state: 'CLOSED' });

  assert.throws(() => sendBack({ parent: PARENT, n: HUMAN, text: '  ' }, open.deps), /what is wrong/u);
  assert.throws(() => approve({ parent: PARENT, n: HUMAN }, agent.deps), /not a ticket for a person/u);
  assert.throws(() => approve({ parent: PARENT, n: HUMAN }, closed.deps), /closed already/u);
  assert.deepEqual([open.calls, agent.calls, closed.calls], [[], [], []]);
});

test('the command needs a parent, a ticket and one answer', () => {
  for (const args of [[], ['7', '20'], ['7', '20', '--approve', '--back'], ['7', 'x', '--approve']]) {
    assert.throws(() => humanCommand({}, args), /human needs a parent/u, args.join(' '));
  }
});
