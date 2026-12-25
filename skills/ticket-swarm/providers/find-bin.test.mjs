import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { onPath } from './find-bin.mjs';
import { removeLater } from '../fixtures/remove-later.mjs';

const WINDOWS = process.platform === 'win32';
const EXE = WINDOWS ? 'claude.exe' : 'claude';

function dirs(t, ...files) {
  const root = mkdtempSync(path.join(tmpdir(), 'find-bin-'));
  t.after(() => removeLater(root));
  return files.map((names, i) => {
    const dir = path.join(root, `d${i}`);
    mkdirSync(dir);
    for (const name of names) {
      writeFileSync(path.join(dir, name), '');
      chmodSync(path.join(dir, name), 0o755);
    }
    return dir;
  });
}

const searched = (list) => ({ env: { PATH: list.join(path.delimiter) } });

void test('the program is found in the directories of PATH, the first one first', (t) => {
  const [none, first, second] = dirs(t, [], [EXE], [EXE]);
  const found = onPath('claude', searched([none, first, second]));
  assert.deepEqual(found, WINDOWS ? [path.join(first, EXE), path.join(second, EXE)] : [path.join(first, EXE)]);
});

void test('a program that is on no directory of PATH, or an empty PATH, is no hit', (t) => {
  const [none] = dirs(t, []);
  assert.deepEqual(onPath('claude', searched([none, path.join(none, 'gone')])), []);
  assert.deepEqual(onPath('claude', { env: {} }), []);
});

void test('a directory with the name of the program is no hit', (t) => {
  const [dir] = dirs(t, []);
  mkdirSync(path.join(dir, EXE));
  assert.deepEqual(onPath('claude', searched([dir])), []);
});

void test('a file that the system cannot start is no hit: an npm shim on Windows, a plain file elsewhere', (t) => {
  const [broken, real] = dirs(t, WINDOWS ? ['claude', 'claude.cmd'] : ['claude'], [EXE]);
  if (!WINDOWS) {
    chmodSync(path.join(broken, EXE), 0o644);
  }
  assert.deepEqual(onPath('claude', searched([broken, real])), [path.join(real, EXE)]);
});
