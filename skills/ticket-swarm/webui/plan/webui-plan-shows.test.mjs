import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { contractLines, readContract } from '../../runner/demo/demo-contract.mjs';
import { nowOf, stationsOf, touchedOf, turnAfter } from './plan-stations.mjs';
import { cleanImpact, contractFile, impactText, lensesOf, partOf, signOff, unsigned } from './webui-impact.mjs';
import { approveScope, loadSession, patchSession } from './webui-plan.mjs';
import { sayShows } from './webui-plan-shows.mjs';
import { ticketsMessage } from './webui-plan-tickets.mjs';
import { merge } from './webui-plan-turn.mjs';
import { scopeState } from './webui-revisions.mjs';

const settled = (id, answer = 'yes') => ({ id, question: `${id}?`, answer, status: 'settled' });
const file = (name) => ({ path: name, change: 'edit', delta: 1, tickets: [], read: true, note: '', ok: true });
const behind = (files, more = {}) => ({ ...cleanImpact({}), files, waits: ['story', 'ui'], ...more });
const SCREENS = JSON.stringify([{ id: 'home', title: 'Home' }]);

function planned(more = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'plan-shows-'));
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const session = {
    id: 's1',
    root: home,
    state: 'done',
    decisions: [settled('a')],
    draft: { title: 'One store', body: 'The app works as today.', shows: 'same', tickets: [] },
    scope: null,
    revisions: [],
    ...more,
  };
  writeFileSync(path.join(dir, 's1.json'), JSON.stringify(session));
  const now = () => {
    const found = loadSession({ home, id: 's1' });
    return { ...found, scopeState: scopeState(found) };
  };
  return { home, now, write: (patch) => patchSession({ home, id: 's1', patch: () => patch }) };
}

const states = (session) => Object.fromEntries(stationsOf(session).map(({ id, state }) => [id, state]));

test('with nothing to change on screen the plan goes from the scope to the architecture', () => {
  const { home, now } = planned();
  assert.equal(states(now()).story, 'skipped');
  assert.equal(states(now()).ui, 'skipped');
  assert.match(stationsOf(now()).find(({ id }) => id === 'story').why, /^Nothing changes on screen\./u);
  approveScope({ home, id: 's1' });
  assert.equal(nowOf(now()), 'code');
  assert.equal(turnAfter(now()), 'impact');
  assert.equal(partOf(now()), 'still');
  assert.deepEqual(lensesOf(now()), ['code']);
});

test('a plan that says nothing about the screen goes through the contract, as before', () => {
  const { home, now } = planned({ draft: { title: 'One store', body: 'Text', tickets: [] } });
  approveScope({ home, id: 's1' });
  assert.equal(nowOf(now()), 'ui');
  assert.equal(partOf(now()), 'design');
  assert.deepEqual(lensesOf(now()), ['story', 'code']);
});

test('the owner overrules the planner both ways, and an approved scope stays approved', () => {
  const { home, now, write } = planned();
  approveScope({ home, id: 's1' });
  sayShows({ home, id: 's1', shows: 'changes' });
  assert.equal(now().scopeState, 'approved');
  assert.equal(nowOf(now()), 'ui');
  assert.equal(turnAfter(now()), 'impact');
  write({
    impact: { ...cleanImpact({}), places: [{ id: 'home', change: 'modify', note: '', ok: true }], waits: ['code'] },
    signoff: { story: true },
    decisions: [settled('a'), settled('screens', SCREENS)],
  });
  sayShows({ home, id: 's1', shows: 'same' });
  assert.equal(now().scopeState, 'approved');
  assert.equal(now().impact, null, 'what was designed is not part of this plan any more');
  assert.equal(nowOf(now()), 'code');
  assert.deepEqual(lensesOf(now()), ['code'], 'a listed screen is not drawn');
});

