import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../agents/agent-test-dom.mjs';
import { countOf, signOf } from './contract-box.mjs';
import { contractItems, withVerdict } from './contract-items.mjs';

const of = (...states) => countOf(states.map((state) => ({ state })));

const IMPACT = {
  story: { text: 'As a reader', stories: [{ change: 'modify', name: 'Read at night' }] },
  places: [{ id: 'notes/settings', change: 'extend', note: 'A switch. It has three choices.' }],
  ways: [{ from: 'notes', to: 'notes/settings', change: 'new', label: 'opens it' }],
  files: [
    { path: 'src/theme.js', change: 'edit', area: 'Tokens', part: 'Theme' },
    { path: 'src/old.js', change: 'remove', part: 'Theme', ok: false, why: 'No such file.' },
  ],
  interfaces: [{ name: 'tokens(name) in theme.js', change: 'edit' }],
  components: [{ name: 'Switch', change: 'add' }],
};

test('each thing the contract names is one item of one view, with a key of its own', () => {
  const { code, story, ui } = contractItems(IMPACT, { screens: [{ id: 'settings', title: 'Settings page' }] });

  assert.deepEqual(
    code.map(({ key, group, change }) => [key, group, change]),
    [
      ['file:src/theme.js', 'Tokens', 'edit'],
      ['file:src/old.js', 'Theme', 'remove'],
      ['face:tokens(name) in theme.js', 'Interfaces', 'edit'],
    ],
  );
  assert.deepEqual(code[2].at, ['tokens(name) in theme.js', 'src/theme.js']);
  assert.equal(code[1].bad, 'No such file.');
  assert.deepEqual(
    story.map(({ key, name, say }) => [key, name, say]),
    [
      ['place:notes/settings', 'Settings', 'A switch'],
      ['way:notes>notes/settings', 'Notes → Settings', 'Opens it'],
      ['story:Read at night', 'Read at night', ''],
    ],
  );
  assert.deepEqual(
    ui.map(({ key }) => key),
    ['screen:settings', 'component:Switch'],
  );
});

test('a feature with no contract has no item', () => {
  assert.deepEqual(contractItems(null), { code: [], story: [], ui: [] });
  assert.equal(contractItems({ files: [null], interfaces: [{}] }).code.length, 1);
});

test('a verdict gives each item its state and adds what nobody agreed', () => {
  const verdict = {
    items: { 'file:src/theme.js': { state: 'respected', why: null } },
    extra: [{ part: 'code', key: 'file:src/x.js', name: 'x.js', state: 'extra', change: 'edit', at: ['src/x.js'] }],
  };
  const { code, ui } = withVerdict(contractItems(IMPACT), verdict);

  assert.deepEqual(
    code.map(({ state }) => state),
    ['respected', null, null, 'extra'],
  );
  assert.equal(ui.length, 1);
});

test('the count says the worst first', () => {
  assert.deepEqual(of(null, null), { tone: null, words: '2 changes' });
  assert.deepEqual(of('respected', 'waiting'), { tone: null, words: '1 of 2 built' });
  assert.deepEqual(of('respected', 'respected'), { tone: 'green', words: 'As agreed' });
  assert.deepEqual(of('respected', 'missing', 'extra'), { tone: 'red', words: '1 missing · 1 not agreed' });
  assert.deepEqual(of('respected', 'unknown'), { tone: null, words: '1 not checked' });
  assert.deepEqual(of('respected', 'extra'), { tone: 'amber', words: '1 not agreed' });
});

test('a component that is only used does not read as a change', () => {
  assert.equal(signOf('reused')[2], 'Used as it is');
  assert.equal(signOf('add')[2], 'New');
  assert.equal(signOf('modify')[2], 'Changed');
  assert.equal(signOf('remove')[2], 'Removed');
});
