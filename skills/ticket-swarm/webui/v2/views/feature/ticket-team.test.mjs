import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../../../../fixtures/view-dom.mjs';

const { ticketTeam } = await import('./ticket-team.mjs');
const { seatsOf } = await import('../../shell/strand-tree.mjs');

const ticket = (over = {}) => ({ n: 7, state: 'In progress', status: 'In progress', phase: 'running', ...over });
const agent = (role, tool = { name: 'Edit', target: 'a.mjs' }) => ({ ticket: 7, role, model: 'tier1', tool });
const states = (team) => Object.fromEntries(seatsOf(team.tree).map((own) => [own.id, own.state]));
const round = (over) => ({ round: 1, tier: { model: 'tier2' }, agents: [], gates: [], findings: [], ...over });

void test('the coder and the tester work side by side while the rest is to do', () => {
  const team = ticketTeam(ticket({ step: 'code+test' }), { agents: [agent('coder'), agent('tester')] });
  assert.deepEqual(states(team), {
    'build:coder': 'now',
    'build:tester': 'now',
    merge: 'todo',
    gates: 'todo',
    review: 'todo',
    land: 'todo',
  });
  assert.equal(seatsOf(team.tree)[0].act, 'writing');
});

void test('one builder that ended shows as done while the other still works', () => {
  const history = [round({ verdict: 'running', stage: 'build', agents: [{ role: 'tester', ms: 61e3 }] })];
  const team = ticketTeam(ticket({ step: 'code+test', history }), { agents: [agent('coder')] });
  assert.equal(states(team)['build:tester'], 'done');
  assert.equal(states(team)['build:coder'], 'now');
});

void test('the gates show how much of the tests is done', () => {
  const gate = { mode: 'count', pct: 62, done: 5, total: 8 };
  const gates = seatsOf(ticketTeam(ticket({ step: 'gates', gate })).tree).find((own) => own.id === 'gates');
  assert.deepEqual([gates.state, gates.progress, gates.subs], ['now', 0.62, ['62%']]);
});

void test('a ticket with no tests has no tester', () => {
  const team = ticketTeam(ticket({ step: 'code', noTests: true }), { agents: [agent('coder')] });
  assert.deepEqual(Object.keys(states(team))[0], 'build');
  assert.equal(seatsOf(team.tree).length, 5);
});

void test('a done ticket has every seat done', () => {
  const team = ticketTeam(ticket({ state: 'Done', phase: 'done' }), { done: true });
  assert.deepEqual(new Set(Object.values(states(team))), new Set(['done']));
});

void test('a round that was sent back comes home from the step that refused it', () => {
  const history = [round({ verdict: 'fail', stage: 'review' }), round({ round: 2, verdict: 'soft', stage: 'gates' })];
  const team = ticketTeam(ticket({ step: 'code+test', history }), { agents: [agent('coder')] });
  assert.deepEqual(team.backs, [
    { from: 'review', tone: 'red', live: false, text: 'Round 1' },
    { from: 'gates', tone: 'amber', live: true, text: 'Round 2' },
  ]);
});

void test('a stopped ticket shows the step where its last round failed', () => {
  const history = [round({ verdict: 'fail', stage: 'gates' })];
  const seats = seatsOf(ticketTeam(ticket({ phase: 'exhausted', step: null, history })).tree);
  assert.deepEqual(
    seats.filter((own) => own.failed).map((own) => own.id),
    ['gates'],
  );
  assert.equal(seats.at(-1).state, 'todo');
});

void test('the team follows the pipeline of the run, with two reviewers and a second gate', () => {
  const pipeline = {
    workers: ['coder'],
    stages: [
      { id: 'build', kind: 'work', agents: [{ role: 'coder' }] },
      { id: 'merge', kind: 'merge' },
      { id: 'gates', kind: 'gates', commands: ['npm test'] },
      { id: 'look', kind: 'review', agents: [{ role: 'reviewer' }, { role: 'ui-reviewer' }] },
      { id: 'last', kind: 'gates', commands: ['npm run e2e'] },
      { id: 'land', kind: 'land' },
    ],
  };
  const team = ticketTeam(ticket({ step: 'review' }), { pipeline, agents: [agent('ui-reviewer')] });
  assert.deepEqual(
    seatsOf(team.tree).map((own) => [own.id, own.name, own.state]),
    [
      ['build', 'Coder', 'done'],
      ['merge', 'Merge', 'done'],
      ['gates', 'Gates', 'done'],
      ['look:reviewer', 'Reviewer', 'now'],
      ['look:ui-reviewer', 'UI reviewer', 'now'],
      ['last', 'Gates', 'todo'],
      ['land', 'Land', 'todo'],
    ],
  );
});
