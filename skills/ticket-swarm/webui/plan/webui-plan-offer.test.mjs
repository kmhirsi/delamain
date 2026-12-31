import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { after, test } from 'node:test';
import { TICKET_MODELS } from '../../runner/ladder/rubric.mjs';
import { answerTool } from '../../mcp/contract-mcp.mjs';
import { petSessions } from '../pet/pet-session.mjs';
import { readPlanChange } from './webui-plan-offer.mjs';
import { change, loadSession, patchSession } from './webui-plan.mjs';
import { viewAgents } from './webui-view-agents.mjs';

const made = [];
after(() => made.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const ticket = (id, more) => ({
  id,
  title: `Ticket ${id}`,
  body: 'Build it.',
  model: TICKET_MODELS[0],
  blockedBy: [],
  ...more,
});
const role = { plan: 'p1', lens: 'plan' };

function placed(more = {}) {
  const [root, home] = ['po-root-', 'po-home-'].map((name) => mkdtempSync(path.join(tmpdir(), name)));
  made.push(root, home);
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const session = {
    id: 'p1',
    root,
    name: 'A dark theme',
    idea: 'A dark theme',
    state: 'done',
    decisions: [],
    outline: [],
    draft: { title: 'A dark theme', body: 'The scope.', tickets: [ticket('a'), ticket('b', { blockedBy: ['a'] })] },
    claudeSession: 'planner-session',
    ...more,
  };
  writeFileSync(path.join(dir, 'p1.json'), JSON.stringify(session));
  patchSession({ home, id: 'p1', patch: () => ({}), revision: { by: 'planner', what: 'made', parts: ['interview'] } });
  return { root, home, now: () => loadSession({ home, id: 'p1' }) };
}

test('a change names one ticket, and every other one stays; the owner takes it back', () => {
  const { root, home, now } = placed();
  const agents = viewAgents({ root, home });
  const input = { title: 'b is smaller', set: { tickets: [{ id: 'b', body: 'Build half.' }] } };
  const offer = agents.offer(role, input);
  assert.deepEqual([offer.state, offer.lines.map(({ act, name }) => [act, name])], ['open', [['change', 'Ticket b']]]);
  assert.equal(now().draft.tickets[1].body, 'Build it.', 'an offer changes nothing');
  const { planRev } = agents.accept(role, { input });
  assert.deepEqual(
    now().draft.tickets.map(({ id, body, blockedBy }) => [id, body, blockedBy]),
    [
      ['a', 'Build it.', []],
      ['b', 'Build half.', ['a']],
    ],
  );
  agents.undo(role, planRev);
  assert.equal(now().draft.tickets[1].body, 'Build it.');
});

test('a dropped ticket is no blocker any more, and the scope changes on its own', () => {
  const { root, home, now } = placed();
  const agents = viewAgents({ root, home });
  agents.accept(role, { input: { title: 'No a', set: { scope: 'Smaller.' }, drop: { tickets: ['a'] } } });
  assert.deepEqual([now().draft.body, now().draft.tickets.map(({ blockedBy }) => blockedBy)], ['Smaller.', [[]]]);
});

test('a change that breaks the plan is not offered, and says why', () => {
  const session = placed().now();
  const why = (input) => readPlanChange(session, { title: 'x', ...input }).error;
  assert.match(why({ set: { tickets: [{ id: 'a', blockedBy: ['b'] }] } }), /loop/u);
  assert.match(why({ set: { tickets: [{ id: 'a', blockedBy: ['z'] }] } }), /waits for z/u);
  assert.match(why({ set: { tickets: [{ id: 'a', model: 'Nope' }] } }), /planned model/u);
  assert.match(why({ drop: { tickets: ['z'] } }), /no ticket z/u);
  assert.match(why({}), /empty/u);
  assert.match(readPlanChange({ ...session, published: {} }, { title: 'x' }).error, /on the board/u);
  assert.match(readPlanChange({ ...session, draft: null }, { title: 'x' }).error, /not written yet/u);
});

test('the planner reads the questions, the scope and the tickets with its tool', () => {
  const decisions = [{ id: 'q', question: 'Which theme?', status: 'asking', recommended: 'Dark' }];
  const { root, home } = placed({ decisions });
  const { text } = answerTool({ root, home, id: 'p1', lens: 'plan' }, 'read_contract', { view: 'plan' });
  assert.match(text, /Which theme\? \(recommended: Dark\)[\s\S]*The scope\.[\s\S]*Ticket a/u);
});

function planner() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    killed: false,
  });
  child.kill = () => {
    child.killed = true;
  };
  child.stdin.resume();
  child.say = (event) => child.stdout.write(`${JSON.stringify(event)}\n`);
  return child;
}

const tick = () => new Promise((done) => setTimeout(done, 20));
const block = (content) => ({
  type: 'assistant',
  message: { id: 'm1', content: [content], usage: { input_tokens: 90_000 } },
});

function chatting() {
  const place = placed();
  const child = planner();
  const agents = viewAgents({ root: place.root, home: place.home });
  const pet = petSessions({ root: place.root, home: place.home, agents, dir: path.join(place.root, 'pet') });
  const turn = change({ home: place.home, id: 'p1', comment: 'Smaller', spawn: () => child });
  return { ...place, child, pet, turn, chat: async () => pet.view({ role, since: -1 }) };
}

test('a long turn of the planner shows its steps in the chat while it runs, and leaves the session of the chat', async () => {
  const { child, pet, turn, chat } = chatting();
  await tick();
  child.say({ type: 'system', subtype: 'init', session_id: 'planner-session' });
  child.say(block({ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: 'src/a.mjs' } }));
  await tick();
  const during = await chat();
  assert.equal(during.meta.busy, true);
  assert.deepEqual(
    during.changed.map(([, item]) => item.kind),
    ['note', 'work'],
  );
  child.say({ type: 'result', result: 'Done', total_cost_usd: 0.1 });
  child.stdout.end();
  child.emit('close');
  await turn;
  const { meta } = await chat();
  assert.deepEqual([meta.busy, meta.outside, meta.session, meta.context.used], [false, 0, null, 0]);
  pet.close();
});

test('Stop in the chat ends the turn of the planner, and the plan keeps what it had', async () => {
  const { child, pet, turn, chat, now } = chatting();
  await tick();
  assert.equal((await chat()).meta.busy, true);
  pet.stop({ id: 'p1-plan' });
  await turn;
  assert.equal(child.killed, true);
  assert.equal((await chat()).meta.busy, false);
  assert.match(now().error, /You stopped the planner/u);
  assert.equal(now().draft.tickets.length, 2);
  pet.close();
});
