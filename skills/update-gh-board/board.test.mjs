import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ensureItem, getFamily, getIssue, setStatus } from './github.mjs';
import { PLANNED, STATUSES } from './github.mjs';
import { boardJson } from './board-json.mjs';
import { detectSwarmDefaults, init } from './init.mjs';

function issue({ n, title = `Ticket ${n}`, state = 'OPEN', item = null, openBlockers = [] } = {}) {
  return { n, title, state, item, openBlockers, blockers: [], children: [] };
}

void test('parent and children map to the documented shape', () => {
  const parent = issue({
    n: 277,
    title: 'Parent epic',
    state: 'OPEN',
    item: { status: 'In progress', planned: null, rounds: null, cost: null },
  });
  const children = [
    issue({
      n: 279,
      title: 'Board json',
      state: 'OPEN',
      item: { status: 'Ready', planned: 'Tier 1', rounds: 2, cost: 1.25 },
      openBlockers: [278],
    }),
  ];
  assert.deepEqual(boardJson(parent, children), {
    parent: { n: 277, title: 'Parent epic', state: 'OPEN', status: 'In progress' },
    children: [
      {
        n: 279,
        title: 'Board json',
        state: 'OPEN',
        status: 'Ready',
        planned: 'Tier 1',
        rounds: 2,
        cost: 1.25,
        openBlockers: [278],
      },
    ],
  });
});

void test('an item missing from the board gives null board fields', () => {
  const out = boardJson(issue({ n: 1, item: null }), [issue({ n: 2, state: 'CLOSED', item: null })]);
  assert.deepEqual(out.parent, { n: 1, title: 'Ticket 1', state: 'OPEN', status: null });
  assert.deepEqual(out.children, [
    {
      n: 2,
      title: 'Ticket 2',
      state: 'CLOSED',
      status: null,
      planned: null,
      rounds: null,
      cost: null,
      openBlockers: [],
    },
  ]);
});

void test('empty board fields give null, not undefined', () => {
  const child = issue({
    n: 5,
    item: { status: null, planned: null, rounds: null, cost: null },
  });
  const [c] = boardJson(issue({ n: 4 }), [child]).children;
  assert.equal(c.status, null);
  assert.equal(c.planned, null);
  assert.equal(c.rounds, null);
  assert.equal(c.cost, null);
});

void test('zero rounds and zero cost are kept, not turned into null', () => {
  const child = issue({ n: 6, item: { status: 'Ready', planned: 'Tier 1', rounds: 0, cost: 0 } });
  const [c] = boardJson(issue({ n: 4 }), [child]).children;
  assert.equal(c.rounds, 0);
  assert.equal(c.cost, 0);
});

void test('open blockers are listed as numbers, in order', () => {
  const child = issue({ n: 7, openBlockers: [11, 3] });
  const [c] = boardJson(issue({ n: 4 }), [child]).children;
  assert.deepEqual(c.openBlockers, [11, 3]);
});

void test('children keep their input order and the output has exactly two keys', () => {
  const out = boardJson(issue({ n: 4 }), [issue({ n: 9 }), issue({ n: 8 })]);
  assert.deepEqual(
    out.children.map((c) => c.n),
    [9, 8],
  );
  assert.deepEqual(Object.keys(out).toSorted(), ['children', 'parent']);
});

void test('no children gives an empty array', () => {
  assert.deepEqual(boardJson(issue({ n: 4 }), []).children, []);
});

function ensureCfg() {
  return {
    repo: 'o/r',
    o: 'o',
    r: 'r',
    owner: 'o',
    number: 9,
    projectId: 'P',
    fields: { status: { id: 'FS' }, planned: { id: 'FP' }, rounds: { id: 'FR' }, cost: { id: 'FC' } },
  };
}

function issueResponse(onBoard) {
  const projectItems = onBoard ? [{ id: 'PI9', project: { id: 'P' }, fieldValues: { nodes: [] } }] : [];
  return {
    data: {
      repository: {
        issue: {
          id: 'I9',
          number: 9,
          state: 'OPEN',
          title: 'Ticket 9',
          body: '',
          labels: { nodes: [] },
          projectItems: { nodes: projectItems },
          blockedBy: { nodes: [] },
          blocking: { nodes: [] },
          subIssues: { nodes: [] },
        },
      },
    },
  };
}

