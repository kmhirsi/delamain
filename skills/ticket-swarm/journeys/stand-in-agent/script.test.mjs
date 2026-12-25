import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { SCRIPT, draftFor, scripted, wordsOfTurn } from './script.mjs';

const turn = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } });

test('the stand-in reads only what the owner wrote in a turn', () => {
  const sent = turn('WHAT THE OWNER SEES: the map, Call it Workshop\n\nMESSAGE OF THE OWNER:\nMove the helpers');
  assert.equal(wordsOfTurn(sent), 'MESSAGE OF THE OWNER:\nMove the helpers');
  assert.equal(wordsOfTurn(turn('Move the helpers')), 'Move the helpers');
  assert.equal(wordsOfTurn(JSON.stringify({ message: { content: 'plain' } })), 'plain');
  assert.equal(wordsOfTurn('not json'), '');
});

test('the stand-in drafts for the first entry whose words the owner wrote', () => {
  const list = [
    { when: 'by pressing Escape', propose: { view: 'design' } },
    { when: 'clears the search', propose: { view: 'design', title: 'first' } },
    { when: 'no draft' },
  ];
  assert.equal(draftFor('clears the search by pressing Escape', list), list[0]);
  assert.equal(draftFor('a step that clears the search', list), list[1]);
  assert.equal(draftFor('no draft', list), null);
  assert.equal(draftFor('something else', list), null);
});

test('the script is a file of the folder the agent runs in, and no file is no script', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'stand-in-'));
  assert.deepEqual(scripted(folder), []);
  mkdirSync(path.dirname(path.join(folder, SCRIPT)), { recursive: true });
  writeFileSync(path.join(folder, SCRIPT), '{"not":"a list"}');
  assert.deepEqual(scripted(folder), []);
  writeFileSync(path.join(folder, SCRIPT), JSON.stringify([{ when: 'a', propose: {} }]));
  assert.equal(scripted(folder).length, 1);
});
