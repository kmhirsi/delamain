import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fakeClaude, init, result, tempDir } from '../../fixtures/plan-session.mjs';
import { mockupTurn, restoreMockup } from './webui-mockups.mjs';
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

test('a component is drawn on a tight sheet: its PNG is cropped, and its version says so, also once restored', async (t) => {
  const home = tempDir(t, 'mockup-crop-');
  seed(home);
  const { spawn, calls } = fakeClaude([drawn('pin', 0.05), drawn('board', 0.05)]);
  const crops = [];
  const cropping = async (htmlPath, pngPath, options) => {
    crops.push([path.basename(path.dirname(htmlPath)), options.crop]);
    writeFileSync(pngPath, 'PNG');
  };
  const ctx = { home, root: home, spawn, render: cropping, provider: 'claude' };
  const component = {
    id: 'component-pin-card',
    title: 'Pin card component',
    view: 'ui',
    width: 960,
    component: 'Pin card',
  };
  await mockupTurn(ctx, { id: 's1', screen: component });
  await mockupTurn(ctx, { id: 's1', screen: SCREEN });
  assert.deepEqual(crops, [
    ['component-pin-card', true],
    ['board', false],
  ]);
  assert.match(calls[0].stdin, /tight sheet: one element marked `data-sheet`/u, 'the designer is told of the sheet');
  assert.doesNotMatch(calls[1].stdin, /data-sheet/u, 'a screen is drawn as a page');
  const session = loadSession({ home, id: 's1' });
  assert.equal(session.mockupVersions['component-pin-card'][1].cropped, true);
  assert.equal(session.mockupVersions.board[1].cropped, undefined);
  assert.ok(
    session.mockupChat.every((e) => !('cropped' in e)),
    'the chat line keeps the words, not the picture',
  );
  restoreMockup({ home, id: 's1', screen: 'component-pin-card', v: 1 });
  assert.equal(loadSession({ home, id: 's1' }).mockupVersions['component-pin-card'][2].cropped, true);
});

test('a screen keeps the components that its drawing marks, also once restored; an unmarked one keeps none', async (t) => {
  const home = tempDir(t, 'mockup-uses-');
  seed(home);
  const marked = drawn('x', 0.05).replace(
    '<p>x</p>',
    String.raw`<p data-component=\"Switch\" data-change=\"changed\">x</p>`,
  );
  const { spawn, calls } = fakeClaude([drawn('plain', 0.05), marked]);
  const ctx = { home, root: home, spawn, render, provider: 'claude' };
  await mockupTurn(ctx, { id: 's1', screen: SCREEN });
  await mockupTurn(ctx, { id: 's1', screen: SCREEN, ask: 'Mark it' });
  assert.match(calls[0].stdin, /data-component="<its name>"/u);
  const { mockupVersions, mockupChat } = loadSession({ home, id: 's1' });
  assert.equal(mockupVersions.board[1].uses, undefined);
  assert.deepEqual(mockupVersions.board[2].uses, [{ name: 'Switch', change: 'changed' }]);
  assert.ok(mockupChat.every((one) => !('uses' in one)));
  restoreMockup({ home, id: 's1', screen: 'board', v: 2 });
  assert.deepEqual(loadSession({ home, id: 's1' }).mockupVersions.board[3].uses, mockupVersions.board[2].uses);
});
