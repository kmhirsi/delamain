import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { doingOf, drawCard, drawLand, reasonOf, toolText, turnOf } = await import('./card.mjs');
const { contextOf } = await import('./facts.mjs');

const NOW = new Date().toISOString();
const ticket = (n, more = {}) => ({ n, title: `Ticket ${n}`, state: 'ready', planned: 'Tier 2', ...more });
const works = (more = {}) => ticket(1, { state: 'running', run: 'p7', ...more });
const contextFor = (tickets, { model = {}, ...more } = {}) =>
  contextOf(
    { n: 7, title: 'Export', tickets, done: 0, total: tickets.length, ...more },
    { runs: [{ key: 'p7', live: true }], ...model },
  );

function drawn(own, { mode = 'in', selected = null, card = document.createElement('a'), ...more } = {}) {
  drawCard(card, own, contextFor([own], more), { mode, selected });
  return card;
}

test('the call of a tool reads as what the agent does', () => {
  const said = (name, target) => toolText({ name, target });

  assert.equal(toolText(), 'Starting');
  assert.equal(toolText(null), 'Starting');
  assert.equal(said('Edit', 'src/deep/list.mjs'), 'Editing list.mjs');
  assert.equal(said('Read', String.raw`C:\repo\list.mjs`), 'Reading list.mjs');
  assert.equal(said('Grep', 'export function'), 'Searching');
  assert.equal(said('Bash', 'cd "C:/my repo" && npm test'), 'Running npm test');
  assert.equal(said('Bash', 'cd src'), 'Running a command');
  assert.equal(said('PowerShell'), 'Running a command');
  assert.equal(said('WebSearch', 'node test'), 'WebSearch node test');
});

const doingAt = (step) => doingOf(works({ step }), {});

test('the words of a step are the ones of the stage the ticket is in', () => {
  assert.equal(doingAt('coder'), 'Building');
  assert.equal(doingAt('gates'), 'Testing');
  assert.equal(doingAt('review'), 'In review');
  assert.equal(doingAt('squash'), 'Landing');
});

test('the reason of a stop is said without the words of the runner', () => {
  const history = [{ findings: [{ text: 'the list is empty' }] }, { findings: [] }];

  assert.equal(reasonOf({ reason: 'NEED permission: npm install' }), 'Npm install');
  assert.equal(reasonOf({ reason: 'STOP blocked #4: no disk left' }), 'No disk left');
  assert.equal(reasonOf({ reason: 'STOP exhausted', history }), 'The list is empty');
  assert.equal(reasonOf({ phase: 'exhausted', reason: 'five rounds', history }), 'The list is empty');
  assert.equal(reasonOf({ reason: null }), 'It waits for you');
});

test('the turn of a person says how its demo ended', () => {
  assert.equal(turnOf({ demo: { state: 'pass' } }), 'The demo is ready to look at');
  assert.equal(turnOf({ demo: { state: 'gaps' } }), 'The demo found gaps');
  assert.equal(turnOf({ demo: { state: 'blocked' } }), 'The demo could not run');
  assert.equal(turnOf({}), 'It waits for you');
});

test('a card that runs says what its agent does and in which round', () => {
  const agents = [{ role: 'coder', model: 'sonnet', tool: { name: 'Edit', target: 'src/list.mjs' } }];
  const card = drawn(works({ step: 'coder', round: 2, stepAt: NOW, agents }));

  assert.deepEqual([card.dataset.kind, card.dataset.look], ['run', 'progress']);
  assert.equal(card.querySelector('.ex-say').textContent, 'BuildingEditing list.mjsRound 2');
  assert.equal(card.getAttribute('aria-label'), '#1, Ticket 1, running');
});

const actIn = (more) => drawn(works({ step: 'gates', ...more })).querySelector('.ex-act').textContent;

test('a card in the queue of the tests says its place, and one at the gates the share that ran', () => {
  assert.equal(actIn({ lockWait: { ahead: 1 } }), 'Waits, 2nd in line');
  assert.equal(actIn({ lockWait: {} }), 'Waits in line');
  assert.equal(actIn({ gate: { pct: 41.6 } }), '42% of the tests');
});

test('a card of a paused run says so in place of the step', () => {
  const pause = { by: 'you' };
  const card = drawn(works({ step: 'coder' }), { model: { runs: [{ key: 'p7', live: true, pause }] } });

  assert.equal(card.querySelector('.ex-say').textContent, 'Pausedwaits for you');
});

