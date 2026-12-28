import { test } from 'node:test';
import assert from 'node:assert/strict';
import { find } from '../agents/agent-test-dom.mjs';

const { answersFold, askCard, askStrip, askThread, cardOf, choicesOf, followsOf, freshDeck, keyCard, movesOf } =
  await import('./plan-ask.mjs');
const { scopeSoFar, sectionsOf } = await import('./plan-stages.mjs');

const nothing = () => {};
const said = (id, answer, more) => ({ id, question: `${id}?`, status: 'settled', answer, ...more });
const open = (id, more) => ({
  id,
  question: `${id}?`,
  status: 'asking',
  answer: null,
  recommended: 'Yes',
  options: ['No'],
  ...more,
});
const plan = (decisions, more) => ({ id: 's', state: 'idle', decisions, outline: [], ...more });

function desk(session, more = {}) {
  const sent = [];
  const boxes = new Map();
  const box = (id) => {
    const input = { value: '' };
    return { el: `[${id}]`, input, blank: () => input.value === '', send: () => sent.push(['box', input.value]) };
  };
  const ui = {
    state: { deck: freshDeck(), asks: [], ...more },
    redraw: nothing,
    now: () => session,
    send: (answers, how) => sent.push([answers, how?.next ?? null, how?.attached ?? null]),
    draft: () => '',
    askPlanner: () => sent.push('planner'),
    field: (d, kind, at) => {
      const id = kind === 'own' ? `${d.id}:own` : `${d.id}:remark:${at}`;
      boxes.set(id, boxes.get(id) ?? box(id));
      return boxes.get(id);
    },
  };
  return { ui, sent };
}

const byItem = (el, name) => find(el, (one) => one.dataset.item === name);
const text = (kids) => kids.map((one) => one.textContent);

test('the choices are the recommended one first, each once', () => {
  assert.deepEqual(choicesOf(open('a', { options: ['No', 'Yes', 'Later'] })), ['Yes', 'No', 'Later']);
  assert.deepEqual(choicesOf({ options: null }), []);
});

test('a press on a choice answers its question and leads to the next open one', () => {
  const session = plan([open('a'), open('b'), open('c')]);
  const { ui, sent } = desk(session, { target: 'b' });
  const card = askCard(ui, session, cardOf(ui, session));
  assert.match(card.textContent, /^Q2b\?1RecommendedYesBut…2NoBut…Something else: just typeAccept/u);
  byItem(card, 'pick:b:1').fire('click');
  assert.deepEqual(sent, [[{ b: 'No' }, 'c', null]]);
  byItem(card, 'accept-all').fire('click');
  assert.deepEqual(sent[1][0], { a: 'Yes', b: 'Yes', c: 'Yes' });
});

test('own words answer the question, and But keeps the choice with a remark', () => {
  const session = plan([open('a')]);
  const { ui, sent } = desk(session);
  const moves = movesOf(ui, session);
  const [d] = session.decisions;
  moves.written(d, 'own', 2, { text: 'Only on Mondays' }, null);
  moves.written(d, 'remark', 0, { text: 'only on demand' }, null);
  moves.written(d, 'own', 2, { text: '' }, { uploads: [{ id: 'u' }] });
  assert.equal(moves.written(d, 'own', 2, { text: '' }, null), false, 'an empty box answers nothing');
  assert.deepEqual(sent, [
    [{ a: 'Only on Mondays' }, null, null],
    [{ a: 'Yes\nBut: only on demand' }, null, null],
    [{ a: 'See the attached files.' }, null, { a: { uploads: [{ id: 'u' }] } }],
  ]);
});

test('a changed answer has its tag, and a question asked again has its pill until it is answered', () => {
  const session = plan([
    said('a', 'Yes', { changed: true }),
    open('b', { again: true }),
    open('c', { status: 'locked', again: true, after: ['b'] }),
    open('d', { round: 2 }),
  ]);
  const { ui } = desk(session);
  assert.match(text(askThread(ui, session)).join(' '), /Q1 · changed/u);
  const strip = askStrip(ui, session);
  const pill = (id) => byItem(strip, `focus:${id}`);
  assert.deepEqual(
    ['b', 'c', 'd'].map((id) => pill(id).hasAttribute('data-again')),
    [true, true, false],
  );
  assert.match(pill('b').title, /asked again, because an answer before it changed/u);
});

test('a key that types opens the own answer with that letter; ? goes to the planner', () => {
  const session = plan([open('a')]);
  const { ui, sent } = desk(session);
  keyCard(ui, session).write('m');
  keyCard(ui, session).write('y');
  assert.equal(ui.field(session.decisions[0], 'own', 2).input.value, 'my');
  assert.equal(ui.state.deck.field, 'own');
  assert.equal(keyCard(ui, session).opening, true, 'the field is on its way');
  keyCard(ui, session).enter();
  keyCard(ui, session).ask();
  assert.deepEqual(sent, [['box', 'my'], 'planner']);
  ui.state.sending = true;
  assert.equal(keyCard(ui, session), null, 'no key answers while an answer is on its way');
});

test('a held choice is not taken when the card has moved to another question', () => {
  const session = plan([open('a'), open('b')]);
  const { ui, sent } = desk(session);
  const { take } = keyCard(ui, session);
  ui.state.target = 'b';
  take(0);
  assert.deepEqual(sent, []);
});

