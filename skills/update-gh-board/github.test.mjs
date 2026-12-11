// Tests for the gh calls of github.mjs: what one retries, how long it waits, and how many a board command makes.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { trackerChecks } from '../ticket-swarm/health/runtime/tracker.mjs';
import { boardTotals, readFeatures } from '../ticket-swarm/webui/model/webui-github.mjs';
import { historyPath } from './board.mjs';
import * as github from './github.mjs';
import { PLANNED, RATE_WAIT, STATUSES, gh, recordWait } from './github.mjs';

const failure = (stderr) => Object.assign(new Error('Command failed: gh'), { stderr });

/** A gh that fails with each of `errors` in turn, then prints `ok`. */
function flaky(errors) {
  const calls = [];
  const call = (args) => {
    calls.push(args);
    const error = errors[calls.length - 1];
    if (error) {
      throw failure(error);
    }
    return 'ok';
  };
  return { calls, call };
}

void test('a rate limit waits a minute at a time until it resets, so the run does not die on it', () => {
  const limited = 'gh: API rate limit already exceeded for user ID 1.';
  const { calls, call } = flaky(Array.from({ length: 7 }, () => limited));
  const waits = [];
  assert.equal(gh(['api', 'graphql'], { call, wait: (ms) => waits.push(ms) }), 'ok');
  assert.equal(calls.length, 8);
  assert.deepEqual(
    waits,
    Array.from({ length: 7 }, () => 60_000),
  );
});

void test('a rate limit that outlasts an hour fails', () => {
  const limited = 'GraphQL: API rate limit already exceeded for user ID 1.';
  const { call } = flaky(Array.from({ length: RATE_WAIT.tries + 1 }, () => limited));
  assert.throws(
    () => gh(['api', 'graphql'], { call, wait: () => {} }),
    (error) => /rate limit/u.test(error.stderr),
  );
});

void test('a network failure still retries 5 times with a growing pause', () => {
  const { calls, call } = flaky(Array.from({ length: 5 }, () => 'HTTP 502'));
  const waits = [];
  assert.throws(() => gh(['issue', 'view'], { call, wait: (ms) => waits.push(ms) }), /gh/u);
  assert.equal(calls.length, 5);
  assert.deepEqual(waits, [2000, 4000, 6000, 8000]);
});

void test('any other failure is thrown at once', () => {
  const { calls, call } = flaky(['Could not resolve to an Issue']);
  assert.throws(() => gh(['issue', 'view'], { call, wait: () => assert.fail('no wait') }));
  assert.equal(calls.length, 1);
});

// The record of the waits. `recordWait` writes under the repo of the cwd, so each test runs in its own
// temporary repo: no test writes into the real one.
const home = process.cwd();
const sandboxes = [];
function sandbox() {
  const root = mkdtempSync(path.join(tmpdir(), 'gh-waits-'));
  sandboxes.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  process.chdir(root);
  return root;
}
sandbox();
after(() => {
  process.chdir(home);
  for (const root of sandboxes) {
    rmSync(root, { recursive: true, force: true });
  }
});

const LIMITED = 'gh: You have exceeded a secondary rate limit.';
const noRecord = () => assert.fail('no record');
const name = (i) => `call-${String(i).padStart(3, '0')}`;

/** Makes `count` rate-limit waits of `args`, recorded by `recordWait`, as a real `gh` call is. */
function waitOut(args, count) {
  for (let left = count; left > 0; left -= RATE_WAIT.tries) {
    const { call } = flaky(Array.from({ length: Math.min(left, RATE_WAIT.tries) }, () => LIMITED));
    gh(args, { call, wait: () => {}, record: recordWait });
  }
}

/** The GitHub API check of the repo `root` at the time `at`, with half of each budget used. */
function card(root, at) {
  const check = trackerChecks.find((c) => c.title === 'GitHub API');
  assert.ok(check, 'a tracker check titled "GitHub API"');
  const budget = { limit: 5000, used: 2500, remaining: 2500, reset: Math.floor(at / 1000) + 1800 };
  const exec = () => JSON.stringify({ resources: { core: budget, graphql: budget } });
  return check.run(root, { exec, now: () => at });
}

void test('each rate-limit wait is recorded once', () => {
  const { call } = flaky([LIMITED, LIMITED]);
  const records = [];
  assert.equal(gh(['api', 'graphql'], { call, wait: () => {}, record: (...r) => records.push(r) }), 'ok');
  assert.equal(records.length, 2);
});

