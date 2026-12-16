import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { migrateTiers, planTiers } from './migrate-tiers.mjs';

const sandboxes = [];
after(() => sandboxes.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const LEGACY = [
  { id: 'o_opus', name: 'Opus', color: 'PURPLE', description: 'hard' },
  { id: 'o_sonnet', name: 'Sonnet', color: 'BLUE', description: '' },
  { id: 'o_haiku', name: 'Haiku', color: 'GREEN', description: '' },
  { id: 'o_human', name: 'Human', color: 'RED', description: '' },
  { id: 'o_parent', name: 'Parent', color: 'GRAY', description: '' },
];

/** A fake `gh`: the Planned model field holds `options`; an update sets them, keeping each id it is given. */
function fakeGh(options) {
  const field = { options: options.map((o) => ({ ...o })) };
  const calls = [];
  const exec = (args) => {
    const query = args.find((a) => a.startsWith('query=')).slice('query='.length);
    calls.push(query.trimStart().startsWith('mutation') ? 'write' : 'read');
    if (query.trimStart().startsWith('mutation')) {
      const entries = [...query.matchAll(/\{id:"(?<id>[^"]+)",name:"(?<name>[^"]+)",color:(?<color>\w+)/gu)];
      field.options = entries.map(({ groups }) =>
        Object.assign(
          {},
          field.options.find((o) => o.id === groups.id),
          groups,
        ),
      );
      return JSON.stringify({ data: { updateProjectV2Field: { projectV2Field: { options: field.options } } } });
    }
    return JSON.stringify({ data: { node: { id: 'F_planned', name: 'Planned model', options: field.options } } });
  };
  return { exec, calls, field };
}

/** A board.json with the planned option ids of `options`, and the config read from it. */
function boardJson(options) {
  const dir = mkdtempSync(path.join(tmpdir(), 'migrate-tiers-'));
  sandboxes.push(dir);
  const file = path.join(dir, 'board.json');
  const json = {
    repo: 'o/r',
    fields: {
      status: { id: 'F_status', options: { Done: 'o_done' } },
      planned: { id: 'F_planned', options: Object.fromEntries(options.map((o) => [o.name, o.id])) },
    },
    swarm: { slots: 2 },
  };
  writeFileSync(file, `${JSON.stringify(json, null, 2)}\n`);
  return { file, cfg: json };
}

void test('planTiers renames each old model option to its tier and leaves Human and Parent', () => {
  assert.deepEqual(planTiers(LEGACY).renames, [
    { id: 'o_opus', from: 'Opus', to: 'Tier 3' },
    { id: 'o_sonnet', from: 'Sonnet', to: 'Tier 2' },
    { id: 'o_haiku', from: 'Haiku', to: 'Tier 1' },
  ]);
  assert.deepEqual(planTiers(LEGACY).conflicts, []);
});

void test('the dry run reads the field only and changes neither the board nor board.json', () => {
  const gh = fakeGh(LEGACY);
  const { file, cfg } = boardJson(LEGACY);
  const before = readFileSync(file, 'utf8');
  const r = migrateTiers(cfg, { exec: gh.exec, file });
  assert.equal(r.applied, false);
  assert.equal(r.renames.length, 3);
  assert.deepEqual(r.options, {
    'Tier 3': 'o_opus',
    'Tier 2': 'o_sonnet',
    'Tier 1': 'o_haiku',
    Human: 'o_human',
    Parent: 'o_parent',
  });
  assert.deepEqual(gh.calls, ['read']);
  assert.deepEqual(gh.field.options, LEGACY);
  assert.equal(readFileSync(file, 'utf8'), before);
});

void test('apply renames the options in place, keeping their ids, colors and order, then rewrites board.json', () => {
  const gh = fakeGh(LEGACY);
  const { file, cfg } = boardJson(LEGACY);
  const r = migrateTiers(cfg, { apply: true, exec: gh.exec, file });
  assert.equal(r.applied, true);
  assert.deepEqual(gh.calls, ['read', 'write', 'read']);
  assert.deepEqual(
    gh.field.options.map((o) => [o.id, o.name, o.color]),
    [
      ['o_opus', 'Tier 3', 'PURPLE'],
      ['o_sonnet', 'Tier 2', 'BLUE'],
      ['o_haiku', 'Tier 1', 'GREEN'],
      ['o_human', 'Human', 'RED'],
      ['o_parent', 'Parent', 'GRAY'],
    ],
  );
  const json = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(json.fields.planned.options, r.options);
  assert.deepEqual(json.fields.status, cfg.fields.status);
  assert.deepEqual(json.swarm, { slots: 2 });
});

void test('a board already on tiers needs nothing, even with --apply', () => {
  const tiers = LEGACY.map((o) => ({
    ...o,
    name: { Opus: 'Tier 3', Sonnet: 'Tier 2', Haiku: 'Tier 1' }[o.name] ?? o.name,
  }));
  const gh = fakeGh(tiers);
  const { file, cfg } = boardJson(tiers);
  const r = migrateTiers(cfg, { apply: true, exec: gh.exec, file });
  assert.deepEqual(r.renames, []);
  assert.deepEqual(gh.calls, ['read']);
});

void test('an option under both the old and the new name of a tier stops the migration before any write', () => {
  const both = [...LEGACY, { id: 'o_t3', name: 'Tier 3', color: 'GRAY', description: '' }];
  const gh = fakeGh(both);
  const { file, cfg } = boardJson(both);
  assert.throws(() => migrateTiers(cfg, { apply: true, exec: gh.exec, file }), /Opus -> Tier 3/u);
  assert.deepEqual(gh.calls, ['read']);
});
