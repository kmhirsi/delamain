import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { swarmExec } from './webui-control.mjs';
import { readFeatures } from '../model/webui-github.mjs';
import { featuresModel } from '../model/webui-features.mjs';
import { targetWarning } from '../v2/shell/status.mjs';

const url = (n) => `https://github.com/o/r/pull/${n}`;

/** A pull request of `parent/<parent>`, as `gh` knows it. */
const pull = (number, parent, state, baseRefName, headRefOid = `head${number}`) => ({
  number,
  url: url(number),
  state,
  headRefName: `parent/${parent}`,
  baseRefName,
  headRefOid,
});

/** One child of each parent, as the project query answers. */
const itemsOf = (parents) =>
  Object.entries(parents).map(([n, state]) => ({
    fieldValues: { nodes: [] },
    content: {
      number: Number(n) + 1,
      title: `Child of ${n}`,
      state,
      closedAt: null,
      repository: { nameWithOwner: 'o/r' },
      parent: { number: Number(n), title: `Parent ${n}`, state, closedAt: null },
      subIssues: { totalCount: 0 },
      blockedBy: { nodes: [] },
    },
  }));

function tempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'webui-target-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  const config = { repo: 'o/r', projectId: 'P1', fields: {} };
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify(config));
  return root;
}

const failure = (code) => Object.assign(new Error(`exit ${code}`), { code });

/**
 * Fake `gh` and `git`. `onBase` are the commits the default branch holds; `absent` are the commits that are
 * not in the local clone. `gh pr list` answers only the fields it is asked for.
 */
function fakes({ parents, prs, base = 'origin/main', onBase = [], absent = [] }) {
  const output = async (file, args) => {
    if (file === 'gh' && args[0] === 'api') {
      const items = { pageInfo: { hasNextPage: false, endCursor: null }, nodes: itemsOf(parents) };
      return JSON.stringify({ data: { node: { items } } });
    }
    if (file === 'gh' && args[0] === 'pr' && args[1] === 'list') {
      const fields = args[args.indexOf('--json') + 1].split(',');
      return JSON.stringify(prs.map((p) => Object.fromEntries(fields.map((f) => [f, p[f]]))));
    }
    const at = args.indexOf('--is-ancestor');
    if (file === 'git' && args.includes('merge-base') && at !== -1) {
      const [commit, target] = args.slice(at + 1);
      assert.equal(target, base, 'the ancestor check is against the default branch');
      if (absent.includes(commit)) {
        throw failure(128);
      }
      if (!onBase.includes(commit)) {
        throw failure(1);
      }
      return '';
    }
    throw new Error(`unexpected command: ${file} ${args.join(' ')}`);
  };
  // As the real `git`: '' for a program that fails.
  const git = async (cwd, ...args) => (args[0] === 'rev-list' ? '0\n' : output('git', args).catch(() => ''));
  return { output, git, base };
}

/** The warning of each parent, by number. */
async function warnings(t, world) {
  const boards = await readFeatures(tempRoot(t), fakes(world));
  return Object.fromEntries(boards.filter((b) => b.parent).map((b) => [b.parent.n, b.parent.warning]));
}

const warningOf = (pr, target, expected = 'main') => ({ pr, url: url(pr), target, expected });

test('an open parent PR with another target warns, naming the PR and the target', async (t) => {
  const found = await warnings(t, { parents: { 10: 'OPEN' }, prs: [pull(90, 10, 'OPEN', 'parent/5')] });
  assert.deepEqual(found[10], warningOf(90, 'parent/5'));
});

test('a closed parent with an open PR to another target warns too', async (t) => {
  const found = await warnings(t, { parents: { 10: 'CLOSED' }, prs: [pull(90, 10, 'OPEN', 'develop')] });
  assert.deepEqual(found[10], warningOf(90, 'develop'));
});

test('an open PR with another target warns even when its commits are on the default branch', async (t) => {
  const world = { parents: { 10: 'OPEN' }, prs: [pull(90, 10, 'OPEN', 'develop')], onBase: ['head90'] };
  const found = await warnings(t, world);
  assert.deepEqual(found[10], warningOf(90, 'develop'));
});

test('the expected branch is the default branch without origin/', async (t) => {
  const world = { parents: { 10: 'OPEN' }, prs: [pull(90, 10, 'OPEN', 'main')], base: 'origin/trunk' };
  const found = await warnings(t, world);
  assert.deepEqual(found[10], warningOf(90, 'main', 'trunk'));
});

for (const state of ['OPEN', 'CLOSED']) {
  test(`a merged PR warns while its commits are missing from the default branch (parent ${state})`, async (t) => {
    const found = await warnings(t, { parents: { 10: state }, prs: [pull(90, 10, 'MERGED', 'parent/5')] });
    assert.deepEqual(found[10], warningOf(90, 'parent/5'));
  });

  test(`the warning clears once the commits reach the default branch (parent ${state})`, async (t) => {
    const prs = [pull(90, 10, 'MERGED', 'parent/5')];
    const found = await warnings(t, { parents: { 10: state }, prs, onBase: ['head90'] });
    assert.equal(found[10], null);
  });
}