function fakeGh({ onBoard = false, onAdd = () => {}, showAfterReads = Infinity } = {}) {
  const state = { onBoard, adds: 0, rereads: 0 };
  const calls = [];
  const exec = (args) => {
    calls.push(args);
    if (args[0] === 'api') {
      if (state.adds > 0) {
        state.rereads += 1;
        if (state.rereads >= showAfterReads) {
          state.onBoard = true;
        }
      }
      return JSON.stringify(issueResponse(state.onBoard));
    }
    if (args[0] === 'project' && args[1] === 'item-add') {
      state.adds += 1;
      onAdd(state);
      return '';
    }
    throw new Error(`unexpected gh call: ${args.join(' ')}`);
  };
  return { exec, state, calls };
}

function ghError(stderr) {
  const e = new Error('Command failed: gh project item-add');
  e.stderr = stderr;
  return e;
}

const ALREADY = 'GraphQL: Content already exists in this project (addProjectV2ItemById)';

void test('an item-add that loses a race with another adder is not an error', () => {
  const waits = [];
  const { exec, state } = fakeGh({
    onAdd(s) {
      s.onBoard = true;
      throw ghError(ALREADY);
    },
  });
  const is = ensureItem(ensureCfg(), 9, { exec, wait: (ms) => waits.push(ms) });
  assert.equal(is.n, 9);
  assert.ok(is.item, 'the returned issue carries its board item');
  assert.equal(state.adds, 1);
});

void test('"already exists" in the error message (no stderr) is also not an error', () => {
  const { exec } = fakeGh({
    onAdd(s) {
      s.onBoard = true;
      throw new Error(`gh failed: ${ALREADY}`);
    },
  });
  const is = ensureItem(ensureCfg(), 9, { exec, wait: () => {} });
  assert.ok(is.item);
});

void test('an item that shows only on a later re-read is returned', () => {
  const waits = [];
  const { exec, state } = fakeGh({ showAfterReads: 3 });
  const is = ensureItem(ensureCfg(), 9, { exec, wait: (ms) => waits.push(ms) });
  assert.ok(is.item, 'the item shows on the third re-read');
  assert.equal(state.rereads, 3);
  assert.equal(state.adds, 1);
  assert.ok(
    waits.every((ms, i) => i === 0 || ms > waits[i - 1]),
    `pauses grow: ${waits}`,
  );
});

void test('after 5 re-reads with no item, ensureItem throws', () => {
  const { exec, state } = fakeGh({ onAdd: () => {} });
  assert.throws(() => ensureItem(ensureCfg(), 9, { exec, wait: () => {} }), /#9: item-add did not put it on the board/);
  assert.equal(state.rereads, 5);
});

void test('a lost race that never shows the item throws after 5 re-reads', () => {
  const { exec, state } = fakeGh({
    onAdd() {
      throw ghError(ALREADY);
    },
  });
  assert.throws(() => ensureItem(ensureCfg(), 9, { exec, wait: () => {} }), /#9: item-add did not put it on the board/);
  assert.equal(state.rereads, 5);
});

void test('any other item-add error is thrown at once, with no re-read', () => {
  const waits = [];
  const err = ghError('HTTP 422: Validation failed');
  const { exec, state } = fakeGh({
    onAdd() {
      throw err;
    },
  });
  assert.throws(
    () => ensureItem(ensureCfg(), 9, { exec, wait: (ms) => waits.push(ms) }),
    (e) => e === err,
  );
  assert.equal(state.rereads, 0);
  assert.equal(waits.length, 0);
});

void test('an issue already on the board runs no item-add and no pause', () => {
  const waits = [];
  const { exec, state, calls } = fakeGh({ onBoard: true });
  const is = ensureItem(ensureCfg(), 9, { exec, wait: (ms) => waits.push(ms) });
  assert.ok(is.item);
  assert.equal(state.adds, 0);
  assert.equal(calls.length, 1, 'only the one issue read');
  assert.deepEqual(waits, []);
});

function makeTempRoot(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'delamain-board-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function flag(args, name) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null;
}

function slug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/gu, '_');
}

