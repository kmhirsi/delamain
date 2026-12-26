import { buttonOf, fakeFetch, FakeEl, find, settle } from '../agents/agent-test-dom.mjs';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { branchBox, mergeTreeOf } from './branches.mjs';
import { changeOf, changeRows, transcriptRows } from './ticket-folds.mjs';

FakeEl.prototype.showModal = () => {};

const root = 'C:\\repos\\app';
const DIFF = [
  'diff --git a/src/total.mjs b/src/total.mjs',
  'index 111..222 100644',
  '--- a/src/total.mjs',
  '+++ b/src/total.mjs',
  '@@ -1 +1 @@',
  '-export const total = 0;',
  '+export const total = 2;',
].join('\n');
const FILE = { path: 'x', size: 24, kind: 'text', text: 'export const total = 2;\n', lines: 1 };
const boxOf = (...rows) => {
  const box = new FakeEl('div');
  box.append(...rows);
  return box;
};
const goTo = (hostname) => {
  globalThis.location = { hash: '', hostname };
};
const linkIn = (rows) => find(boxOf(...rows), (el) => el.tagName === 'A');
const viewer = () => document.body.children.at(-1);
const vscodeIn = (el) => el.all().filter((one) => one.getAttribute('href')?.startsWith('vscode:'));

beforeEach(() => {
  goTo('studio-pc.example.ts.net');
  document.body.replaceChildren();
});

const body = ['+const total = sum(items);', '-const total = 0;', ' return total;', '+export default total;'];
const lines = ['@@ -1,2 +1,3 @@', ...body];

test('changeOf counts the added and removed lines of a file', () => {
  const change = changeOf({ added: 2, removed: 1, lines });
  assert.equal(change.added, 2);
  assert.equal(change.removed, 1);
});

test('changeOf keeps every changed line in the hunks, in order', () => {
  const change = changeOf({ added: 2, removed: 1, lines });
  const kept = change.hunks.flatMap((hunk) => hunk.lines);
  assert.deepEqual(kept, body);
});

test('changeOf gives each hunk numbered old and new starts', () => {
  const change = changeOf({ added: 2, removed: 1, lines });
  assert.equal(change.hunks.length, 1);
  const [hunk] = change.hunks;
  assert.equal(hunk.old, 1);
  assert.equal(hunk.new, 1);
  assert.deepEqual(hunk.lines, body);
});

test('changeOf of a file with no changed lines has no added or removed count', () => {
  const change = changeOf({ added: 0, removed: 0, lines: [] });
  assert.equal(change.added, 0);
  assert.equal(change.removed, 0);
  assert.deepEqual(
    change.hunks.flatMap((hunk) => hunk.lines),
    [],
  );
});

test('the worktree a ticket is merged in is found by the number of the ticket', () => {
  const model = { run: { worktrees: [{ name: 't5-coder' }, { name: 't15-merge' }, { name: 't5-merge' }] } };
  assert.equal(mergeTreeOf(5, model), '.claude/worktrees/t5-merge');
  assert.equal(mergeTreeOf(1, model), null);
  assert.equal(mergeTreeOf(5, {}), null);
});

test('on a remote page Open of a changed file reads the file of the worktree of the ticket', async () => {
  const calls = fakeFetch({ 'GET /pet/file': () => FILE });
  const rows = boxOf(...changeRows({ diff: { text: DIFF } }, { root, tree: '.claude/worktrees/t5-merge' }));
  buttonOf(rows, 'Open').fire('click');
  await settle();
  assert.deepEqual(
    calls.map((call) => call.body.path),
    ['.claude/worktrees/t5-merge/src/total.mjs'],
  );
  assert.equal(viewer().querySelector('[data-tab="changes"]').getAttribute('aria-pressed'), 'true');
  assert.equal(viewer().getAttribute('aria-label'), 'src/total.mjs');
});

test('on a remote page a changed file with no worktree has no File tab and reads nothing', async () => {
  const calls = fakeFetch({});
  const rows = boxOf(...changeRows({ diff: { text: DIFF } }, { root }));
  buttonOf(rows, 'Open').fire('click');
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(viewer().querySelector('[data-tab]'), null);
  assert.match(viewer().textContent, /export const total = 2;/u);
});

test('at the desk the changes have no Open', () => {
  goTo('localhost');
  const rows = boxOf(...changeRows({ diff: { text: DIFF } }, { root, tree: '.claude/worktrees/t5-merge' }));
  assert.equal(buttonOf(rows, 'Open'), undefined);
});

test('a transcript opens in the viewer on a remote page and in VS Code at the desk', async () => {
  const path = '.claude/swarm/p1/5-coder.jsonl';
  const transcripts = [{ round: 1, role: 'coder', path }];
  const calls = fakeFetch({ 'GET /pet/file': () => FILE });
  const away = linkIn(transcriptRows({ transcripts }, { root }));
  assert.equal(away.getAttribute('href'), '#');
  away.fire('click');
  await settle();
  assert.deepEqual(
    calls.map((call) => call.body.path),
    [path],
  );
  assert.equal(viewer().getAttribute('aria-label'), path);
  goTo('localhost');
  assert.equal(
    linkIn(transcriptRows({ transcripts }, { root })).getAttribute('href'),
    `vscode://file/C:/repos/app/${path}`,
  );
});

test('a worktree has Copy on a remote page and Open in VS Code at the desk', () => {
  const worktrees = [{ name: 't5-merge', branch: 'ticket/5', added: 1, deleted: 0, dirtyFiles: 0 }];
  const away = branchBox(worktrees, { root });
  assert.deepEqual(vscodeIn(away), []);
  assert.ok(away.querySelector('[title="Copy the path"]'));
  assert.match(away.textContent, /\.claude\/worktrees\/t5-merge/u);
  goTo('localhost');
  const [link] = vscodeIn(branchBox(worktrees, { root }));
  assert.equal(link.textContent, 'Open in VS Code');
  assert.equal(link.getAttribute('href'), 'vscode://file/C:/repos/app/.claude/worktrees/t5-merge');
});
