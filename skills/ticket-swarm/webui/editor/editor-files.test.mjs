import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { hashNow, mergeTexts, readForEdit, saveFile, whyReadOnly } from './editor-files.mjs';
import { placeIn, relativeOf } from './editor-paths.mjs';
import { decode, encode, plainOf, withEndsOf } from './editor-text.mjs';

function folder(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'editor-files-'));
  t.after(() => rmSync(base, { recursive: true, force: true, maxRetries: 5 }));
  const root = path.join(base, 'repo');
  mkdirSync(path.join(root, 'src'), { recursive: true });
  mkdirSync(path.join(root, '.git'));
  writeFileSync(path.join(root, '.git', 'config'), '[core]\n');
  writeFileSync(path.join(base, 'secret.txt'), 'secret\n');
  return { base, root };
}

const put = (root, name, bytes) => writeFileSync(path.join(root, name), bytes);
const got = (root, name) => readFileSync(path.join(root, name));
const change = (root, name, edit, options) => {
  const view = readForEdit(root, name);
  return saveFile(root, { path: name, text: edit(plainOf(view.text)), hash: view.hash }, options);
};

const held = () => {
  throw Object.assign(new Error('held'), { code: 'EBUSY' });
};

test('a path that leaves the repo or names git is refused', () => {
  const bad = [
    '../secret.txt',
    'src/../../secret.txt',
    'src/./a.mjs',
    '/etc/passwd',
    'C:/Windows/win.ini',
    'c:win.ini',
    '//server/share/a',
    '\\\\server\\share',
    'src\\a.mjs',
    'src//a.mjs',
    'a\0.mjs',
    '.git/config',
    '.GIT/config',
    '.git./config',
    '.git /config',
    'sub/.git/hooks/pre-commit',
    '.g\u200Cit/config',
    'GIT~1/config',
    '',
    null,
  ];
  for (const file of bad) {
    assert.throws(() => relativeOf(file, { platform: 'win32' }), { name: 'RefusalError' }, String(file));
  }
});

test('Windows names that are devices or streams are refused on Windows only', () => {
  for (const file of ['NUL', 'src/con.txt', 'COM1.log', 'a.txt:hidden', 'a.', 'a ', 'what?.md']) {
    assert.throws(() => relativeOf(file, { platform: 'win32' }), { name: 'RefusalError' }, file);
    assert.equal(relativeOf(file, { platform: 'linux' }), file);
  }
  assert.equal(relativeOf('.gitignore', { platform: 'win32' }), '.gitignore');
  assert.equal(relativeOf('docs/connect.md', { platform: 'win32' }), 'docs/connect.md');
});

test('a link or junction that leads out of the repo is refused, one that stays inside works', (t) => {
  const { base, root } = folder(t);
  mkdirSync(path.join(base, 'away'));
  writeFileSync(path.join(base, 'away', 'a.txt'), 'away\n');
  symlinkSync(path.join(base, 'away'), path.join(root, 'out'), 'junction');
  symlinkSync(path.join(root, '.git'), path.join(root, 'inner'), 'junction');
  symlinkSync(path.join(root, 'src'), path.join(root, 'same'), 'junction');
  put(root, 'src/a.txt', 'one\n');
  assert.throws(() => placeIn(root, 'out/a.txt'), /leads out of the repo/u);
  assert.throws(() => placeIn(root, 'out/new.txt'), /leads out of the repo/u);
  assert.throws(() => placeIn(root, 'inner/config'), /git itself/u);
  assert.equal(placeIn(root, 'same/a.txt').real, 'src/a.txt');
});

test('line ends, the byte order mark, the encoding and the last line are kept', (t) => {
  const { root } = folder(t);
  const cases = {
    'crlf.txt': [Buffer.from('a\r\nb\r\n'), Buffer.from('A\r\nb\r\n')],
    'open.txt': [Buffer.from('a\nb'), Buffer.from('A\nb')],
    'bom.txt': [Buffer.from('\uFEFFa\r\nb'), Buffer.from('\uFEFFA\r\nb')],
    'cr.txt': [Buffer.from('a\rb\r'), Buffer.from('A\rb\r')],
    'mixed.txt': [Buffer.from('a\r\nb\nc\r\nd\n'), Buffer.from('A\r\nb\nc\r\nd\n')],
    'latin.txt': [Buffer.from([0x61, 0x0a, 0xe9, 0x0a]), Buffer.from([0x41, 0x0a, 0xe9, 0x0a])],
    'le.txt': [
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('a\r\né', 'utf16le')]),
      Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('A\r\né', 'utf16le')]),
    ],
    'be.txt': [
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('a\né', 'utf16le').swap16()]),
      Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('A\né', 'utf16le').swap16()]),
    ],
  };
  for (const [name, [before, after]] of Object.entries(cases)) {
    put(root, name, before);
    assert.equal(change(root, name, (text) => text.replace('a', 'A')).saved, true, name);
    assert.deepEqual(got(root, name), after, name);
  }
});

