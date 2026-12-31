import '../agents/agent-test-dom.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setChatRows } from '../../shell/chat-feed.mjs';
import { agentChat, agentOptions, agentWord } from './plan-agents.mjs';

const row = (lens, at, more) => ({ id: agentChat('p', lens), at, ...more });

test('a station says what its agent does, in words', () => {
  setChatRows([row('ui', 'work', { began: 1000 }), row('story', 'need'), row('code', 'done')]);
  assert.deepEqual(agentWord('p', 'ui', 13_000), ['working · 0:12', 'blue']);
  assert.deepEqual(agentWord('p', 'story'), ['asks you', 'amber']);
  assert.equal(agentWord('p', 'code'), null);
  assert.equal(agentWord('other', 'ui'), null);
  setChatRows([row('ui', 'fail')]);
  assert.deepEqual(agentWord('p', 'ui'), ['stopped', 'red']);
});

test('the chat of a view proposes or acts alone, with no other mode', () => {
  const options = {
    root: '/r',
    providers: [
      { id: 'claude', modes: [{ id: 'plan' }] },
      { id: 'agy', modes: [] },
    ],
  };
  const { providers } = agentOptions(options, 'claude');
  assert.deepEqual(
    providers.map(({ id, modes }) => [id, modes.map(({ name }) => name)]),
    [['claude', ['Proposes', 'Acts alone']]],
  );
  assert.equal(agentOptions(null, 'claude'), null);
});
