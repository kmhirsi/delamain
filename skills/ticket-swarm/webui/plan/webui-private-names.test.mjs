import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { privateIn, privateWords } from './webui-private-names.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, stdio: 'pipe', windowsHide: true });

function places(t) {
  const base = mkdtempSync(path.join(tmpdir(), 'delamain-private-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'shop');
  for (const name of ['shop', 'secret-game', 'excalidraw']) {
    mkdirSync(path.join(base, name));
    git(path.join(base, name), 'init', '--quiet');
  }
  mkdirSync(path.join(base, 'notes-folder'));
  writeFileSync(path.join(root, 'README.md'), 'It opens excalidraw files.\n');
  git(root, 'config', 'user.email', 'marta@example.com');
  git(root, 'config', 'user.name', 'Marta');
  git(root, 'add', '.');
  git(root, 'commit', '--quiet', '--no-gpg-sign', '-m', 'one');
  return { root, home: path.join(base, 'Marta') };
}

const found = (root, home, ...texts) =>
  privateIn(
    root,
    texts.map((text, i) => ({ title: `Text ${i + 1}`, text })),
    { home },
  ).map(({ title, name }) => [title, name]);

test('the other repos beside this one, the e-mail and the user are private, but not what the repo names itself', (t) => {
  const { root, home } = places(t);

  assert.deepEqual(found(root, home, '<b>Secret-Game</b>', 'by marta@example.com', 'excalidraw, notes-folder, shop'), [
    ['Text 1', 'secret-game'],
    ['Text 2', 'marta@example.com'],
    ['Text 2', 'Marta'],
  ]);
});

test('only a whole word counts, and an empty text has nothing', (t) => {
  const { root, home } = places(t);

  assert.deepEqual(found(root, home, 'my-secret-game-two and secret-gamers', null), []);
});

test('the words name what is private, why and where', () => {
  assert.equal(
    privateWords([{ title: 'Remote control, off', name: 'secret-game', what: 'another project on this PC' }]),
    'This would publish private names: "secret-game" (another project on this PC) in Remote control, off. Ask for invented names first.',
  );
});