test('mixed line ends stay on their own lines when lines come and go', () => {
  assert.equal(withEndsOf('a\nnew\nb\nc\n', 'a\r\nb\nc\r\n'), 'a\r\nnew\r\nb\nc\r\n');
  assert.equal(withEndsOf('b\nc\n', 'a\r\nb\nc\r\n'), 'b\nc\r\n');
});

test('a letter the encoding of the file lacks is refused rather than lost', (t) => {
  const { root } = folder(t);
  put(root, 'latin.txt', Buffer.from([0xe9, 0x0a]));
  assert.throws(() => change(root, 'latin.txt', (text) => `${text}漢`), { status: 422 });
  assert.deepEqual(got(root, 'latin.txt'), Buffer.from([0xe9, 0x0a]));
  assert.equal(encode(decode(Buffer.from([0x80, 0x81])).text, { encoding: 'windows-1252' }).length, 2);
});

test('a save never overwrites what changed on disk since the file was read', (t) => {
  const { root } = folder(t);
  put(root, 'a.txt', 'one\n');
  const { hash } = readForEdit(root, 'a.txt');
  put(root, 'a.txt', 'two\n');
  const answer = saveFile(root, { path: 'a.txt', text: 'mine\n', hash });
  assert.equal(answer.saved, false);
  assert.equal(answer.text, 'two\n');
  assert.equal(got(root, 'a.txt').toString(), 'two\n');
  assert.equal(saveFile(root, { path: 'a.txt', text: 'mine\n', hash: answer.hash }).saved, true);
  rmSync(path.join(root, 'a.txt'));
  const gone = saveFile(root, { path: 'a.txt', text: 'mine\n', hash });
  assert.deepEqual([gone.saved, gone.gone], [false, true]);
  assert.equal(saveFile(root, { path: 'a.txt', text: 'mine\n', hash, force: true }).saved, true);
  assert.equal(saveFile(root, { path: 'a.txt', text: 'new\n' }).saved, false);
});

test('a file that Windows holds is not saved, says so and leaves nothing behind', (t) => {
  const { root } = folder(t);
  put(root, 'a.txt', 'one\n');
  assert.throws(() => change(root, 'a.txt', () => 'two\n', { rename: held }), { status: 423 });
  assert.equal(got(root, 'a.txt').toString(), 'one\n');
  assert.deepEqual(readdirSync(root).toSorted(), ['.git', 'a.txt', 'src']);
});

test('binary files, pictures and packages are not text to change', (t) => {
  const { root } = folder(t);
  put(root, 'a.bin', Buffer.from([1, 0, 2]));
  put(root, 'a.png', Buffer.from([1, 0, 2]));
  assert.equal(readForEdit(root, 'a.bin').kind, 'binary');
  assert.equal(readForEdit(root, 'a.png').kind, 'picture');
  assert.throws(() => saveFile(root, { path: 'a.bin', text: 'x', hash: hashNow(root, 'a.bin') }), { status: 403 });
  assert.match(whyReadOnly({ path: 'node_modules/x/index.js' }), /installed package/u);
  assert.throws(() => readForEdit(root, 'src'), { status: 404 });
});

test('two versions of a file merge, and only lines both changed are left to choose', async () => {
  const base = 'a\nb\nc\nd\ne\n';
  const clean = await mergeTexts({ base, mine: 'A\nb\nc\nd\ne\n', theirs: 'a\nb\nc\nd\nE\n' });
  assert.deepEqual(clean, { text: 'A\nb\nc\nd\nE\n', conflicts: 0 });
  const both = await mergeTexts({ base, mine: 'A\nb\nc\nd\ne\n', theirs: 'Z\nb\nc\nd\ne\n' });
  assert.equal(both.conflicts, 1);
  assert.match(both.text, /<<<<<<< Yours\nA\n[\s\S]*Z\n>>>>>>> On disk/u);
});
