import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { contractLines, readContract } from './demo-contract.mjs';

function clone(t, files) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'demo-contract-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = path.join(root, 'docs', 'mockups', 'p9');
  mkdirSync(folder, { recursive: true });
  for (const [name, body] of Object.entries(files)) {
    writeFileSync(path.join(folder, name), JSON.stringify(body));
  }
  return root;
}

const IMPACT = {
  story: { text: 'As an owner I want a board', stories: [{ name: 'Open the board', note: 'It opens.\nFast.' }] },
  places: [{ id: 'board', note: 'The board page' }],
  ways: [{ from: 'board', to: 'card', note: 'Click a card' }],
};
const CHECKS = { screens: [{ id: 'board-main', title: 'Board', png: 'board-main.png' }] };

void test('readContract keys the places, ways, stories and screens like the contract view', (t) => {
  const contract = readContract(clone(t, { 'impact.json': IMPACT, 'checks.json': CHECKS }), 9);
  assert.deepEqual(
    contract.items.map((i) => i.key),
    ['place:board', 'way:board>card', 'story:Open the board', 'screen:board-main'],
  );
  assert.equal(contract.items[2].note, 'It opens. Fast.');
  assert.equal(contract.story, 'As an owner I want a board');
});

void test('readContract gives null when the branch has no contract', (t) => {
  assert.equal(readContract(clone(t, {}), 9), null);
});

void test('contractLines name each key, its note and the mockup of a screen', (t) => {
  const text = contractLines(readContract(clone(t, { 'impact.json': IMPACT, 'checks.json': CHECKS }), 9)).join('\n');
  for (const part of [
    'As an owner I want a board',
    '`place:board`: The board page',
    '`way:board>card`',
    'board-main.png',
  ]) {
    assert.ok(text.includes(part), `lines hold ${part}`);
  }
  assert.deepEqual(contractLines(null), []);
});