function createFakeGh({
  number = 5,
  projectId = 'PVT_test_5',
  fields = null,
  createdNumber = 42,
  createdProjectId = 'PVT_created_42',
} = {}) {
  const calls = [];
  const state = {
    number,
    projectId,
    title: 'Board',
    fields: fields ?? [
      {
        id: 'PVTSSF_status',
        name: 'Status',
        options: [
          { id: 'opt_todo', name: 'Todo', color: 'GRAY', description: '' },
          { id: 'opt_in_progress', name: 'In Progress', color: 'YELLOW', description: '' },
          { id: 'opt_done', name: 'Done', color: 'GREEN', description: '' },
        ],
      },
    ],
  };

  const ghExec = (args) => {
    calls.push([...args]);
    const [cmd, sub] = args;

    if (cmd === 'project' && sub === 'create') {
      state.number = createdNumber;
      state.projectId = createdProjectId;
      state.title = flag(args, '--title') ?? state.title;
      const jq = flag(args, '--jq');
      if (jq === '.number') {
        return String(state.number);
      }
      if (jq === '.id') {
        return state.projectId;
      }
      return JSON.stringify({ number: state.number, id: state.projectId, title: state.title });
    }

    if (cmd === 'project' && sub === 'link') {
      return '';
    }

    if (cmd === 'project' && sub === 'field-list') {
      return JSON.stringify({ fields: state.fields });
    }

    if (cmd === 'project' && sub === 'field-create') {
      const name = flag(args, '--name');
      const dataType = flag(args, '--data-type');
      const rawOpts = flag(args, '--single-select-options');
      const field = {
        id: `${dataType === 'SINGLE_SELECT' ? 'PVTSSF' : 'PVTF'}_${slug(name)}`,
        name,
      };
      if (dataType === 'SINGLE_SELECT' && rawOpts) {
        field.options = rawOpts.split(',').map((opt) => ({
          id: `opt_${slug(opt)}`,
          name: opt,
          color: 'GRAY',
          description: '',
        }));
      }
      state.fields.push(field);
      return JSON.stringify(field);
    }

    if (cmd === 'project' && sub === 'view') {
      const jq = flag(args, '--jq');
      if (jq === '.id') {
        return state.projectId;
      }
      return JSON.stringify({ id: state.projectId, number: state.number, title: state.title });
    }

    if (cmd === 'api' && sub === 'graphql') {
      const joined = args.join('\n');
      const field = state.fields.find((f) => joined.includes(`fieldId=${f.id}`));
      if (joined.includes('updateProjectV2Field')) {
        const kept = new Map(field.options.map((o) => [o.id, o]));
        const sent = [...joined.matchAll(/\{(?:id:"(?<id>[^"]+)",)?name:"(?<name>[^"]+)",color:(?<color>\w+)/gu)];
        field.options = sent.map(({ groups: { id, name, color } }) =>
          Object.assign(kept.get(id) ?? { id: `new_${slug(name)}` }, { name, color }),
        );
        return JSON.stringify({ data: { updateProjectV2Field: { projectV2Field: field } } });
      }
      return JSON.stringify({ data: { node: field } });
    }

    throw new Error(`Unexpected gh command: ${args.join(' ')}`);
  };

  return { ghExec, calls, state };
}

function fullCanonicalFields() {
  return [
    {
      id: 'PVTSSF_status',
      name: 'Status',
      options: STATUSES.map((nm) => ({ id: `opt_${slug(nm)}`, name: nm, color: 'GRAY', description: '' })),
    },
    {
      id: 'PVTSSF_planned',
      name: 'Planned model',
      options: PLANNED.map((nm) => ({ id: `opt_${slug(nm)}`, name: nm, color: 'GRAY', description: '' })),
    },
    { id: 'PVTF_rounds', name: 'Rounds' },
    { id: 'PVTF_cost', name: 'Cost' },
  ];
}

void test('init calls updateProjectV2Field via gh api graphql when Status is missing canonical options', (t) => {
  const root = makeTempRoot(t);
  const { ghExec, calls } = createFakeGh();

  const outPath = init({ owner: 'acme', number: 5, repo: 'acme/app', root, ghExec });

  const mutationCalls = calls.filter(
    (a) => a[0] === 'api' && a[1] === 'graphql' && a.join('\n').includes('updateProjectV2Field'),
  );
  assert.equal(mutationCalls.length, 1);

  const cfg = JSON.parse(readFileSync(outPath, 'utf8'));
  assert.equal(outPath, path.join(root, 'docs', 'agents', 'board.json'));
  assert.equal(cfg.owner, 'acme');
  assert.equal(cfg.number, 5);
  assert.equal(cfg.repo, 'acme/app');
  assert.equal(cfg.projectId, 'PVT_test_5');
  for (const status of STATUSES) {
    assert.equal(typeof cfg.fields.status.options[status], 'string');
    assert.ok(cfg.fields.status.options[status].length > 0, `expected option id for ${status}`);
  }
  for (const model of PLANNED) {
    assert.equal(typeof cfg.fields.planned.options[model], 'string');
    assert.ok(cfg.fields.planned.options[model].length > 0, `expected option id for ${model}`);
  }
  assert.ok(cfg.fields.rounds.id);
  assert.ok(cfg.fields.cost.id);
});

void test('init skips updateProjectV2Field when Status already has all canonical options', (t) => {
  const root = makeTempRoot(t);
  const { ghExec, calls } = createFakeGh({ fields: fullCanonicalFields() });

  init({ owner: 'acme', number: 5, repo: 'acme/app', root, ghExec });

  const mutationCalls = calls.filter(
    (a) => a[0] === 'api' && a[1] === 'graphql' && a.join('\n').includes('updateProjectV2Field'),
  );
  assert.equal(mutationCalls.length, 0);
});

void test('init preserves existing custom Status options when adding missing canonical options', (t) => {
  const root = makeTempRoot(t);
  const { ghExec, calls, state } = createFakeGh({
    fields: [
      {
        id: 'PVTSSF_status',
        name: 'Status',
        options: [
          { id: 'opt_triage', name: 'Triage', color: 'PURPLE', description: 'Needs triage' },
          { id: 'opt_in_progress', name: 'In progress', color: 'YELLOW', description: '' },
          { id: 'opt_qa', name: 'QA', color: 'ORANGE', description: 'Manual QA' },
          { id: 'opt_done', name: 'Done', color: 'GREEN', description: '' },
        ],
      },
    ],
  });

  const outPath = init({ owner: 'acme', number: 5, repo: 'acme/app', root, ghExec });

  const mutationCalls = calls.filter(
    (a) => a[0] === 'api' && a[1] === 'graphql' && a.join('\n').includes('updateProjectV2Field'),
  );
  assert.equal(mutationCalls.length, 1);

  const statusField = state.fields.find((f) => f.name === 'Status');
  const optionNames = statusField.options.map((o) => o.name);
  assert.ok(optionNames.includes('Triage'), 'expected custom option "Triage" to be preserved');
  assert.ok(optionNames.includes('QA'), 'expected custom option "QA" to be preserved');
  assert.deepEqual(
    statusField.options.slice(0, 4).map((o) => [o.id, o.color]),
    [
      ['opt_triage', 'PURPLE'],
      ['opt_in_progress', 'YELLOW'],
      ['opt_qa', 'ORANGE'],
      ['opt_done', 'GREEN'],
    ],
    'each option keeps its id, or its tickets lose their Status',
  );
  for (const status of STATUSES) {
    assert.ok(
      optionNames.some((nm) => nm.toLowerCase() === status.toLowerCase()),
      `expected canonical option "${status}" to exist`,
    );
  }

  const cfg = JSON.parse(readFileSync(outPath, 'utf8'));
  for (const status of STATUSES) {
    assert.ok(cfg.fields.status.options[status], `expected option id for ${status} in board.json`);
  }
});

void test('init adds the tiers that Planned model lacks, and the options it has keep their id', (t) => {
  const root = makeTempRoot(t);
  const fields = fullCanonicalFields();
  fields[1].options = [
    { id: 'opt_sonnet', name: 'Sonnet', color: 'BLUE', description: 'the old name' },
    { id: 'opt_human', name: 'Human', color: 'RED', description: '' },
  ];
  const { ghExec, state } = createFakeGh({ fields });
  const cfg = JSON.parse(readFileSync(init({ owner: 'acme', number: 5, repo: 'acme/app', root, ghExec }), 'utf8'));
  assert.deepEqual(
    state.fields[1].options.map((o) => o.id),
    ['opt_sonnet', 'opt_human', 'new_tier_1', 'new_tier_2', 'new_tier_3', 'new_parent'],
  );
  assert.equal(cfg.fields.planned.options.Human, 'opt_human');
  assert.equal(cfg.fields.planned.options['Tier 1'], 'new_tier_1');
});

void test('init adds no option when the ones on the board cannot be read', (t) => {
  const root = makeTempRoot(t);
  const { ghExec, calls } = createFakeGh();
  const blind = (args) => (args.join(' ').includes('query=query') ? '{"data":{"node":null}}' : ghExec(args));
  assert.throws(() => init({ owner: 'acme', number: 5, repo: 'acme/app', root, ghExec: blind }), /cannot be read/u);
  assert.ok(!calls.some((args) => args.join(' ').includes('updateProjectV2Field')));
});

void test('init with create: true creates a project, links it to the repo, configures fields, and writes board.json', (t) => {
  const root = makeTempRoot(t);
  const { ghExec, calls } = createFakeGh({ createdNumber: 42, createdProjectId: 'PVT_created_42' });

  const outPath = init({
    owner: 'acme',
    repo: 'acme/app',
    root,
    create: true,
    title: 'Acme Delivery Board',
    ghExec,
  });

  const createCall = calls.find((a) => a[0] === 'project' && a[1] === 'create');
  assert.ok(createCall, 'expected gh project create to be called');
  assert.equal(flag(createCall, '--owner'), 'acme');
  assert.equal(flag(createCall, '--title'), 'Acme Delivery Board');

  const linkCall = calls.find((a) => a[0] === 'project' && a[1] === 'link');
  assert.ok(linkCall, 'expected gh project link to be called');
  assert.equal(linkCall[2], '42');
  assert.equal(flag(linkCall, '--owner'), 'acme');
  assert.ok(
    flag(linkCall, '--repo') === 'acme/app' || flag(linkCall, '--repo') === 'app',
    `expected --repo to reference acme/app, got ${flag(linkCall, '--repo')}`,
  );

  const createdFieldNames = new Set(
    calls.filter((a) => a[0] === 'project' && a[1] === 'field-create').map((a) => flag(a, '--name')),
  );
  assert.ok(createdFieldNames.has('Planned model'));
  assert.ok(createdFieldNames.has('Rounds'));
  assert.ok(createdFieldNames.has('Cost'));

  const mutationCalls = calls.filter(
    (a) => a[0] === 'api' && a[1] === 'graphql' && a.join('\n').includes('updateProjectV2Field'),
  );
  assert.equal(mutationCalls.length, 1);

  const cfg = JSON.parse(readFileSync(outPath, 'utf8'));
  assert.equal(cfg.owner, 'acme');
  assert.equal(cfg.number, 42);
  assert.equal(cfg.repo, 'acme/app');
  assert.equal(cfg.projectId, 'PVT_created_42');
  for (const status of STATUSES) {
    assert.ok(cfg.fields.status.options[status]);
  }
  for (const model of PLANNED) {
    assert.ok(cfg.fields.planned.options[model]);
  }
});

void test('detectSwarmDefaults returns sensible default swarm config keys when package.json is present', (t) => {
  const root = makeTempRoot(t);
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'sample-app',
        scripts: {
          test: 'node --test',
          check: 'node check.mjs',
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ name: 'sample-app', lockfileVersion: 3 }));

  const defaults = detectSwarmDefaults(root);
  assert.equal(typeof defaults, 'object');
  assert.ok(defaults !== null && !Array.isArray(defaults));
  assert.ok(Object.keys(defaults).length > 0, 'expected non-empty swarm defaults for package.json repo');
  if (defaults.checks !== undefined) {
    assert.ok(Array.isArray(defaults.checks) && defaults.checks.length > 0);
    for (const c of defaults.checks) {
      assert.equal(typeof c, 'string');
      assert.ok(c.length > 0);
    }
  }
  if (defaults.install !== undefined) {
    assert.equal(typeof defaults.install, 'string');
    assert.ok(defaults.install.length > 0);
  }
  assert.ok(
    (Array.isArray(defaults.checks) && defaults.checks.length > 0) || typeof defaults.install === 'string',
    'expected package.json detection to populate checks or install',
  );
});