void test('a call that was not rate-limited records no wait', () => {
  const { call } = flaky(['HTTP 502']);
  assert.equal(gh(['issue', 'view'], { call, wait: () => {}, record: noRecord }), 'ok');
});

void test('the card shows the waits of the last hour, and warns for 10 minutes after one', () => {
  const root = sandbox();
  waitOut(['issue', 'view', '12'], 73);
  const at = Date.now();

  const fresh = card(root, at);
  assert.equal(fresh.status, 'warn');
  assert.match(JSON.stringify(fresh), /\b73\b/u, 'the count of waits');
  assert.match(JSON.stringify(fresh), /issue\W+view/u, 'the call the last wait held');

  const older = card(root, at + 11 * 60_000);
  assert.equal(older.status, 'pass');
  assert.match(JSON.stringify(older), /issue\W+view/u);

  const gone = card(root, at + 61 * 60_000);
  assert.equal(gone.status, 'pass');
  assert.doesNotMatch(JSON.stringify(gone), /issue\W+view/u);
});

void test('the record keeps the last 100 waits, each with the first two words of its call only', () => {
  const root = sandbox();
  for (let i = 0; i < 150; i++) {
    waitOut([name(i), 'view', 'third-word'], 1);
  }
  const state = path.join(root, '.claude', 'swarm');
  const text = readdirSync(state, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'utf8'))
    .join('\n');
  const kept = [...new Set(text.match(/call-\d{3}/gu))].toSorted();
  assert.deepEqual(
    kept,
    Array.from({ length: 100 }, (_, i) => name(i + 50)),
  );
  assert.doesNotMatch(text, /third-word/u);
});

