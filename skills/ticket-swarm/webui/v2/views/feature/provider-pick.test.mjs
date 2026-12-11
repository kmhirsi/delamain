// The Provider picker of the Start dialog: which Provider it selects, what it offers and when Start is off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickerState } from './provider-pick.mjs';

const pick = async (args) => pickerState(args);
const byId = (list, id) => list.find((p) => p.id === id);

const PROVIDERS = [
  {
    id: 'claude',
    displayName: 'Claude Code',
    available: true,
    reason: null,
    fix: null,
    models: ['opus'],
    capabilities: { proactiveUsage: true, interactivePermissions: true },
  },
  {
    id: 'standin',
    displayName: 'Stand-in',
    available: true,
    reason: null,
    fix: null,
    models: ['pro'],
    capabilities: { proactiveUsage: false, interactivePermissions: false },
  },
];
const changed = (id, more) => PROVIDERS.map((p) => (p.id === id ? { ...p, ...more } : p));
const noStandIn = changed('standin', {
  available: false,
  reason: 'skills are not installed',
  fix: 'delamain init --target standin',
});
const state = (more = {}) =>
  pick({ providers: PROVIDERS, defaultProvider: 'claude', lockedProvider: null, selected: null, ...more });

void test('the picker is preselected to the repo default and offers both Providers', async () => {
  for await (const id of ['claude', 'standin']) {
    const s = await state({ defaultProvider: id });
    assert.equal(s.selected, id);
    assert.equal(s.locked, false);
    assert.equal(s.canStart, true);
    assert.deepEqual(
      s.options.map((o) => [o.id, o.label, o.disabled]),
      [
        ['claude', 'Claude Code', false],
        ['standin', 'Stand-in', false],
      ],
    );
  }
});

void test('the choice of the operator replaces the default', async () => {
  const s = await state({ selected: 'standin' });
  assert.equal(s.selected, 'standin');
  assert.equal(s.canStart, true);
});

void test('an unavailable option is disabled and shows its reason and fix', async () => {
  const s = await state({ providers: noStandIn });
  const standin = byId(s.options, 'standin');
  assert.equal(standin.disabled, true);
  assert.equal(standin.reason, 'skills are not installed');
  assert.equal(standin.fix, 'delamain init --target standin');
  assert.equal(byId(s.options, 'claude').disabled, false);
  assert.equal(s.canStart, true);
});

void test('Start is off when the selected Provider is unavailable', async () => {
  const asDefault = await state({ providers: noStandIn, defaultProvider: 'standin' });
  assert.equal(asDefault.selected, 'standin');
  assert.equal(asDefault.canStart, false);
  const asLocked = await state({ providers: noStandIn, lockedProvider: 'standin' });
  assert.equal(asLocked.canStart, false);
});

void test('a locked picker shows the saved Provider, whatever was selected', async () => {
  const s = await state({ lockedProvider: 'standin', selected: 'claude' });
  assert.equal(s.locked, true);
  assert.equal(s.selected, 'standin');
  assert.equal(s.canStart, true);
});

void test('the stand-in shows a note on permission prompts and usage checks; Claude Code shows none', async () => {
  const standin = await state({ selected: 'standin' });
  assert.match(standin.note, /permission/iu);
  assert.match(standin.note, /usage/iu);
  const claude = await state({ selected: 'claude' });
  assert.ok(!claude.note, `no note, got ${claude.note}`);
});

const caps = (proactiveUsage, interactivePermissions) => ({
  capabilities: { proactiveUsage, interactivePermissions },
});

void test('the note follows the capabilities, not the Provider id', async () => {
  const full = await state({ providers: changed('standin', caps(true, true)), selected: 'standin' });
  assert.ok(!full.note, `no note, got ${full.note}`);
  const noPrompts = await state({ providers: changed('claude', caps(true, false)) });
  assert.match(noPrompts.note, /permission/iu);
  assert.doesNotMatch(noPrompts.note, /usage/iu);
  const noUsage = await state({ providers: changed('claude', caps(false, true)) });
  assert.match(noUsage.note, /usage/iu);
  assert.doesNotMatch(noUsage.note, /permission/iu);
});