test('a card says that its agent stops, then that it is paused, even with a stale agent in the list', () => {
  const agents = [{ role: 'coder', model: 'sonnet', tool: null }];
  const saysIn = (pause) => {
    const runs = [{ key: 'p7', live: true, pause }];
    return drawn(works({ step: 'coder', agents, stepAt: NOW }), { model: { runs } }).querySelector('.ex-say')
      .textContent;
  };
  const stopping = { agents: [{ ticket: 1, role: 'coder' }], tests: [], orchestrator: false };
  const none = { agents: [], tests: [], orchestrator: true };

  assert.equal(saysIn({ by: 'user', mode: 'hard', stopping }), 'Stoppingits work is kept');
  assert.equal(saysIn({ by: 'user', mode: 'hard', stopping: none }), 'Pausedwaits for you');
  assert.equal(saysIn({ by: 'orchestrator', mode: 'hard', stopping: none }), 'Pausedby the orchestrator');
  assert.match(saysIn({ by: 'user', mode: 'soft', stopping }), /^Building/u);
  assert.equal(saysIn({ by: 'user', mode: 'hard', stopping: { ...none, tests: [1] } }), 'Stoppingits work is kept');
});

const human = (more) => ticket(1, { planned: 'Human', ...more });

test('a ticket for a person carries the eye, and its turn says so', () => {
  assert.equal(drawn(human()).querySelector('.ex-you').textContent, 'You');
  assert.equal(drawn(human({ demo: { state: 'soon' } })).querySelector('.ex-you').textContent, 'After the demo');
  const mine = drawn(human({ turn: true, demo: { state: 'pass' } }));
  assert.equal(mine.querySelector('.ex-say').textContent, 'Your turnThe demo is ready to look at');
});

test('the link of a card opens its box, and of the one that is open closes it', () => {
  assert.equal(drawn(ticket(1)).getAttribute('href'), '#feature/7?sel=1');
  const open = drawn(ticket(1), { selected: 1 });
  assert.equal(open.getAttribute('href'), '#feature/7');
  assert.equal(open.getAttribute('aria-current'), 'true');
});

test('a card is empty as a part of the bar, and no link', () => {
  const card = drawn(ticket(1));
  drawn(ticket(1), { card, mode: 'bar' });

  assert.equal(card.children.length, 0);
  assert.equal(card.hasAttribute('href'), false);
  drawn(ticket(1), { card });
  assert.equal(card.querySelector('.ex-name').textContent, 'Ticket 1');
});

test('a card that did not change keeps its elements', () => {
  const card = drawn(ticket(1));
  const [first] = card.children;
  drawn(ticket(1), { card });

  assert.equal(card.children[0], first);
  drawn(ticket(1, { title: 'Other' }), { card });
  assert.notEqual(card.children[0], first);
});

test('a ticket that lands before your eyes rings once', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const card = drawn(works());
  drawn(ticket(1, { state: 'done' }), { card });

  assert.equal(card.classList.contains('ex-landed'), true);
  t.mock.timers.tick(2000);
  assert.equal(card.classList.contains('ex-landed'), false);
});

function land(landing) {
  const el = document.createElement('a');
  drawLand(el, contextFor([ticket(1, { state: 'done' })], { landing }), { mode: 'in', selected: null });
  return el;
}

test('the landing is a quiet word until the tickets are done, and then a card of its own', () => {
  const quiet = land(null);
  const checks = [{ bucket: 'pass' }, { bucket: 'pending' }];
  const proves = land({ step: 'ci', state: 'run', beat: NOW, since: NOW, checks, demo: { state: 'run' } });

  assert.deepEqual([quiet.dataset.kind, quiet.dataset.big, quiet.textContent], ['wait', 'false', 'Landing']);
  assert.deepEqual([proves.dataset.kind, proves.dataset.big], ['run', 'true']);
  assert.equal(proves.querySelector('.ex-say').textContent, 'ProvingCI 1 of 2, the demo records');
});

const landSays = (own) => land({ step: 'ci', beat: NOW, ...own }).querySelector('.ex-say').textContent;

test('the card of the landing says what it fixes, why it stopped and when it is ready', () => {
  assert.equal(landSays({ state: 'fixing', fixes: [4, 5] }), 'Fixing#4 #5');
  assert.equal(landSays({ state: 'held', reason: 'CI failed: lint' }), 'StoppedCI failed: lint');
  assert.equal(landSays({ step: 'ready', state: 'done' }), 'ReadyLook at the review and merge');
  assert.equal(landSays({ step: 'tests', state: 'run' }), 'Testing');
});