// Call counts of the board writes and of `sync`. The CLI runs in its own process, where a preload answers each
// `gh` call from a board held in a JSON file. The fake runs whatever GraphQL query or mutation it is sent, so
// these tests do not depend on the shape of a query.
const FAKE_GH = `
import cp from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const file = process.env.FAKE_BOARD;
const real = cp.execFileSync;
const OPTIONS = {
  status: ['Backlog', 'Ready', 'In progress', 'In review', 'Done'],
  planned: ['Opus', 'Sonnet', 'Haiku', 'Human', 'Parent'],
};
const NAMES = { status: 'Status', planned: 'Planned', rounds: 'Rounds', cost: 'Cost' };
let world;

const conn = (nodes) => (args) => ({
  nodes: nodes.slice(0, args.first ?? nodes.length),
  totalCount: nodes.length,
  pageInfo: { hasNextPage: false, endCursor: null },
});
const field = (key) => ({
  is: ['ProjectV2FieldCommon', OPTIONS[key] ? 'ProjectV2SingleSelectField' : 'ProjectV2Field'],
  id: 'F_' + key,
  name: NAMES[key],
});
function valueOf(n, key) {
  const v = world.issues[n][key];
  if (v === null || v === undefined) return null;
  return OPTIONS[key]
    ? { is: ['ProjectV2ItemFieldSingleSelectValue'], name: v, optionId: 'o_' + v, field: field(key) }
    : { is: ['ProjectV2ItemFieldNumberValue'], number: v, field: field(key) };
}
const item = (n) => ({
  is: ['ProjectV2Item'],
  id: 'IT_' + n,
  project: { is: ['ProjectV2'], id: 'P1', number: 1 },
  fieldValues: (args) => conn(Object.keys(NAMES).map((k) => valueOf(n, k)).filter(Boolean))(args),
  fieldValueByName: ({ name }) => valueOf(n, Object.keys(NAMES).find((k) => NAMES[k] === name)),
  content: () => issue(n),
});
function issue(n) {
  const is = world.issues[n];
  if (!is) return null;
  const blocking = Object.keys(world.issues).filter((k) => world.issues[k].blockers?.includes(n)).map(Number);
  const parent = Object.keys(world.issues).find((k) => world.issues[k].children?.includes(n));
  const list = (ns) => (args) => conn(ns.map(issue))(args);
  return {
    is: ['Issue'],
    id: 'I_' + n,
    number: n,
    state: is.state ?? 'OPEN',
    title: 'Ticket ' + n,
    body: '',
    updatedAt: '2026-01-01T00:00:00Z',
    url: 'https://github.com/o/r/issues/' + n,
    repository: { nameWithOwner: 'o/r' },
    labels: conn([]),
    parent: () => (parent ? issue(Number(parent)) : null),
    projectItems: conn([item(n)]),
    blockedBy: list(is.blockers ?? []),
    blocking: list(blocking),
    subIssues: list(is.children ?? []),
  };
}

function write(itemId, fieldId, value) {
  const n = Number(itemId.slice(3));
  const key = fieldId.slice(2);
  if (!world.stuck) {
    world.issues[n][key] = OPTIONS[key] ? value.singleSelectOptionId.slice(2) : Number(value.number);
  }
  return n;
}

const ROOTS = {
  query: {
    repository: () => ({ is: ['Repository'], issue: ({ number }) => issue(Number(number)) }),
    node: ({ id }) => (id.startsWith('IT_') ? item(Number(id.slice(3))) : issue(Number(id.slice(2)))),
  },
  mutation: {
    updateProjectV2ItemFieldValue: ({ input }) => {
      const n = write(input.itemId, input.fieldId, input.value);
      return { clientMutationId: null, projectV2Item: item(n) };
    },
  },
};

function parse(text) {
  const tokens = (text.match(/#[^\\n]*|"(?:\\\\.|[^"\\\\])*"|\\.\\.\\.|-?\\d+(?:\\.\\d+)?|\\w+|[^\\s,\\w]/g) ?? []).filter(
    (t) => !t.startsWith('#'),
  );
  let at = 0;
  const next = () => tokens[at++];
  const eat = (t) => (tokens[at] === t ? Boolean(++at) : false);
  const value = () => {
    const t = next();
    if (t === '$') return { variable: next() };
    if (t === '{') {
      const object = {};
      while (!eat('}')) {
        const key = next();
        next();
        object[key] = value();
      }
      return { object };
    }
    if (t === '[') {
      const list = [];
      while (!eat(']')) list.push(value());
      return { list };
    }
    if (t.startsWith('"') || /^-?\\d/.test(t) || ['true', 'false', 'null'].includes(t)) return { literal: JSON.parse(t) };
    return { literal: t };
  };
  const selections = () => {
    const out = [];
    next();
    while (!eat('}')) {
      if (eat('...')) {
        if (eat('on')) out.push({ on: next(), set: selections() });
        else out.push({ spread: next() });
        continue;
      }
      let name = next();
      const alias = name;
      if (eat(':')) name = next();
      const args = {};
      if (eat('(')) {
        while (!eat(')')) {
          const key = next();
          next();
          args[key] = value();
        }
      }
      out.push({ alias, name, args, set: tokens[at] === '{' ? selections() : null });
    }
    return out;
  };
  const doc = { fragments: {} };
  while (at < tokens.length) {
    if (eat('fragment')) {
      const name = next();
      next();
      const on = next();
      doc.fragments[name] = { on, set: selections() };
      continue;
    }
    doc.kind = tokens[at] === 'mutation' ? 'mutation' : 'query';
    while (tokens[at] !== '{') {
      if (next() === '(') while (next() !== ')');
    }
    doc.set = selections();
  }
  return doc;
}

function execute(doc, vars) {
  const resolve = (v) => {
    if ('variable' in v) return vars[v.variable];
    if (v.object) return Object.fromEntries(Object.entries(v.object).map(([k, x]) => [k, resolve(x)]));
    if (v.list) return v.list.map(resolve);
    return v.literal;
  };
  const pick = (source, set, out) => {
    for (const s of set) {
      const part = s.spread ? doc.fragments[s.spread] : s;
      if (part.on) {
        if (source.is?.includes(part.on)) pick(source, part.set, out);
        continue;
      }
      if (s.name === '__typename') {
        out[s.alias] = source.is?.[0];
        continue;
      }
      if (!(s.name in source)) {
        if (source.is?.[0]?.startsWith('ProjectV2ItemField')) continue;
        throw new Error('fake gh: no field ' + s.name);
      }
      const args = Object.fromEntries(Object.entries(s.args).map(([k, v]) => [k, resolve(v)]));
      const got = typeof source[s.name] === 'function' ? source[s.name](args) : source[s.name];
      const shape = (x) => (x === null || !s.set ? x : pick(x, s.set, {}));
      out[s.alias] = Array.isArray(got) ? got.map(shape) : shape(got);
    }
    return out;
  };
  return pick(ROOTS[doc.kind], doc.set, {});
}

function graphql(args) {
  const vars = {};
  let query = '';
  for (let i = 2; i < args.length; i += 2) {
    const typed = args[i] === '-F' || args[i] === '--field';
    if (!typed && args[i] !== '-f' && args[i] !== '--raw-field') throw new Error('fake gh: no flag ' + args[i]);
    const eq = args[i + 1].indexOf('=');
    const key = args[i + 1].slice(0, eq);
    let v = args[i + 1].slice(eq + 1);
    if (key === 'query') {
      query = v;
      continue;
    }
    if (typed && /^(-?\\d+|true|false|null)$/.test(v)) v = JSON.parse(v);
    const path = key.split(/[[\\]]+/).filter(Boolean);
    const last = path.pop();
    path.reduce((o, k) => (o[k] ??= {}), vars)[last] = v;
  }
  const doc = parse(query);
  return { write: doc.kind === 'mutation', out: JSON.stringify({ data: execute(doc, vars) }) };
}

function itemEdit(args) {
  const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const value = { singleSelectOptionId: flag('--single-select-option-id'), number: flag('--number') };
  const n = write(flag('--id'), flag('--field-id'), value);
  return { write: true, out: JSON.stringify({ id: 'IT_' + n }) };
}

cp.execFileSync = (cmd, args, opts) => {
  if (cmd !== 'gh') return real(cmd, args, opts);
  world = JSON.parse(readFileSync(file, 'utf8'));
  let answer;
  if (args[0] === 'api' && args[1] === 'graphql') answer = graphql(args);
  else if (args[0] === 'project' && args[1] === 'item-edit') answer = itemEdit(args);
  else throw new Error('fake gh: no command ' + args.slice(0, 2).join(' '));
  world.calls.push(answer.write ? 'write' : 'read');
  writeFileSync(file, JSON.stringify(world));
  return answer.out;
};
syncBuiltinESMExports();
`;

