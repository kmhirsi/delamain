import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { planSays } from '../v2/views/plan/plan-gate.mjs';
import { CUT_OFF, cutChange } from './plan-stations.mjs';
import { answer, loadSession, patchSession } from './webui-plan.mjs';
import { cascadeNow } from './webui-plan-cascade.mjs';
import { plansNow } from './webui-plan-feed.mjs';

const DEAD = 2 ** 30;

const settled = { id: 'a', question: 'Which?', answer: 'This', status: 'settled', after: [], options: [] };
const open = { ...settled, id: 'b', answer: null, status: 'asking' };
const ticket = { id: 't', title: 'T', body: '', model: '', why: '', blockedBy: [], from: {} };

function homeWith(t, more) {
  const home = mkdtempSync(path.join(tmpdir(), 'plan-cut-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, '.claude', 'swarm-plan', 's.json');
  mkdirSync(path.dirname(file), { recursive: true });
  const session = {
    id: 's',
    root: home,
    idea: 'A thing',
    provider: 'claude',
    state: 'thinking',
    turnPid: DEAD,
    claudeSession: 'c',
    costUsd: 0,
    error: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    decisions: [settled],
    outline: [],
    ...more,
  };
  writeFileSync(file, JSON.stringify(session));
  return { home, id: 's', saved: () => JSON.parse(readFileSync(file, 'utf8')) };
}

const spoken = ({ home }) => {
  const [plan] = plansNow({ root: home, home });
  const { state, word, short } = planSays(plan);
  return [state, word, short];
};

test('a turn that a restart cut off, with no question open, is stopped on every surface', (t) => {
  const plan = homeWith(t);
  assert.equal(loadSession(plan).error, CUT_OFF);
  assert.deepEqual(spoken(plan), ['fail', 'Stopped: app closed', 'Stopped']);
  const first = homeWith(t, { decisions: [], claudeSession: null });
  assert.deepEqual(spoken(first), ['fail', 'Stopped: app closed', 'Stopped']);
  const old = homeWith(t, { turnPid: undefined });
  assert.equal(loadSession(old).error, CUT_OFF);
});

test('a question that is open still asks after a restart', (t) => {
  const plan = homeWith(t, { decisions: [settled, open] });
  assert.equal(loadSession(plan).error, null);
  assert.deepEqual(spoken(plan), ['need', 'Q2 asks you', 'Q2 asks you']);
});

test('a turn that another Web UI runs is at work, and this one starts no second turn', async (t) => {
  const plan = homeWith(t, { turnPid: process.ppid });
  assert.equal(spoken(plan)[0], 'work');
  await assert.rejects(answer({ ...plan, answers: {} }), { status: 409 });
  const stale = homeWith(t, { turnPid: process.ppid, updatedAt: '2026-01-01T00:00:00.000Z' });
  assert.equal(spoken(stale)[0], 'fail', 'a process number that was used again keeps a dead turn at work');
});

test('a draft that was whole when the app closed is there to approve; a change that was cut off is not lost', (t) => {
  const draft = { title: 'T', body: 'B', tickets: [ticket] };
  const whole = homeWith(t, { draft: { ...draft, tickets: [] } });
  assert.deepEqual([loadSession(whole).state, loadSession(whole).error], ['done', null]);
  const change = { kind: 'change', comment: 'Shorter', ticket: 't', round: 2 };
  const cut = loadSession(homeWith(t, { draft, rewriting: ['t'], rounds: [change] }));
  assert.deepEqual([cut.state, cut.error, cut.rewriting], ['done', CUT_OFF, undefined]);
  assert.deepEqual(cutChange(cut), change);
  assert.equal(cutChange({ rounds: [{ ...change, costUsd: 0 }] }), null);
});

test('a saved turn names its process, and a plan at rest names none', (t) => {
  const plan = homeWith(t);
  patchSession({ ...plan, patch: () => ({ costUsd: 1 }) });
  assert.equal(plan.saved().turnPid, undefined);
  assert.equal(plan.saved().error, CUT_OFF);
});

test('an update of the whole plan that a restart cut off did not finish', () => {
  const cascade = { state: 'running', steps: { code: 'done', spec: 'running' } };
  assert.deepEqual(cascadeNow({ id: 'none', cascade }), { state: 'done', steps: { code: 'done', spec: 'stopped' } });
  assert.equal(cascadeNow({ id: 'none', cascade: null }), null);
});