test('the planner cannot change its word after the approval in silence', () => {
  const { home, now, write } = planned();
  approveScope({ home, id: 's1' });
  write({ draft: { ...now().draft, shows: 'changes' } });
  assert.equal(now().scopeState, 'changed');
  assert.equal(nowOf(now()), 'spec');
});

test('UX opens again when the architecture touches a screen, until the owner decides', () => {
  const { home, now, write } = planned();
  approveScope({ home, id: 's1' });
  const quiet = [file('src/store.js'), file('src/views/list.test.mjs'), file('docs/views/list.md')];
  write({ impact: behind(quiet) });
  assert.deepEqual(touchedOf(now()), []);
  assert.equal(nowOf(now()), 'code');

  write({ impact: behind([...quiet, file('src/site.css')], { seen: [{ what: 'A new spinner', why: 'src/a.js' }] }) });
  assert.deepEqual(
    touchedOf(now()).map(({ name }) => name),
    ['A new spinner', 'src/site.css'],
  );
  assert.equal(nowOf(now()), 'story');
  assert.equal(turnAfter(now()), null, 'no turn is paid before the owner decides');
  assert.deepEqual(unsigned(now()), ['story', 'code']);
  assert.throws(() => signOff({ home, id: 's1', lens: 'story' }), /UX is not written yet/u);

  sayShows({ home, id: 's1', shows: 'same' });
  assert.equal(nowOf(now()), 'code');
  signOff({ home, id: 's1', lens: 'code' });
  assert.deepEqual(unsigned(now()), []);

  write({ draft: { ...now().draft, tickets: [{ id: 't', title: 'T', files: ['src/views/list.mjs'] }] } });
  assert.deepEqual(unsigned(now()), ['story'], 'a later change that touches another screen asks again');
});

test('a word about the screen is refused while the planner writes and after Create', () => {
  const thinking = planned({ published: { parent: 9, created: [] } });
  assert.throws(() => sayShows({ home: thinking.home, id: 's1', shows: 'same' }), /on the board/u);
  const { home } = planned();
  assert.throws(() => sayShows({ home, id: 's1', shows: 'maybe' }), /same or changes/u);
});

test('a later draft that leaves the word out keeps it', () => {
  const { now } = planned();
  const next = merge(now(), [{ questions: [], draft: { title: 'One store', body: 'Text', tickets: [] } }]);
  assert.equal(next.draft.shows, 'same');
  const other = merge(now(), [{ questions: [], draft: { title: 'One store', body: 'Text', shows: 'changes' } }]);
  assert.equal(other.draft.shows, 'changes');
});

test('the contract, the tickets and the demo all say that every screen stays', () => {
  const { now } = planned({ impact: behind([file('src/store.js')]) });
  assert.match(ticketsMessage(now()), /no ticket changes what a person sees/u);
  const impact = { ...now().impact, shows: 'same' };
  const said = contractFile({ parent: 7, draft: now().draft, impact, signoff: { code: true }, lenses: ['code'] });
  assert.match(said, /Weight: lean, nothing changes on screen\./u);
  assert.match(said, /## What stays\n\nEvery screen stays as it is/u);
  assert.match(impactText({ id: 't', body: 'Do it.' }, impact), /- \[ \] Every screen stays as it is/u);

  const clone = mkdtempSync(path.join(tmpdir(), 'plan-shows-demo-'));
  const folder = path.join(clone, 'docs', 'mockups', 'p7');
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, 'impact.json'), JSON.stringify(impact));
  assert.match(contractLines(readContract(clone, 7)).join('\n'), /every screen stays as it is/u);
});

test('a plan takes the short name of the first answer that has one, and keeps it', () => {
  const { now } = planned();
  const named = merge(now(), [{ questions: [], name: 'Chat parity' }]);
  assert.equal(named.name, 'Chat parity');
  assert.equal(merge(named, [{ questions: [], name: 'Other name' }]).name, 'Chat parity');
  assert.equal(merge(now(), [{ questions: [] }]).name, undefined);
});