void test('detectSwarmDefaults handles missing package.json without throwing', (t) => {
  const root = makeTempRoot(t);
  const defaults = detectSwarmDefaults(root);
  assert.equal(typeof defaults, 'object');
  assert.ok(defaults !== null && !Array.isArray(defaults));
});

void test('init merges auto-detected swarm defaults into board.json while preserving pre-existing swarm fields', (t) => {
  const root = makeTempRoot(t);
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'sample-app',
        scripts: {
          test: 'node --test',
          check: 'node check.mjs',
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({ name: 'sample-app', lockfileVersion: 3 }));

  const detected = detectSwarmDefaults(root);
  const detectedKeys = Object.keys(detected);
  assert.ok(detectedKeys.length > 0, 'expected detectSwarmDefaults to return at least one key');

  const overriddenKey = detectedKeys.find((k) => k !== 'slots' && k !== 'log') ?? detectedKeys[0];
  const sentinelValue = Array.isArray(detected[overriddenKey]) ? ['custom-gate'] : 'custom-override';
  const boardFile = path.join(root, 'docs', 'agents', 'board.json');
  mkdirSync(path.dirname(boardFile), { recursive: true });
  writeFileSync(
    boardFile,
    JSON.stringify(
      {
        swarm: {
          slots: 4,
          log: 'docs/agents/custom-log.md',
          [overriddenKey]: sentinelValue,
        },
      },
      null,
      2,
    ),
  );

  const { ghExec } = createFakeGh({ fields: fullCanonicalFields() });
  const outPath = init({ owner: 'acme', number: 5, repo: 'acme/app', root, ghExec });

  const cfg = JSON.parse(readFileSync(outPath, 'utf8'));
  assert.equal(typeof cfg.swarm, 'object');
  assert.ok(cfg.swarm !== null);
  if (overriddenKey !== 'slots') {
    assert.equal(cfg.swarm.slots, 4);
  }
  if (overriddenKey !== 'log') {
    assert.equal(cfg.swarm.log, 'docs/agents/custom-log.md');
  }
  assert.deepEqual(cfg.swarm[overriddenKey], sentinelValue);
  for (const key of detectedKeys) {
    if (key !== overriddenKey && key !== 'slots' && key !== 'log') {
      assert.deepEqual(cfg.swarm[key], detected[key], `expected detected default "${key}" to be merged`);
    }
  }
});