const CLI = path.join(import.meta.dirname, 'board.mjs');
const selectField = (key, names) => ({ id: `F_${key}`, options: Object.fromEntries(names.map((n) => [n, `o_${n}`])) });

/** Runs `board.mjs <argv>` on a board of `issues`. Gives the exit, the output, the gh calls and the issues after. */
function board(argv, issues, { stuck = false } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'board-calls-'));
  sandboxes.push(root);
  execFileSync('git', ['init', '-q'], { cwd: root, windowsHide: true });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const fields = {
    status: selectField('status', STATUSES),
    planned: selectField('planned', PLANNED),
    rounds: { id: 'F_rounds' },
    cost: { id: 'F_cost' },
  };
  const config = { owner: 'o', number: 1, repo: 'o/r', projectId: 'P1', fields };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  const state = path.join(root, 'world.json');
  writeFileSync(state, JSON.stringify({ issues, stuck, calls: [] }));
  const preload = path.join(root, 'fake-gh.mjs');
  writeFileSync(preload, FAKE_GH);
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, CLI, ...argv], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, FAKE_BOARD: state },
    windowsHide: true,
  });
  const { calls, issues: left } = JSON.parse(readFileSync(state, 'utf8'));
  return { code: run.status, out: run.stdout, err: run.stderr, calls, issues: left };
}

const ticket = (over = {}) => ({ state: 'OPEN', status: 'Backlog', planned: 'Sonnet', ...over });

const CHANGES = [
  { command: 'status', value: 'In progress', key: 'status', want: 'In progress' },
  { command: 'planned', value: 'Opus', key: 'planned', want: 'Opus' },
  { command: 'rounds', value: '3', key: 'rounds', want: 3 },
  { command: 'cost', value: '1.25', key: 'cost', want: 1.25 },
];

