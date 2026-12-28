import { fakeFetch, FakeEl, find, settle } from '../views/agents/agent-test-dom.mjs';
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileAct, openFileViewer } from './file-viewer.mjs';

FakeEl.prototype.showModal = () => {};

const textView = (over = {}) => ({ path: 'x', size: 20, kind: 'text', text: 'const total = 2;\n', lines: 1, ...over });
const change = { added: 1, removed: 0, hunks: [{ old: 1, new: 1, lines: ['+const total = 2;'] }] };
const tabNames = (dialog) => dialog.querySelectorAll('[data-tab]').map((tab) => tab.textContent);
const editorOf = (dialog) => find(dialog, (el) => el.tagName === 'A' && el.textContent === 'Editor');
const goTo = (hostname) => {
  globalThis.location = { hash: '', hostname };
};

beforeEach(() => goTo('localhost'));

const root = 'C:\\repos\\app';
const file = 'src/orders/total.mjs';

test('on a remote page the file link opens the viewer and has no vscode address', () => {
  const act = fileAct({ root, file, remote: true });
  assert.equal(act.href, undefined);
  assert.equal(typeof act.open, 'string');
  assert.ok(act.open.includes('src/orders/total.mjs'));
  assert.equal(JSON.stringify(act).includes('vscode:'), false);
});

test('on a remote page a file under a Windows root still opens the viewer', () => {
  const act = fileAct({ root: 'D:/work/shop', file: 'docs/notes.md', remote: true });
  assert.equal(JSON.stringify(act).includes('vscode:'), false);
  assert.ok(act.open.includes('docs/notes.md'));
});

test('on a local page the file link is the vscode address of the file', () => {
  const act = fileAct({ root, file, remote: false });
  assert.equal(act.open, undefined);
  assert.equal(typeof act.href, 'string');
  assert.ok(act.href.startsWith('vscode://file/'));
  assert.ok(act.href.endsWith('src/orders/total.mjs'));
});

test('the remote and local answers name the same file', () => {
  const local = fileAct({ root, file, remote: false });
  const remote = fileAct({ root, file, remote: true });
  assert.ok(local.href.includes('total.mjs'));
  assert.ok(remote.open.includes('total.mjs'));
});

test('a changed file with a worktree opens on its changes, and its File tab reads the file of the worktree', async () => {
  const calls = fakeFetch({ 'GET /pet/file': () => textView() });
  const dialog = openFileViewer('src/total.mjs', { change, tab: 'changes', tree: '.claude/worktrees/t5-merge' });
  await settle();
  assert.deepEqual(calls, [{ key: 'GET /pet/file', body: { path: '.claude/worktrees/t5-merge/src/total.mjs' } }]);
  assert.deepEqual(tabNames(dialog), ['File', 'Changes+1']);
  assert.equal(dialog.querySelector('[data-tab="changes"]').getAttribute('aria-pressed'), 'true');
  assert.equal(dialog.querySelector('.fv-stage').hidden, true);
  dialog.querySelector('[data-tab="file"]').fire('click');
  assert.equal(dialog.querySelector('.fv-stage').hidden, false);
  assert.match(dialog.querySelector('.fv-stage').textContent, /const total = 2;/u);
});

test('the head of the viewer shows the path in the repo, not the path of the worktree', async () => {
  fakeFetch({ 'GET /pet/file': () => textView() });
  const dialog = openFileViewer('src/total.mjs', { change, tree: '.claude/worktrees/t5-merge' });
  await settle();
  assert.equal(dialog.getAttribute('aria-label'), 'src/total.mjs');
  assert.equal(dialog.querySelector('.fv-name').textContent, 'total.mjssrc');
  assert.doesNotMatch(dialog.querySelector('.fv-head').textContent, /worktrees/u);
});

test('a changed file with no worktree shows only its changes and reads no file', async () => {
  const calls = fakeFetch({});
  const dialog = openFileViewer('src/total.mjs', { change, tab: 'changes', tree: null });
  await settle();
  assert.deepEqual(calls, []);
  assert.deepEqual(tabNames(dialog), []);
  assert.equal(dialog.querySelector('.fv-stage'), null);
  assert.match(dialog.querySelector('.fv-code').textContent, /const total = 2;/u);
});

test('the File tab says in words that the worktree went away, and reads nothing else', async () => {
  const error = 'The worktree t5-merge is gone, so its version of this file cannot show.';
  const calls = fakeFetch({ 'GET /pet/file': () => ({ status: 404, body: { error } }) });
  const dialog = openFileViewer('src/total.mjs', { change, tree: '.claude/worktrees/t5-merge' });
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(dialog.querySelector('.fv-stage').textContent, error);
});

test('a change with no lines says so', () => {
  const dialog = openFileViewer('logo.png', { change: { added: 0, removed: 0, hunks: [] }, tree: null });
  assert.match(dialog.textContent, /This change has no lines to show\./u);
});

test('a file that the viewer may not read says so in words', async () => {
  const error = 'This file is outside the repo, so it is not shown here.';
  fakeFetch({ 'GET /pet/file': () => ({ status: 403, body: { error } }) });
  const dialog = openFileViewer('../notes.md');
  await settle();
  assert.equal(dialog.querySelector('.fv-stage').textContent, error);
});

test('a file that is cut says that only its first part shows, over the text', async () => {
  fakeFetch({ 'GET /pet/file': () => textView({ cut: true, size: 3 * 1024 * 1024 }) });
  const dialog = openFileViewer('run.jsonl');
  await settle();
  const [said, text] = dialog.querySelector('.fv-stage').children;
  assert.equal(said.textContent, 'Only the first part of this file shows. The whole file is 3.0 MB.');
  assert.match(text.textContent, /const total = 2;/u);
  assert.doesNotMatch(dialog.textContent, /your editor/u);
});

test('a whole file does not say that it is cut', async () => {
  fakeFetch({ 'GET /pet/file': () => textView() });
  const dialog = openFileViewer('src/total.mjs');
  await settle();
  assert.doesNotMatch(dialog.textContent, /first part/u);
});

test('the Editor button shows at the desk and not on a remote page', () => {
  fakeFetch({ 'GET /pet/file': () => textView() });
  const local = openFileViewer('src/total.mjs', { root });
  assert.equal(editorOf(local).getAttribute('href'), 'vscode://file/C:/repos/app/src/total.mjs');
  goTo('studio-pc.example.ts.net');
  const remote = openFileViewer('src/total.mjs', { root });
  assert.equal(editorOf(remote), undefined);
  assert.ok(remote.querySelector('[title="Copy the path"]'));
});

test('in the chat the tab of the changes keeps its words', () => {
  fakeFetch({ 'GET /pet/file': () => textView() });
  assert.deepEqual(tabNames(openFileViewer('src/total.mjs', { change })), ['File', 'Changes in this chat+1']);
});

test('a view can add one act of its own, which closes the file first', () => {
  fakeFetch({ 'GET /pet/file': () => textView() });
  const seen = [];
  const dialog = openFileViewer(file, { more: { name: 'About the file', mark: 'eye', act: () => seen.push('act') } });
  dialog.close = () => seen.push('close');
  find(dialog, (el) => el.tagName === 'BUTTON' && el.textContent === 'About the file').fire('click');
  assert.deepEqual(seen, ['close', 'act']);
  assert.equal(
    find(openFileViewer(file), (el) => el.tagName === 'BUTTON' && el.textContent === 'About the file') ?? null,
    null,
  );
});