void test('init writes auto-detected swarm defaults into a fresh board.json', (t) => {
  const root = makeTempRoot(t);
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({ name: 'fresh-app', scripts: { test: 'node --test', check: 'node check.mjs' } }, null, 2),
  );

  const expectedSwarm = detectSwarmDefaults(root);
  const { ghExec } = createFakeGh({ fields: fullCanonicalFields() });
  const outPath = init({ owner: 'acme', number: 5, repo: 'acme/app', root, ghExec });

  const cfg = JSON.parse(readFileSync(outPath, 'utf8'));
  assert.deepEqual(cfg.swarm, expectedSwarm);
});

function makeSkillLink(t, targetDir, linkName) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'delamain-symlink-test-'));
  const linkPath = path.join(dir, linkName);
  t.after(() => {
    try {
      unlinkSync(linkPath);
    } catch {
      try {
        rmdirSync(linkPath);
      } catch {}
    }
    rmSync(dir, { recursive: true, force: true });
  });
  const type = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(targetDir, linkPath, type);
  return linkPath;
}

void test('board.mjs --help prints help and exits 0 when invoked through a directory symlink/junction', (t) => {
  const linkPath = makeSkillLink(t, import.meta.dirname, 'update-gh-board');
  const out = execFileSync(process.execPath, [path.join(linkPath, 'board.mjs'), '--help'], { encoding: 'utf8' });
  assert.ok(out.trim().length > 0, 'expected non-empty help output from board.mjs --help');
});

