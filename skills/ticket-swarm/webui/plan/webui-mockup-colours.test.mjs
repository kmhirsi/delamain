// Unit tests of the colours the approved mockups of a plan add (SPEC 5.12), read on the server for the map ticket
// "Update the UI view".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { allTokens } from '../v2/views/ui/ui-tokens.mjs';
import { APP_CSS, mockupColours, tokensOf } from './webui-mockup-colours.mjs';

const CSS = `:root {
  color-scheme: light dark;
  --canvas: light-dark(#f6f8fa, #0d1117);
  --blue: light-dark(#0969da, #4493f8);
  --ui: 'Segoe UI', sans-serif;
}
.card { --c: #123456; }`;

const SCREENS = JSON.stringify([
  { id: 'map', title: 'Map', view: 'map', width: 1440, exists: true },
  { id: 'board', title: 'Board', view: 'board', width: 1440, exists: true },
]);

/** A session `s1` in a new home, with a version 1 mockup of each screen in `html`, and `approved`. */
function sessionWith(html, approved) {
  const home = mkdtempSync(path.join(tmpdir(), 'mockup-colours-'));
  for (const [screen, text] of Object.entries(html)) {
    const dir = path.join(home, '.claude', 'swarm-plan', 's1', 'mockups', screen);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'v1.html'), text);
  }
  const decisions = [{ id: 'screens', question: 'Screens', status: 'settled', answer: SCREENS }];
  return { home, session: { id: 's1', decisions, approved } };
}

const page = (style) => `<!doctype html><html><head><style>${style}</style></head><body></body></html>`;

void test('tokensOf reads each token of the first :root block in each scheme, and no other custom property', () => {
  const tokens = tokensOf(CSS);
  assert.deepEqual(tokens.light, { canvas: '#f6f8fa', blue: '#0969da', ui: "'Segoe UI', sans-serif" });
  assert.deepEqual(tokens.dark, { canvas: '#0d1117', blue: '#4493f8', ui: "'Segoe UI', sans-serif" });
});

void test('tokensOf of the app stylesheet has every token the UI view reads', () => {
  const tokens = tokensOf(readFileSync(APP_CSS, 'utf8'));
  for (const name of [...allTokens(), 'canvas', 'text']) {
    assert.ok(tokens.light[name] && tokens.dark[name], `--${name} has a light and a dark value`);
  }
});

void test('mockupColours gives the new tokens, the redrawn ones and the raw colours that no token has', () => {
  const { home, session } = sessionWith(
    {
      map: page(':root{--blue:#ff0000;--glow:#ffaa00} .a{color:#4493f8;border:1px solid #abcdef} .b{color:#ABCDEF}'),
      board: page('.c{background:#abcdef}'),
    },
    { map: 1, board: 1 },
  );
  assert.deepEqual(mockupColours({ home, session, css: CSS }), [
    { kind: 'new', name: '--glow', value: '#ffaa00', screens: ['Map'] },
    { kind: 'redrawn', name: '--blue', value: '#ff0000', app: '#4493f8', screens: ['Map'] },
    { kind: 'raw', name: '#abcdef', value: '#abcdef', screens: ['Map', 'Board'] },
  ]);
});

void test('mockupColours reads only approved mockups, and gives none while none is approved', () => {
  const html = { map: page('.a{color:#abcdef}'), board: page('.b{color:#fedcba}') };
  const one = sessionWith(html, { board: 1 });
  assert.deepEqual(
    mockupColours({ ...one, css: CSS }).map((c) => c.name),
    ['#fedcba'],
  );
  const none = sessionWith(html, {});
  assert.deepEqual(mockupColours({ ...none, css: CSS }), []);
  assert.deepEqual(mockupColours({ home: none.home, session: { id: 's1' }, css: CSS }), []);
});

void test('mockupColours leaves out a colour that is a token value in either scheme, and a missing version', () => {
  const { home, session } = sessionWith({ map: page('.a{color:#0969da;background:#0d1117}') }, { map: 1, board: 3 });
  assert.deepEqual(mockupColours({ home, session, css: CSS }), []);
});