test('a merged commit that is not present locally counts as missing', async (t) => {
  const prs = [pull(90, 10, 'MERGED', 'parent/5')];
  const found = await warnings(t, { parents: { 10: 'CLOSED' }, prs, absent: ['head90'] });
  assert.deepEqual(found[10], warningOf(90, 'parent/5'));
});

test('a PR to the default branch never warns, open or squash merged', async (t) => {
  const found = await warnings(t, {
    parents: { 10: 'OPEN', 20: 'CLOSED', 30: 'CLOSED' },
    // A squash merge leaves the head commit off the default branch; it can also be gone from the clone.
    prs: [pull(90, 10, 'OPEN', 'main'), pull(91, 20, 'MERGED', 'main'), pull(92, 30, 'MERGED', 'main')],
    absent: ['head92'],
  });
  assert.deepEqual(found, { 10: null, 20: null, 30: null });
});

test('a parent with no PR, or with a PR closed without a merge, does not warn', async (t) => {
  const prs = [pull(90, 20, 'CLOSED', 'develop')];
  const found = await warnings(t, { parents: { 10: 'OPEN', 20: 'OPEN' }, prs });
  assert.deepEqual(found, { 10: null, 20: null });
});

test('only the newest PR of the parent branch counts', async (t) => {
  const found = await warnings(t, {
    parents: { 10: 'OPEN', 20: 'OPEN' },
    prs: [
      pull(95, 10, 'OPEN', 'main'),
      pull(90, 10, 'MERGED', 'develop'),
      pull(96, 20, 'OPEN', 'develop'),
      pull(91, 20, 'MERGED', 'main'),
    ],
  });
  assert.deepEqual(found, { 10: null, 20: warningOf(96, 'develop') });
});

test('the model passes the warning on for features and shipped parents', async (t) => {
  const root = tempRoot(t);
  const tools = fakes({
    parents: { 10: 'OPEN', 20: 'CLOSED' },
    prs: [pull(90, 10, 'OPEN', 'develop'), pull(91, 20, 'MERGED', 'parent/10')],
  });
  const model = featuresModel({ root, boards: await readFeatures(root, tools) });
  assert.deepEqual(model.features.find((f) => f.n === 10)?.warning, warningOf(90, 'develop'));
  assert.deepEqual(model.shipped.find((f) => f.n === 20)?.warning, warningOf(91, 'parent/10'));
});

test('the page text names the PR, its target and the expected branch', () => {
  const warning = warningOf(90, 'parent/5');
  assert.equal(targetWarning({ warning }), 'PR #90 targets parent/5, not main');
  assert.equal(targetWarning({ warning: null }), null);
  assert.equal(targetWarning({}), null);
});

/** The fakes, with a clock to move and a count of the board reads. */
function counted(world) {
  const tools = fakes(world);
  const count = { reads: 0, at: 1_000_000 };
  const output = async (file, args, options) => {
    if (file === 'gh' && args[0] === 'api') {
      count.reads++;
    }
    return tools.output(file, args, options);
  };
  return { count, tools: { ...tools, output, now: () => count.at } };
}

const oneParent = { parents: { 10: 'OPEN' }, prs: [] };

test('two reads of the features within 60 s make one board read', async (t) => {
  const root = tempRoot(t);
  const { count, tools } = counted(oneParent);
  const first = await readFeatures(root, tools);
  count.at += 59_000;
  const second = await readFeatures(root, tools);
  assert.equal(count.reads, 1);
  assert.deepEqual(second, first);
});

test('a read of the features after 60 s reads the board again', async (t) => {
  const root = tempRoot(t);
  const { count, tools } = counted(oneParent);
  await readFeatures(root, tools);
  count.at += 61_000;
  await readFeatures(root, tools);
  assert.equal(count.reads, 2);
});

test('a board write of the Web UI makes the next read within 60 s read the board again', async (t) => {
  const root = tempRoot(t);
  const { count, tools } = counted(oneParent);
  await readFeatures(root, tools);
  // No such status, so `board.mjs` stops before it calls `gh`. A failed write may have written a part.
  const write = await swarmExec(root)(['board.mjs', 'status', '11', 'No such status']);
  assert.notEqual(write.code, 0);
  await readFeatures(root, tools);
  assert.equal(count.reads, 2);
});

test('reads of the features at the same time share one board read', async (t) => {
  const root = tempRoot(t);
  const { count, tools } = counted(oneParent);
  const [first, second] = await Promise.all([readFeatures(root, tools), readFeatures(root, tools)]);
  assert.equal(count.reads, 1);
  assert.deepEqual(second, first);
});