for (const { command, value, key, want } of CHANGES) {
  void test(`a ${command} change reads the item once and writes it, in 2 gh calls`, () => {
    const run = board([command, '5', value], { 5: ticket() });
    assert.equal(run.code, 0, run.err);
    assert.deepEqual(run.calls, ['read', 'write']);
    assert.equal(run.issues[5][key], want);
  });

  void test(`a ${command} write that does not stick fails, with no second read`, () => {
    const run = board([command, '5', value], { 5: ticket({ rounds: 1, cost: 0.5 }) }, { stuck: true });
    assert.notEqual(run.code, 0);
    assert.match(run.err, /#5/u);
    assert.deepEqual(run.calls, ['read', 'write']);
  });
}

/** A parent #1 in `status` with `count` children #101.., each made by `child(i)`. */
function family(count, child, status) {
  const children = Array.from({ length: count }, (_, i) => 101 + i);
  const issues = { 1: ticket({ status, planned: 'Parent', children }) };
  for (const [i, n] of children.entries()) {
    issues[n] = child(i);
  }
  return issues;
}

for (const count of [3, 30, 100]) {
  void test(`sync of ${count} children that need no move makes 1 gh call`, () => {
    const run = board(
      ['sync', '1'],
      family(count, () => ticket({ status: 'Ready' }), 'Ready'),
    );
    assert.equal(run.code, 0, run.err);
    assert.deepEqual(run.calls, ['read']);
  });
}

for (const count of [3, 30]) {
  void test(`sync that moves ${count} children and the parent reads once`, () => {
    const run = board(
      ['sync', '1'],
      family(count, () => ticket(), 'Backlog'),
    );
    assert.equal(run.code, 0, run.err);
    assert.equal(run.calls.filter((c) => c === 'read').length, 1);
    assert.equal(run.calls.filter((c) => c === 'write').length, count + 1);
    assert.deepEqual([...new Set(Object.values(run.issues).map((i) => i.status))], ['Ready']);
  });
}

/** One child of each kind: closed, in flight, held, blocked by #101's open neighbour, and free. */
const mixed = () => {
  const kinds = [
    ticket({ state: 'CLOSED', status: 'In review' }),
    ticket({ status: 'In progress' }),
    ticket({ status: 'Ready', planned: 'Human' }),
    ticket({ status: 'Ready', blockers: [102] }),
    ticket({ status: 'Backlog', blockers: [101] }),
  ];
  return family(kinds.length, (i) => kinds[i], 'Ready');
};

void test('sync still moves each child by its state and blockers, from one read', () => {
  const run = board(['sync', '1'], mixed());
  assert.equal(run.code, 0, run.err);
  assert.equal(run.calls.filter((c) => c === 'read').length, 1);
  const statuses = [101, 102, 103, 104, 105, 1].map((n) => run.issues[n].status);
  assert.deepEqual(statuses, ['Done', 'In progress', 'Backlog', 'Backlog', 'Ready', 'In progress']);
  assert.match(run.out, /^blocked: 104<-102$/mu);
  assert.match(run.out, /^held: 103$/mu);
  assert.match(run.out, /^ready: 105$/mu);
});

void test('a dry sync makes 1 gh call and writes nothing', () => {
  const run = board(['sync', '1', '--dry'], mixed());
  assert.equal(run.code, 0, run.err);
  assert.deepEqual(run.calls, ['read']);
  assert.match(run.out, /would move #101 In review -> Done/u);
});

// ---- archive: finished board items move to the history file ----

const DAY = 24 * 3600e3;
const T0 = Date.now();
/** A clock that reads as a Date, a number and a `() => ms` alike. */
const clock = Object.assign(() => T0, { getTime: () => T0, valueOf: () => T0 });
const ago = (days) => new Date(T0 - days * DAY).toISOString();
const SHA = '9f3c2b1a7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b';
const ARCHIVE_CFG = {
  repo: 'o/r',
  o: 'o',
  r: 'r',
  owner: 'o',
  number: 5,
  projectId: 'PVT_1',
  fields: {
    status: { id: 'F_STATUS', options: Object.fromEntries(STATUSES.map((s, i) => [s, `s${i}`])) },
    planned: { id: 'F_PLANNED', options: Object.fromEntries(PLANNED.map((s, i) => [s, `p${i}`])) },
    rounds: { id: 'F_ROUNDS' },
    cost: { id: 'F_COST' },
  },
};

/** A fake issue: `closed` is days ago, or null for open. */
function issue(n, { title = `Ticket ${n}`, closed = null, parent = null, kids = [], planned = 'Sonnet' } = {}) {
  return { n, title, closed, parent, kids, planned, rounds: (n % 3) + 1, cost: (n % 7) + 0.25 };
}

/**
 * The fake board: finished parent 300 with closed children 301, 302 (302's closing comment names the squash);
 * recent parent 310 with 311; open parent 320 with closed 321 and open 322; open loose 330.
 */
function fakeIssues() {
  const list = [
    issue(300, { closed: 30, kids: [301, 302], planned: 'Parent' }),
    issue(301, { closed: 20, parent: 300, planned: 'Opus' }),
    issue(302, { closed: 25, parent: 300, planned: 'Haiku' }),
    issue(310, { closed: 2, kids: [311], planned: 'Parent' }),
    issue(311, { closed: 3, parent: 310 }),
    issue(320, { kids: [321, 322], planned: 'Parent' }),
    issue(321, { closed: 30, parent: 320 }),
    issue(322, { parent: 320 }),
    issue(330, {}),
  ];
  return new Map(list.map((i) => [i.n, i]));
}

const stateOf = (i) => (i?.closed == null ? 'OPEN' : 'CLOSED');
const closedOf = (i) => (i?.closed == null ? null : ago(i.closed));
const commentsOf = (i) =>
  i.n === 302 && i.closed != null
    ? [{ body: `Squashed as ${SHA} on \`parent/300\` after 3 round(s), API cost $2.25.`, createdAt: closedOf(i) }]
    : [];

function contentOf(i, issues) {
  const p = i.parent ? issues.get(i.parent) : null;
  const kids = i.kids.map((k) => issues.get(k));
  return {
    __typename: 'Issue',
    id: `ISSUE_${i.n}`,
    number: i.n,
    title: i.title,
    body: '',
    state: stateOf(i),
    closed: i.closed != null,
    closedAt: closedOf(i),
    updatedAt: closedOf(i) ?? ago(0),
    url: `https://github.com/o/r/issues/${i.n}`,
    repository: { nameWithOwner: 'o/r' },
    parent: p ? { number: p.n, title: p.title, state: stateOf(p), closedAt: closedOf(p) } : null,
    subIssues: {
      totalCount: kids.length,
      nodes: kids.map((k) => ({ number: k.n, state: stateOf(k), closedAt: closedOf(k) })),
    },
    subIssuesSummary: { total: kids.length, completed: kids.filter((k) => k.closed != null).length },
    blockedBy: { nodes: [] },
    labels: { nodes: [] },
    comments: { totalCount: commentsOf(i).length, nodes: commentsOf(i) },
  };
}

function itemNode(i, issues) {
  return {
    id: `ITEM_${i.n}`,
    type: 'ISSUE',
    fieldValues: {
      nodes: [
        { name: i.closed != null ? 'Done' : 'Ready', field: { id: 'F_STATUS' } },
        { name: i.planned, field: { id: 'F_PLANNED' } },
        { number: i.rounds, field: { id: 'F_ROUNDS' } },
        { number: i.cost, field: { id: 'F_COST' } },
      ],
    },
    content: contentOf(i, issues),
  };
}

/** A fake gh over the board: `onBoard` holds the issue numbers still on the project; `failDelete` the ones whose delete fails. */
function fakeGh({ failDelete = new Set() } = {}) {
  const issues = fakeIssues();
  const onBoard = new Set(issues.keys());
  const calls = [];
  const deletes = [];
  const nodes = () => [...onBoard].map((n) => itemNode(issues.get(n), issues));
  const page = () => ({ totalCount: onBoard.size, pageInfo: { hasNextPage: false, endCursor: null }, nodes: nodes() });
  const deleted = (text) => [...onBoard].find((n) => new RegExp(`\\bITEM_${n}\\b`).test(text));
  const exec = (args) => {
    calls.push(args);
    const text = args.join(' ');
    if (/deleteProjectV2Item|item-delete/.test(text)) {
      const n = deleted(text);
      if (n == null) {
        throw new Error(`fake gh: delete of an unknown item: ${text}`);
      }
      if (failDelete.has(n)) {
        throw failure('gh: Something went wrong (HTTP 502)');
      }
      onBoard.delete(n);
      deletes.push(n);
      return JSON.stringify({ data: { deleteProjectV2Item: { deletedItemId: `ITEM_${n}` } } });
    }
    if (args[0] === 'project' && args.includes('item-list')) {
      return JSON.stringify({
        items: nodes().map((x) => ({ id: x.id, content: { number: x.content.number, type: 'Issue' } })),
        totalCount: onBoard.size,
      });
    }
    if (args[0] === 'issue' && args[1] === 'view') {
      const i = issues.get(Number(args[2]));
      const c = contentOf(i, issues);
      return JSON.stringify({ ...c, comments: c.comments.nodes });
    }
    const rest = /issues\/(\d+)\/comments/.exec(text);
    if (rest) {
      return JSON.stringify(commentsOf(issues.get(Number(rest[1]))));
    }
    if (args[0] === 'api' && args[1] === 'graphql') {
      const nArg = args.find((a) => /^n=\d+$/.test(a));
      if (nArg && /repository\s*\(/.test(text)) {
        const i = issues.get(Number(nArg.slice(2)));
        const c = i ? contentOf(i, issues) : null;
        const withItem = c && { ...c, projectItems: { nodes: [{ ...itemNode(i, issues), project: { id: 'PVT_1' } }] } };
        return JSON.stringify({ data: { repository: { issue: withItem } } });
      }
      const items = page();
      return JSON.stringify({
        data: {
          node: { id: 'PVT_1', items },
          user: { projectV2: { id: 'PVT_1', items } },
          organization: { projectV2: { id: 'PVT_1', items } },
        },
      });
    }
    throw new Error(`fake gh: unexpected call: ${text}`);
  };
  return { exec, calls, deletes, board: onBoard };
}

const historyDir = mkdtempSync(path.join(tmpdir(), 'board-archive-'));
after(() => rmSync(historyDir, { recursive: true, force: true }));
let historyCount = 0;
const historyFile = () => path.join(historyDir, `history-${historyCount++}.jsonl`);
const linesOf = (file) => {
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
};
/** The issue number of a history line, whatever its key. */
const numberOf = (line) => line.number ?? line.n ?? line.issue;
const linesFor = (file, n) => linesOf(file).filter((l) => numberOf(l) === n);
const quiet = (fn) => {
  const out = [];
  const keep = { log: console.log, error: console.error, warn: console.warn };
  console.log = (...a) => out.push(a.join(' '));
  console.error = console.log;
  console.warn = console.log;
  try {
    return { result: fn(), out: out.join('\n') };
  } finally {
    Object.assign(console, keep);
  }
};
const archiveOf = (fake, file, extra = {}) =>
  quiet(() => github.archive(ARCHIVE_CFG, { dry: false, before: 14, exec: fake.exec, now: clock, file, ...extra }));

void test('archive --dry lists the finished items and changes neither the board nor the history file', () => {
  const fake = fakeGh();
  const file = historyFile();
  writeFileSync(file, '');
  const { result, out } = archiveOf(fake, file, { dry: true });
  const shown = `${out}\n${JSON.stringify(result ?? '')}`;
  for (const n of [300, 301, 302]) {
    assert.match(shown, new RegExp(`\\b${n}\\b`), `dry run names finished #${n}`);
  }
  for (const n of [310, 311, 320, 321, 322, 330]) {
    assert.doesNotMatch(shown, new RegExp(`\\b${n}\\b`), `dry run leaves out #${n}`);
  }
  assert.equal(readFileSync(file, 'utf8'), '');
  assert.deepEqual(fake.deletes, []);
  assert.equal(fake.calls.filter((c) => /deleteProjectV2Item|item-delete|mutation/.test(c.join(' '))).length, 0);
  assert.equal(fake.board.size, 9);
});

void test('archive writes one line per finished item with its board fields, then deletes it from the project', () => {
  const fake = fakeGh();
  const file = historyFile();
  archiveOf(fake, file);
  assert.deepEqual(
    linesOf(file)
      .map(numberOf)
      .toSorted((a, b) => a - b),
    [300, 301, 302],
  );
  assert.deepEqual(
    fake.deletes.toSorted((a, b) => a - b),
    [300, 301, 302],
  );
  const issues = fakeIssues();
  for (const n of [300, 301, 302]) {
    const [line] = linesFor(file, n);
    const i = issues.get(n);
    const text = JSON.stringify(line);
    const values = Object.values(line);
    assert.ok(text.includes(i.title), `#${n} line has its title`);
    assert.ok(text.includes(i.planned), `#${n} line has its planned model`);
    assert.ok(text.includes('Done'), `#${n} line has its status`);
    assert.ok(values.includes(i.rounds), `#${n} line has its rounds`);
    assert.ok(values.includes(i.cost), `#${n} line has its cost`);
    assert.ok(text.includes(closedOf(i).slice(0, 10)), `#${n} line has its closed date`);
    if (i.parent) {
      assert.ok(values.includes(i.parent) || text.includes(`"${i.parent}"`), `#${n} line has its parent`);
    }
  }
  assert.ok(
    JSON.stringify(linesFor(file, 302)[0]).includes(SHA.slice(0, 7)),
    'the squash commit of the closing comment',
  );
});

void test('archive keeps open tickets, Done tickets of an open parent and recently closed items on the board', () => {
  const fake = fakeGh();
  const file = historyFile();
  archiveOf(fake, file);
  for (const n of [310, 311, 320, 321, 322, 330]) {
    assert.ok(fake.board.has(n), `#${n} stays on the board`);
    assert.deepEqual(linesFor(file, n), [], `#${n} is not in the history`);
  }
});

void test('a shorter --before archives the recently closed parent too', () => {
  const fake = fakeGh();
  const file = historyFile();
  archiveOf(fake, file, { before: 1 });
  assert.deepEqual(
    fake.deletes.toSorted((a, b) => a - b),
    [300, 301, 302, 310, 311],
  );
});

void test('an item already in the history file is not written twice', () => {
  const file = historyFile();
  archiveOf(fakeGh(), file);
  const first = linesOf(file).length;
  // A board that still holds the items, as after a lost delete: the rerun writes no second line.
  const fake = fakeGh();
  archiveOf(fake, file);
  assert.equal(linesOf(file).length, first);
  for (const n of [300, 301, 302]) {
    assert.equal(linesFor(file, n).length, 1, `#${n} once`);
  }
  assert.deepEqual(
    fake.deletes.toSorted((a, b) => a - b),
    [300, 301, 302],
  );
});

void test('a failed delete keeps the line and the item for the next run, with no duplicate line', () => {
  const file = historyFile();
  const failing = fakeGh({ failDelete: new Set([301]) });
  try {
    archiveOf(failing, file);
  } catch {
    // A failed delete may throw; the line and the board are what count.
  }
  assert.equal(linesFor(file, 301).length, 1, 'the line of the failed delete stays');
  assert.ok(failing.board.has(301), 'the item stays on the board');
  const next = fakeGh();
  next.board.delete(300);
  next.board.delete(302);
  archiveOf(next, file);
  assert.deepEqual(next.deletes, [301]);
  assert.equal(linesFor(file, 301).length, 1, 'no duplicate line on the next run');
});

// ---- Insights totals and the Board size check over the fake board ----

/** A repo root with the board config of the fake board; `health` goes into the config. */
function boardRoot(health) {
  const root = mkdtempSync(path.join(historyDir, 'root-'));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const { o: _o, r: _r, ...cfg } = ARCHIVE_CFG;
  writeFileSync(github.configPath(root), JSON.stringify({ ...cfg, ...(health && { health }) }));
  return root;
}

/** The rounds and cost totals the Insights view reads of the repo `root` over the fake board. */
async function insightsTotals(root, fake) {
  const output = async (_file, args) => (args[0] === 'pr' ? '[]' : fake.exec(args));
  const boards = await readFeatures(root, { output, git: async () => '', base: 'main', now: () => T0 });
  return boardTotals(boards);
}

void test('Insights shows the same rounds and cost totals before and after an archive', async () => {
  const before = await insightsTotals(boardRoot(), fakeGh());
  assert.ok(before.rounds > 0 && before.cost > 0, 'the fake board has rounds and cost');

  const root = boardRoot();
  const fake = fakeGh();
  archiveOf(fake, historyPath(root));
  assert.ok(!fake.board.has(301) && !fake.board.has(302), 'the archive moved the finished children');
  const afterArchive = await insightsTotals(root, fake);
  assert.deepEqual(afterArchive, before);
});

/** The Board size check of a fake board with the item limit `limit`. */
function boardSize(limit) {
  const check = trackerChecks.find((c) => c.title === 'Board size');
  assert.ok(check, 'a tracker check titled "Board size"');
  const fake = fakeGh();
  const size = check.run(boardRoot({ boardItemLimit: limit }), { exec: (_cmd, args) => fake.exec(args), now: clock });
  assert.deepEqual(fake.deletes, [], 'the check deletes nothing');
  return size;
}

void test('the Board size check shows the count, the limit and the archivable count, and warns past 80%', () => {
  const full = boardSize(10);
  assert.equal(full.status, 'warn', '9 of 10 items is past 80%');
  assert.match(full.detail, /\b9\b/u, 'the item count');
  assert.match(full.detail, /\b10\b/u, 'the limit');
  assert.match(full.detail, /\b3\b/u, 'the 3 finished items');
  assert.match(JSON.stringify(full.fix), /board\.mjs\W+archive/u, 'the archive command as the fix');

  const roomy = boardSize(100);
  assert.equal(roomy.status, 'pass', '9 of 100 items');
  assert.match(roomy.detail, /\b100\b/u);
});
