import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';

const { allState, answerHash, catchUpState, contextOf, contextsOf, countOf, hashOf, kindOf, openOf, runningOf, since } =
  await import('./facts.mjs');
const { cueOf, drawCue } = await import('./cue.mjs');

const NOW = Date.parse('2026-12-20T12:00:00Z');
const ago = (minutes) => new Date(NOW - minutes * 60e3).toISOString();

const ticket = (n, more = {}) => ({ n, title: `Ticket ${n}`, state: 'ready', planned: 'Tier 2', ...more });
const done = (n) => ticket(n, { state: 'done' });
const works = (n) => ticket(n, { state: 'running', run: 'p7' });

function feature(tickets, more = {}) {
  const closed = tickets.filter((t) => t.state === 'done').length;
  return { n: 7, title: 'Export', base: 'main', tickets, done: closed, total: tickets.length, ...more };
}

const RUN = { key: 'p7', live: true };
const landing = (more) => ({ step: 'ci', state: 'run', since: ago(6), beat: ago(0), ...more });
const of = (own, model = {}) => contextOf(own, { features: [own], ...model }, NOW);
const outline = ({ group, state, due }) => ({ group, tone: state.tone, word: state.word, due: due?.act ?? null });

test('a feature that nobody has delegated is up next, and its one action is Delegate', () => {
  const context = of(feature([ticket(1), ticket(2)], { lane: 'planned' }));

  assert.deepEqual(outline(context), { group: 'next', tone: 'grey', word: 'Not started', due: 'start' });
  assert.equal(context.due.word, 'Delegate');
  assert.equal(countOf(context), '0 of 2');
});

test('a live run is running, has nothing for the owner to do, and lists its done tickets first', () => {
  const context = of(feature([ticket(3), works(2), done(1)]), { runs: [RUN] });

  assert.deepEqual(outline(context), { group: 'run', tone: 'blue', word: 'Running', due: null });
  assert.equal(context.working, true);
  assert.deepEqual(context.order, [1, 2, 3]);
});

test('a stopped ticket and a ticket for a person ask for the owner in their own words', () => {
  const stopped = of(feature([ticket(1, { phase: 'blocked' }), works(2)]), { runs: [RUN] });
  const two = of(feature([ticket(1, { phase: 'blocked' }), ticket(2, { phase: 'exhausted' })]));
  const human = of(feature([done(1), ticket(2, { planned: 'Human', turn: true })]));

  assert.deepEqual(outline(stopped), { group: 'you', tone: 'amber', word: '1 ticket needs you', due: 'ticket' });
  assert.equal(stopped.due.word, 'See why');
  assert.equal(two.state.word, '2 tickets need you');
  assert.deepEqual([human.state.word, human.due], ['Your turn', { act: 'ticket', word: 'Look', n: 2 }]);
});

test('an open question of the orchestrator puts the feature with the owner, with a link to the answer', () => {
  const inbox = [{ kind: 'question', key: 'p7', id: 'p7:q 1' }];
  const context = of(feature([works(1)]), { runs: [RUN], inbox });

  assert.deepEqual(outline(context), { group: 'you', tone: 'amber', word: 'Asks you', due: 'answer' });
  assert.deepEqual(context.due, { act: 'answer', word: 'Answer', id: 'p7:q 1' });
  assert.equal(answerHash(context.due.id), '#inbox?item=p7%3Aq%201');
});

test('a question about one ticket does not count as a question of the orchestrator', () => {
  const inbox = [{ kind: 'question', key: 'p7', ticket: 1, id: 'q' }];

  assert.equal(of(feature([works(1)]), { runs: [RUN], inbox }).asks, null);
});

test('a runner that died comes before everything else', () => {
  const context = of(feature([ticket(1, { phase: 'blocked' })]), { runs: [{ key: 'p7', died: true }] });

  assert.deepEqual(outline(context), { group: 'you', tone: 'red', word: 'The runner stopped', due: 'restart' });
});

test('a paused run says so and why', () => {
  const pause = { by: 'auto', reason: 'waits for a slot' };
  const { state } = of(feature([works(1)]), { runs: [{ ...RUN, pause }] });

  assert.deepEqual([state.word, state.title], ['Paused', 'paused: waits for a slot']);
});