test('an earlier answer is changed in place, and the card names the answers that follow from it', () => {
  const session = plan([
    said('a', 'No'),
    said('b', 'x', { after: ['a'] }),
    said('c', 'y', { after: ['b'] }),
    open('d'),
  ]);
  const { ui, sent } = desk(session);
  assert.deepEqual(
    followsOf(session, 'a').map(({ id }) => id),
    ['b', 'c'],
  );
  session.decisions[0].options = ['Yes', 'No'];
  movesOf(ui, session).aim('a');
  const card = askCard(ui, session, cardOf(ui, session));
  assert.equal(card.dataset.question, 'a');
  assert.match(card.textContent, /Your answer nowNo/u);
  assert.match(card.textContent, /Q2 and Q3 follow from this answer\. If you change it, the planner asks again\./u);
  assert.equal(keyCard(ui, session).at, 1, 'it opens at the answer of today');
  keyCard(ui, session).enter();
  assert.deepEqual([sent, cardOf(ui, session).id], [[], 'd'], 'the same answer changes nothing');
  movesOf(ui, session).aim('a');
  keyCard(ui, session).take(0);
  assert.deepEqual(sent, [[{ a: 'Yes' }, null, null]]);
});

test('the strip shows the questions of the newest round and marks what is answered', () => {
  const session = plan([
    said('a', 'x'),
    said('b', 'y', { round: 2 }),
    open('c', { round: 2 }),
    open('d', { round: 2, status: 'locked' }),
  ]);
  const { ui } = desk(session);
  const strip = askStrip(ui, session);
  assert.equal(strip.textContent, 'Q2Q3Round 2 · 1 more after it');
  assert.equal(byItem(strip, 'focus:b').dataset.done, '');
  assert.equal(byItem(strip, 'focus:c').getAttribute('aria-pressed'), 'true');
  assert.equal(askStrip(ui, plan([open('a')])), null);
});

test('older answers fold, and the fold opens at a press or for an answer that is changed', () => {
  const old = ['a', 'b', 'c', 'd', 'e'].map((id) => said(id, `${id}!`));
  const session = plan([...old, open('f', { round: 2 })]);
  const { ui } = desk(session);
  const fold = () => find(askThread(ui, session)[0], (one) => one.tagName === 'DETAILS');
  assert.match(fold().textContent, /^2 earlier answersQ1a\?/u);
  assert.equal(fold().hasAttribute('open'), false);
  movesOf(ui, session).aim('b');
  assert.equal(fold().hasAttribute('open'), true);
  movesOf(ui, session).leave();
  assert.equal(fold().hasAttribute('open'), false, 'it closes again after the change');
  fold().children[0].fire('click');
  assert.equal(fold().hasAttribute('open'), true);
  assert.match(answersFold(ui, session).textContent, /^Your 5 answers/u);
});

test('a question to the planner shows once while it waits, at its question, which stays open', () => {
  const session = plan([open('a'), open('b')], { asked: [{ question: 'Why?', about: 'a' }] });
  const { ui } = desk(session, { asks: [{ question: 'Why?', about: 'a' }] });
  const waits = askThread(ui, session);
  assert.equal(waits.filter((one) => one.dataset.item === 'side-question').length, 1);
  assert.match(text(waits).join(' '), /Asked at Q1Why\?.*Looking it up\. You can go on answering\./u);
  assert.equal(cardOf(ui, session).id, 'a');
  const done = plan(session.decisions, { questions: [{ question: 'Why?', about: 'a', answer: 'Because.' }] });
  ui.state.asks = [];
  assert.match(text(askThread(ui, done)).join(' '), /Why\?.*Because\..*a\?/u);
});

test('after the last answer the thread says what the planner does, then that the scope is ready', () => {
  const session = plan([said('a', 'x')], { state: 'thinking' });
  const { ui } = desk(session);
  assert.match(text(askThread(ui, session)).at(-1), /I check the code against your answers/u);
  const over = askThread(ui, { ...session, state: 'idle' }, { over: true });
  assert.match(text(over).at(-1), /That was the last question\. The scope is written from your 1 answer/u);
});

test('the scope is grouped by the section of each question, in the order of the outline', () => {
  const outline = [
    { title: 'Goal', status: 'done' },
    { title: 'Limits', status: 'open' },
    { title: 'Phone', status: 'locked' },
  ];
  const session = plan([said('a', 'x', { section: 'goal' }), open('b', { section: 'Limits' }), said('c', 'z')], {
    outline,
  });
  assert.deepEqual(
    sectionsOf(session).map(({ title, questions }) => [title, questions.map(({ id }) => id)]),
    [
      ['Goal', ['a']],
      ['Limits', ['b']],
      ['Phone', []],
      ['Other answers', ['c']],
    ],
  );
  const { ui } = desk(session);
  const sheet = scopeSoFar(session, ui);
  assert.match(sheet.textContent, /GoalxLimitsQ2b\?Other answerszStill to writePhone$/u);
  byItem(sheet, 'scope:a').fire('click');
  assert.equal(ui.state.deck.changing, 'a');
});

test('a plan from before the sections keeps one list of answers', () => {
  const session = plan([said('a', 'x\nBut: soon'), open('b')], { outline: [{ title: 'Goal', status: 'open' }] });
  assert.equal(sectionsOf(session), null);
  const sheet = scopeSoFar(session, desk(session).ui);
  assert.match(sheet.textContent, /change its answer\.x But: soonStill to writeGoal$/u);
});
