import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { filesFor, joinItems, ownItems, shellItems, wordAt } from './terminal-complete.mjs';
import { ownLines, terminalHistory } from './terminal-history.mjs';
import { readMark, readTyped } from './terminal-marks.mjs';
import { branchOf, hostFolder } from './terminal-paths.mjs';
import { keysFor, lineAt, nextWord, searchHistory, suggestionFor } from '../v2/views/terminal/terminal-line.mjs';

const at = (paths, text, distro) => hostFolder(text, { paths, distro });
const twoBranches = async () => ({ stdout: 'main\tFirst\nfeat/x\tSecond\n' });
const one = (text) => ({ text, family: 'powershell' });
const b64 = (text) => Buffer.from(text).toString('base64');

function folder(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'terminal-text-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('a mark needs its secret and a known letter', () => {
  assert.deepEqual(readMark('s3;P;/a;b', 's3'), { kind: 'folder', value: '/a;b' });
  assert.equal(readMark('s4;P;/a', 's3'), null);
  assert.equal(readMark(';P;/a', ''), null);
  assert.equal(readMark('s3;Z', 's3'), null);
  assert.deepEqual(readTyped('  12  echo  hi'), { n: 12, text: 'echo  hi' });
});

test('a folder that the terminal names maps to one of this machine, and no other network folder', () => {
  assert.equal(at('native', 'C:\\a\\..\\b'), 'C:\\b');
  assert.equal(at('native', '\\\\evil\\share'), null);
  assert.equal(at('native', '//evil/share'), null);
  assert.equal(at('msys', '/c/Users/me'), 'C:\\Users\\me');
  assert.equal(at('msys', '//evil/share'), null);
  assert.equal(at('wsl', '/mnt/d/x', 'Ubuntu'), 'D:\\x');
  assert.equal(at('wsl', '/home/me', 'Ubuntu'), '\\\\wsl.localhost\\Ubuntu\\home\\me');
  assert.equal(at('wsl', '/../../evil/share', 'Ubuntu'), '\\\\wsl.localhost\\Ubuntu\\evil\\share');
  assert.equal(at('native', 'C:\\a\u0007'), null);
});

test('the branch comes from the HEAD of a repo or of a worktree', (t) => {
  const dir = folder(t);
  mkdirSync(path.join(dir, '.git', 'worktrees', 'w'), { recursive: true });
  mkdirSync(path.join(dir, 'src'));
  mkdirSync(path.join(dir, 'w'));
  writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/feat/a\n');
  writeFileSync(path.join(dir, '.git', 'worktrees', 'w', 'HEAD'), '0123456789abcdef\n');
  writeFileSync(path.join(dir, 'w', '.git'), 'gitdir: ../.git/worktrees/w\n');
  assert.equal(branchOf(path.join(dir, 'src')), 'feat/a');
  assert.equal(branchOf(path.join(dir, 'w')), '01234567');
});

test('the word at the end of a line, after a pipe, in quotes and after a space', () => {
  assert.deepEqual(wordAt('cat x | git ch'), { word: 'ch', before: ['git'], from: 12 });
  assert.deepEqual(wordAt('cd "my fo'), { word: '"my fo', before: ['cd'], from: 3 });
  assert.deepEqual(wordAt('git '), { word: '', before: ['git'], from: 4 });
});

test('Delamain completes git, npm scripts and files by itself', async (t) => {
  const dir = folder(t);
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'node t', build: 'node b' } }));
  mkdirSync(path.join(dir, 'my folder'));
  const words = async (line, exec) =>
    (await ownItems({ line, folder: dir, kind: 'cmd', exec })).items.map(({ text }) => text);
  assert.deepEqual(await words('git swi'), ['switch']);
  assert.deepEqual(await words('npm run t'), ['test']);
  assert.deepEqual(await words('type my'), ['"my folder\\"']);
  assert.deepEqual(await words('cd p'), []);
  assert.deepEqual(await words('git switch f', twoBranches), ['feat/x']);
  assert.deepEqual(filesFor({ word: '\\\\evil\\share\\', folder: dir, native: true }), []);
});

test('what the shell knows joins what Delamain knows, once each', () => {
  const own = { from: 4, length: 2, items: [{ text: 'checkout', kind: 'git' }] };
  const shell = shellItems('git ch', `${b64('ch')};${b64('checkout \ncherry\n')}`);
  assert.deepEqual(
    joinItems(own, shell).items.map(({ text }) => text),
    ['checkout', 'cherry'],
  );
  const flag = shellItems('git log --format=or', `${b64('--format=or')};${b64('oneline\noriginal\n')}`);
  assert.equal(flag.from, 17);
  assert.equal(shellItems('x', `json;${b64('no json')}`), null);
});

test('history keeps no secret and no line that starts with a space, and reads the files of the shells only', (t) => {
  const dir = folder(t);
  const appData = path.join(dir, 'roaming');
  const file = path.join(appData, 'Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt');
  mkdirSync(path.dirname(file), { recursive: true });
  const before = 'git status\r\n$token = "x"\r\nforeach ($a in 1) {`\r\n  $a`\r\n}\r\nnpm test\r\n';
  writeFileSync(file, before);
  const history = terminalHistory(dir, { env: { APPDATA: appData }, userHome: dir });
  const shell = { kind: 'powershell' };
  assert.equal(history.add(one(' hidden')), false);
  assert.equal(history.add(one('curl -H "Authorization: x"')), false);
  assert.equal(history.add(one('git status')), true);
  assert.deepEqual(
    history.recall(shell).map(({ text }) => text),
    ['git status', 'npm test'],
  );
  history.folder();
  history.clear();
  assert.deepEqual(
    history.recall(shell).map(({ text }) => text),
    ['npm test', 'git status'],
  );
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.deepEqual(ownLines('#1700000000\nls\n'), ['ls']);
});

test('a suggestion prefers a command that worked in this folder', () => {
  const items = [
    { text: 'npm run broken', code: 1 },
    { text: 'npm run build', cwd: '/b', code: 0 },
    { text: 'npm run test', cwd: '/a', code: 0 },
  ];
  assert.equal(suggestionFor('npm r', items, '/a'), 'un test');
  assert.equal(suggestionFor('npm r', items, '/c'), 'un build');
  assert.equal(suggestionFor('', items, '/a'), '');
  assert.equal(nextWord(' run build'), ' run');
  assert.equal(nextWord('src/cart/x'), 'src/');
});

test('taking a completion types the rest, or types over a word that differs', () => {
  assert.equal(keysFor('che', 'checkout'), 'ckout');
  assert.equal(keysFor('READ', 'readme'), '\u007F\u007F\u007F\u007Freadme');
});

test('the line at the prompt is read over a wrap, with what is after the cursor', () => {
  const rows = ['$ echo abcd', 'efgh       '];
  const buffer = {
    baseY: 0,
    cursorY: 1,
    cursorX: 2,
    getLine: (y) =>
      rows[y] && { isWrapped: y === 1, translateToString: (trim, from = 0, to = undefined) => rows[y].slice(from, to) },
  };
  assert.deepEqual(lineAt(buffer, { line: 0, x: 2 }), { before: 'echo abcdef', after: 'gh' });
});

test('the search finds words in any order, the best and newest first', () => {
  const items = [{ text: 'git push origin' }, { text: 'npm run git-check' }, { text: 'git status' }];
  assert.deepEqual(
    searchHistory(items, 'origin git').map(({ text }) => text),
    ['git push origin'],
  );
  assert.equal(searchHistory(items, 'git')[2].text, 'npm run git-check');
});