const stateIn = (mode, stopping) => {
  const pause = { by: 'user', mode, reason: 'paused by the owner', stopping };
  return of(feature([works(1)]), { runs: [{ ...RUN, pause }] }).state;
};

test('a run says Paused only when nothing works any more, and until then names what still stops', () => {
  const all = { agents: [{ role: 'coder', ticket: 1 }], tests: [2, null], orchestrator: true };
  const none = { agents: [], tests: [], orchestrator: false };

  const pausing = stateIn('hard', all);
  assert.equal(pausing.word, 'Pausing…');
  assert.equal(pausing.title, 'Still stopping: the coder of #1, the tests of #2, a test run, the orchestrator');
  assert.match(stateIn('soft', { ...none, tests: [2] }).title, /^Still finishing: the tests of #2$/u);
  assert.deepEqual([stateIn('hard', none).word, stateIn('hard', none).title], ['Paused', 'paused by the owner']);
});

const landingAt = (own) => outline(of(feature([done(1)], { landing: landing(own) })));

test('the landing is running until the review is complete, and only then asks for the owner', () => {
  assert.deepEqual(landingAt({}), { group: 'run', tone: 'blue', word: 'Landing', due: null });
  assert.deepEqual(landingAt({ state: 'fixing', fixes: [2] }), {
    group: 'run',
    tone: 'blue',
    word: 'Landing',
    due: null,
  });
  assert.deepEqual(landingAt({ step: 'ready', state: 'done' }), {
    group: 'you',
    tone: 'purple',
    word: 'Ready for you',
    due: 'review',
  });
  assert.deepEqual(landingAt({ state: 'held' }), {
    group: 'you',
    tone: 'red',
    word: 'The landing stopped',
    due: 'landing',
  });
  assert.equal(landingAt({ beat: ago(30) }).word, 'The landing stopped');
});

test('a feature with an open ticket shows no landing phase', () => {
  const context = of(feature([done(1), ticket(2)], { landing: landing({ step: 'ready', state: 'done' }) }));

  assert.equal(context.phase, null);
});

test('done tickets that nothing lands ask the owner to land them', () => {
  const inbox = [{ kind: 'land', key: 'p7', id: 'land' }];
  const context = of(feature([done(1)]), { inbox });

  assert.deepEqual(outline(context), { group: 'you', tone: 'amber', word: 'Not landing', due: 'land' });
});

const catchUpAt = (catchUp) => of(feature([ticket(1)]), { parents: { 7: { catchUp } } });

test('a catch-up shows its step while it runs and asks for the owner once it failed', () => {
  const running = catchUpAt({ phase: 'gates', steps: [{ step: 'merging', ms: 10 }] });
  const failed = catchUpAt({ phase: 'failed', steps: [{ step: 'gates', ms: 10 }] });

  assert.deepEqual([running.state.word, running.state.time, running.group], ['Catching up', 'Gates', 'run']);
  assert.deepEqual([failed.state.word, failed.due.act, failed.working], ['The catch-up failed', 'catchup', false]);
  assert.deepEqual(catchUpState({ phase: 'waiting' }), { failed: false, step: 'Queue' });
});

const humanKind = (more) => kindOf(ticket(1, { planned: 'Human', ...more }), 'held');

test('a ticket for a person needs them only on their turn, or when its demo found gaps nobody fixes', () => {
  assert.equal(humanKind({}), 'wait');
  assert.equal(humanKind({ turn: true }), 'need');
  assert.equal(humanKind({ demo: { state: 'run' }, turn: true }), 'run');
  assert.equal(humanKind({ demo: { state: 'gaps' } }), 'need');
  assert.equal(humanKind({ demo: { state: 'gaps', fixes: [4] } }), 'wait');
  assert.equal(humanKind({ demo: { state: 'blocked' } }), 'need');
});

test('features stand by group, and tickets on their own come as one more line', () => {
  const next = feature([ticket(1)], { n: 1, lane: 'planned' });
  const running = feature([works(2)]);
  const mine = feature([ticket(3, { phase: 'blocked' })], { n: 3 });
  const model = { features: [next, running, mine], loose: [ticket(9)], runs: [RUN] };
  const contexts = contextsOf(model, NOW);

  assert.deepEqual(
    contexts.map(({ feature: { n }, group }) => [n, group]),
    [
      [3, 'you'],
      [7, 'run'],
      [1, 'next'],
      [0, 'next'],
    ],
  );
  assert.equal(contexts.at(-1).lands, false);
  assert.equal(runningOf(contexts), 1);
});

test('the address of a feature keeps what is open and drops what is not', () => {
  assert.equal(hashOf(null), '#map');
  assert.equal(hashOf({ n: 7 }, { sel: 2, lens: null }), '#feature/7?sel=2');
  assert.equal(hashOf({ n: 0 }), '#feature/loose');
  assert.equal(openOf({ view: 'feature', arg: 'loose' }), 0);
  assert.equal(openOf({ view: 'feature', arg: '7' }), 7);
  assert.equal(openOf({ view: 'map' }), null);
  assert.equal(openOf({ view: 'inbox', arg: '7' }), null);
});

test('a time under a minute or without a start says nothing', () => {
  assert.equal(since(ago(0), NOW), '');
  assert.equal(since(undefined, NOW), '');
  assert.equal(since(ago(5), NOW), '5m');
  assert.equal(since(ago(125), NOW), '2h 5m');
});

test('all features together are paused only when each run that is open is paused', () => {
  const two = [feature([works(1)]), feature([ticket(3, { state: 'running', run: 'p8' })], { n: 8 })];
  const word = (...pauses) => {
    const runs = pauses.map((pause, i) => ({ key: `p${7 + i}`, live: true, pause }));
    const { tone, word: said, live = false } = allState(contextsOf({ features: two, runs }));
    return [tone, said, live];
  };
  const still = { mode: 'hard', stopping: { agents: [], tests: [], orchestrator: false } };
  const stops = { mode: 'hard', stopping: { agents: [], tests: [3], orchestrator: false } };

  assert.deepEqual(word(null, null), ['blue', 'Running', true]);
  assert.deepEqual(word(still, null), ['blue', 'Running', true]);
  assert.deepEqual(word(still, stops), ['amber', 'Pausing…', false]);
  assert.deepEqual(word(still, still), ['amber', 'Paused', false]);
  assert.deepEqual(allState([]), { tone: 'grey', word: 'Nothing runs' });
});

test('the cue names the feature that is open among those that run', () => {
  const model = {
    features: [
      feature([works(1), done(2)]),
      feature([ticket(3, { state: 'running', run: 'p8' })], { n: 8, title: 'Import' }),
    ],
    runs: [RUN, { key: 'p8', live: true }],
  };

  assert.deepEqual(cueOf(model), { working: true, running: 2, title: '● 1/2 Export' });
  assert.equal(cueOf(model, 8).title, '● 0/1 Import');
  assert.deepEqual(cueOf(null), { working: false, running: 0, title: 'Delamain' });
});

test('the rail says how many tickets run, and is quiet when none does', () => {
  const rail = document.createElement('a');
  drawCue({ features: [feature([works(1)])], runs: [RUN] }, null, rail);

  assert.equal(rail.getAttribute('aria-label'), 'Execution, 1 running');
  assert.equal(rail.querySelector('.ex-badge').hidden, false);
  drawCue({ features: [] }, null, rail);
  assert.equal(rail.getAttribute('aria-label'), 'Execution');
  assert.equal(rail.hasAttribute('data-running'), false);
  assert.equal(rail.querySelectorAll('.ex-badge').length, 1);
  assert.equal(rail.querySelector('.ex-badge').hidden, true);
});

test('in private mode a finished feature waits for your publish, not for a landing', () => {
  const mine = { state: null, url: null, sharedRepo: 'acme/payments' };
  const ready = of(feature([done(1)], { publish: mine }));
  const open = of(feature([done(1)], { publish: { ...mine, state: 'published', url: 'https://example/pr/7' } }));

  assert.deepEqual(outline(ready), { group: ready.group, tone: 'purple', word: 'Ready to publish', due: 'landing' });
  assert.equal(ready.due.word, 'Publish');
  assert.deepEqual([open.state.word, open.due], ['Pull request open', null]);
  assert.equal(of(feature([ticket(1)], { lane: 'planned', publish: mine })).due.act, 'start');
});