void test('swarm.mjs --help prints help and exits 0 when invoked through a directory symlink/junction', (t) => {
  const swarmDir = path.resolve(import.meta.dirname, '..', 'ticket-swarm');
  const linkPath = makeSkillLink(t, swarmDir, 'ticket-swarm');
  const out = execFileSync(process.execPath, [path.join(linkPath, 'swarm.mjs'), '--help'], { encoding: 'utf8' });
  assert.ok(out.trim().length > 0, 'expected non-empty help output from swarm.mjs --help');
});

void test('webui.mjs --help prints help and exits 0 when invoked through a directory symlink/junction', (t) => {
  const swarmDir = path.resolve(import.meta.dirname, '..', 'ticket-swarm');
  const linkPath = makeSkillLink(t, swarmDir, 'ticket-swarm');
  const out = execFileSync(process.execPath, [path.join(linkPath, 'webui.mjs'), '--help'], { encoding: 'utf8' });
  assert.ok(out.trim().length > 0, 'expected non-empty help output from webui.mjs --help');
});

function fakeColumn(name) {
  const cfg = ensureCfg();
  cfg.fields.status.options = { 'In progress': 'opt_progress' };
  const node = { name, field: { id: 'FS' } };
  const writes = [];
  const exec = (args) => {
    if (args.some((a) => a.startsWith('query=mutation'))) {
      writes.push(args);
      const projectV2Item = { id: 'PI9', fieldValues: { nodes: [node] } };
      return JSON.stringify({ data: { updateProjectV2ItemFieldValue: { projectV2Item } } });
    }
    const response = issueResponse(true);
    const held = writes.length > 0 ? [node] : [];
    response.data.repository.issue.projectItems.nodes[0].fieldValues.nodes = held;
    return JSON.stringify(response);
  };
  return { cfg, exec, writes };
}

