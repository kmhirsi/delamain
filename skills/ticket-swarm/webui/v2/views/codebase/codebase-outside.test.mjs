// What a system outside the repo is there for (SPEC 5.10): its roles and the state of its contract.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contractOf, interfaceText, pinsOf, roleNames, usedBy, usedText } from './codebase-outside.mjs';

const system = (name, roles, more = {}) => ({ name, roles, users: [], ...more });

test('the roles of a system are those the map doc gives it that are known', () => {
  assert.equal(roleNames(system('GitHub', ['product', 'storage', 'fun'])), 'Product, Storage');
  assert.equal(roleNames(system('Bare', [])), '');
  assert.equal(roleNames({ name: 'Old record' }), '');
});

test('the contract of a system is clear, open with what is missing, or not known', () => {
  assert.equal(contractOf(system('Old', [])), null);
  assert.deepEqual(contractOf(system('gh', ['product'], { contract: { clear: true, missing: [] } })), {
    clear: true,
    tone: 'good',
    word: 'Clear contract',
    missing: [],
  });
  const open = contractOf(system('pkg', [], { contract: { clear: false, missing: ['No role'] } }));
  assert.deepEqual([open.tone, open.word, open.missing], ['warn', 'No clear contract', ['No role']]);
});

test('the box of a system says its roles and who reaches it', () => {
  const users = [{ part: 'Board', files: [] }];
  assert.equal(usedText(system('gh', ['product', 'storage'], { users })), 'Product, Storage · 1 part uses it');
  assert.equal(usedText(system('lint', ['checks'])), 'Checks · no code imports it');
  assert.equal(usedText(system('pkg', [], { users: [...users, ...users] })), '2 parts use it');
});

const GITHUB = {
  name: 'GitHub',
  commands: ['gh'],
  packages: [],
  operations: [
    { name: 'issue view', kind: 'read', files: ['a.mjs'] },
    { name: 'pr list', kind: 'read', files: ['b.mjs'] },
    { name: 'issue edit', kind: 'change', files: [] },
    { name: 'pr merge', kind: 'hard', files: ['a.mjs'] },
    { name: 'issue close', kind: null, files: ['b.mjs'] },
  ],
};

test('the interface of a system is how the code reaches it and what it runs there, by kind', () => {
  assert.equal(interfaceText(GITHUB), 'gh · 2 read · 1 hard to undo · 1 not in the map doc');
  assert.equal(
    interfaceText({ packages: ['pg'], operations: [{ name: 'Pool', kind: 'import', files: ['a.mjs'] }] }),
    'pg · 1 taken',
  );
  assert.equal(interfaceText({ packages: ['jscpd'] }), 'jscpd · no interface: what the code uses of it is not named');
});

test('a system has one pin for each operation the code runs, by kind, and one not in the map doc is to declare', () => {
  const pins = pinsOf(GITHUB);
  assert.deepEqual(
    pins.map((one) => [one.name, one.tone]),
    [
      ['issue view', 'out'],
      ['pr list', 'out'],
      ['pr merge', 'hard'],
      ['issue close', 'undeclared'],
    ],
  );
  assert.equal(pins[3].says, 'issue close: is not in the map doc: declare it · run from 1 file');
  assert.ok(pins.every((one) => one.used));
  assert.deepEqual(pinsOf({ name: 'Bare' }), []);
});

test('what a part depends on of a system is the operations its files run', () => {
  assert.deepEqual(usedBy(GITHUB, ['a.mjs']), ['issue view', 'pr merge']);
  assert.deepEqual(usedBy(GITHUB, ['c.mjs']), []);
});
