// A designer turn of the plan session (SPEC 5.12): the version it saves, its line in the mockup chat with its cost,
// and its revision of the UI part.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fakeClaude, init, result, tempDir } from '../../fixtures/plan-session.mjs';
import { mockupTurn } from './webui-mockups.mjs';
import { loadSession } from './webui-plan.mjs';

const SCREEN = { id: 'board', title: 'Board', view: 'board', width: 1440, fixture: 'f', exists: true };
const doc = (marker) => `<!doctype html><html><body><p>${marker}</p></body></html>`;
const drawn = (marker, cost) =>
  [init, result({ result: `Here it is.\n\`\`\`html\n${doc(marker)}\n\`\`\``, total_cost_usd: cost })].join('');
const render = async (htmlPath, pngPath) => writeFileSync(pngPath, 'PNG');

function seed(home) {
  const dir = path.join(home, '.claude', 'swarm-plan');
  mkdirSync(dir, { recursive: true });
  const decisions = [{ id: 'screens', question: 'Screens', status: 'settled', answer: JSON.stringify([SCREEN]) }];
  writeFileSync(
    path.join(dir, 's1.json'),
    JSON.stringify({ id: 's1', root: home, state: 'done', idea: 'x', decisions, outline: [], costUsd: 0 }),
  );
}

test('each designer turn is a revision of the UI part, and its chat line names its cost and its revision', async (t) => {
  const home = tempDir(t, 'mockup-turn-');
  seed(home);
  const { spawn } = fakeClaude([drawn('first', 0.12), drawn('second', 0.2)]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  await mockupTurn(ctx, { id: 's1', screen: SCREEN });
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'Bigger bell' });
  const session = loadSession({ home, id: 's1' });
  assert.deepEqual(
    session.mockupChat.map((e) => [e.screen, e.version, e.ask, e.costUsd, e.rev]),
    [
      ['board', 1, null, 0.12, 1],
      ['board', 2, 'Bigger bell', 0.2, 2],
    ],
  );
  assert.deepEqual(
    session.revisions.map((r) => [r.n, r.by, r.what, r.parts, r.costUsd, r.snap.versions]),
    [
      [1, 'designer', 'board v1', ['ui'], 0.12, { board: 1 }],
      [2, 'designer', 'board v2: Bigger bell', ['ui'], 0.2, { board: 2 }],
    ],
  );
  assert.ok(Math.abs(session.costUsd - 0.32) < 1e-9, 'the session keeps its total');
});