void test('a status write holds on a board that capitalises the column its own way', () => {
  const { cfg, exec, writes } = fakeColumn('In Progress');
  const written = setStatus(cfg, 9, 'In progress', { exec });
  assert.equal(written.item.status, 'In progress');
  assert.equal(writes.length, 1);
  assert.equal(getIssue(cfg, 9, exec).item.status, 'In progress');
});

void test('a status write that reads back another column still fails', () => {
  const { cfg, exec } = fakeColumn('Todo');
  assert.throws(() => setStatus(cfg, 9, 'In progress', { exec }), /status write did not stick \(read back "Todo"\)/u);
});

void test('a parent and its children are read in one call, each child with its title, body and open blockers', () => {
  const response = issueResponse(true);
  const child = {
    id: 'I10',
    number: 10,
    state: 'OPEN',
    title: 'Ticket 10',
    body: 'unit: pay',
    projectItems: {
      nodes: [
        {
          id: 'PI10',
          project: { id: 'P' },
          fieldValues: { nodes: [{ name: 'Ready', field: { id: 'FS' } }] },
        },
      ],
    },
    blockedBy: {
      nodes: [
        { number: 7, state: 'OPEN' },
        { number: 8, state: 'CLOSED' },
      ],
    },
  };
  response.data.repository.issue.subIssues.nodes = [child];
  const calls = [];
  const exec = (args) => {
    calls.push(args);
    return JSON.stringify(response);
  };
  const { parent, children } = getFamily(ensureCfg(), 9, exec);
  const shown = boardJson(parent, children);
  assert.equal(calls.length, 1);
  assert.equal(shown.parent.n, 9);
  assert.deepEqual(shown.children, [
    {
      n: 10,
      title: 'Ticket 10',
      state: 'OPEN',
      status: 'Ready',
      planned: null,
      rounds: null,
      cost: null,
      openBlockers: [7],
      unit: 'pay',
    },
  ]);
  const query = calls[0].find((arg) => arg.startsWith('query='));
  assert.match(query, /subIssues\(first:100\)\{nodes\{[\s\S]*title body\}\}/u);
});
