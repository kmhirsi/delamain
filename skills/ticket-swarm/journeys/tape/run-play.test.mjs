import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { decodeTape } from './pack.mjs';
import { openRun, stateAt } from './run-play.mjs';

const tape = decodeTape(readFileSync(path.join(import.meta.dirname, 'samples', 'remote-run.tape')));
const run = openRun(tape.run);
const momentOf = (name) => Date.parse(tape.scenes.find((scene) => scene.name === name).at);
const START = momentOf('build-001');
const LATE = momentOf('build-160');

after(() => run.close());

const at = (minute) => new Date(minute * 60_000).toISOString();

test('a run at a moment knows only the rounds that had begun by then', () => {
  const history = [
    { startedAt: at(1), endedAt: at(2) },
    { startedAt: at(3), endedAt: at(4) },
  ];
  const state = { tickets: { 7: { phase: 'done', rounds: 2, history } } };
  const seen = (minute) => {
    const { phase, rounds } = stateAt(state, minute * 60_000).tickets[7];
    return [phase, rounds];
  };
  assert.deepEqual([0, 1, 3, 4].map(seen), [
    ['new', 0],
    ['building', 1],
    ['building', 2],
    ['done', 2],
  ]);
});

const saidBy = async (now) => (await run.answer('/orch/feed?parent=482', now)).records[0].messages;

test('the orchestrator has said more at a later moment, and nothing from the future', async () => {
  const early = await saidBy(START);
  const late = await saidBy(LATE);
  assert.ok(early.length > 0);
  assert.ok(late.length > early.length);
  assert.ok(late.every(({ t }) => Date.parse(t) <= LATE));
});

test('a ticket answers with its text, its diff and its transcripts, and the server reads its steps today', async () => {
  const query = 'key=p482&n=494';
  const { brief, diff, transcripts } = await run.answer(`/ticket?${query}`, momentOf('build-100'));
  assert.match(brief.title, /Remote control view/u);
  assert.match(diff.text, /^diff --git/mu);
  assert.ok(transcripts.length >= 2);
  const { steps } = await run.answer(`/ticket/steps?${query}&role=coder`, momentOf('build-100'));
  assert.ok(steps.length > 0);
});

test('the views that read files get them from the tape: the team, the spend, the contract', async () => {
  const team = await run.answer('/pipeline', LATE);
  assert.deepEqual(team.errors, []);
  assert.ok(team.agents.includes('swarm-coder'));
  const spend = await run.answer('/insights?range=7d', LATE);
  assert.match(JSON.stringify(spend), /orchestrator/u);
  assert.ok(await run.answer('/contract?parent=482', LATE));
  assert.ok((await run.answer('/machines', LATE)).machines);
});

test('an address the run knows nothing about is left to the tape', async () => {
  assert.equal(await run.answer('/pet/thread?id=c1', LATE), null);
  assert.equal(await run.answer('/ticket?key=p482&n=1', LATE), null);
  assert.equal(await run.answer('/orch/feed?parent=1', LATE), null);
});
