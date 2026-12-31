import '../views/agents/agent-test-dom.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCommands } from './commands.mjs';
import { faceOf, whyPrompt } from './run-app-model.mjs';
import { offerCard } from './talk.mjs';

const PICK = { app: 'a', tree: 'main', name: 'Web app' };
const face = (state, more) =>
  faceOf({ open: true, pick: PICK, runs: [{ key: 'a@main', name: 'Web app', state, ...more }] });
const press = (el) => el.listeners.get('click')?.forEach((act) => act({ preventDefault() {} }));

void test('the button starts what is picked, stops it while it runs, and says that it stopped by itself', () => {
  assert.equal(faceOf({ open: true, pick: PICK, runs: [] }).title, 'Start Web app');
  assert.deepEqual([face('on').icon, face('on').title], ['stop', 'Stop Web app']);
  assert.equal(face('start').icon, 'stop');
  assert.deepEqual([face('bad').icon, face('bad').tone], ['died', 'red']);
  assert.match(face('bad').title, /stopped by itself/u);
  assert.equal(face('off').icon, 'play');
});

void test('a browser that is not allowed, or a repo with nothing picked, offers the choice', () => {
  for (const given of [
    { open: false, pick: PICK, runs: [] },
    { open: true, pick: null, runs: [] },
  ]) {
    assert.deepEqual([faceOf(given).name, faceOf(given).title], ['Run app', 'Choose what to run']);
  }
});

void test('the question to Delamain has the command, the exit code, the branch and the end of the output', () => {
  const run = { name: 'API', code: 1, branch: 'trunk' };
  const text = whyPrompt({ run, command: 'npm run dev', output: `${'x'.repeat(9000)}\nEADDRINUSE` });
  assert.match(text, /^"API" stopped by itself with exit code 1, on trunk\./u);
  assert.match(text, /npm run dev/u);
  assert.match(text, /EADDRINUSE$/u);
  assert.ok(text.length < 6500);
});

void test('the card of an offered command shows it whole, and only a press adds it', () => {
  const acts = [];
  const item = {
    id: 'o1',
    state: 'open',
    app: { name: 'Site', command: 'npm run dev', folder: 'web', address: 'localhost:80' },
  };
  const card = offerCard(item, (...act) => acts.push(act));
  assert.match(card.textContent, /npm run dev/u);
  assert.match(card.textContent, /In web\. Opens localhost:80\. Nothing is added until you accept/u);
  assert.deepEqual(acts, []);
  press(card.querySelector('[data-offer="added"]'));
  assert.deepEqual(acts, [['added', item]]);
  assert.match(offerCard({ ...item, state: 'added' }).textContent, /Added: Site/u);
  assert.match(offerCard({ ...item, state: 'refused' }).textContent, /Not added: Site/u);
});

void test('the command box can start or stop the app, and choose what to run', () => {
  assert.deepEqual(
    matchCommands('run app', {}).map(({ id }) => id),
    ['run-app', 'run-choose'],
  );
});
