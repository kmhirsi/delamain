import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setImmediate as turn } from 'node:timers/promises';
import { architectureOf } from './architecture.mjs';
import { filesOnDisk } from './file-reader.mjs';

const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
const exec = (cmd, args, options) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: ENV, ...options });

const errorOf = (code) => Object.assign(new Error(code), { code });

function folderOf(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), 'file-reader-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
  return root;
}

function repoOf(t, files) {
  const root = folderOf(t, files);
  const git = (...args) => exec('git', ['-C', root, '-c', 'core.autocrlf=false', ...args]);
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  git('commit', '-q', '--no-verify', '-m', 'the repo');
  return { root, sha: git('rev-parse', 'HEAD').trim() };
}

void test('a repo with more files than may be open at once is read whole', async () => {
  const [names, limit] = [Array.from({ length: 3000 }, (_, at) => `f${at}`), 300];
  let open = 0;
  const read = async (file) => {
    if (open >= limit) {
      throw errorOf('EMFILE');
    }
    open += 1;
    await turn();
    open -= 1;
    return Buffer.from(path.basename(file));
  };
  const found = await filesOnDisk('.', names, { read });
  assert.deepEqual(
    found.map((one) => one.text),
    names,
  );
});

void test('a file that finds no free place is tried again, and one that cannot be read is not gone', async () => {
  let turns = 0;
  const answers = {
    busy: () => {
      turns += 1;
      if (turns < 3) {
        throw errorOf('EMFILE');
      }
      return Buffer.from('a\nb');
    },
    locked: () => {
      throw errorOf('EACCES');
    },
    lost: () => {
      throw errorOf('ENOENT');
    },
    folder: () => {
      throw errorOf('EISDIR');
    },
  };
  const read = async (file) => answers[path.basename(file)]();
  assert.deepEqual(await filesOnDisk('.', Object.keys(answers), { read }), [
    { text: 'a\nb', lines: 2, binary: false },
    { failed: 'EACCES' },
    { gone: true },
    { gone: true },
  ]);
});

void test('a file that could not be read stays on the map, and a warning names it', async (t) => {
  const root = folderOf(t, { 'app/a.py': 'x = 1\n' });
  const locked = 'app/locked\0.py';
  const checkout = { stamp: 'now', head: null, files: ['app/a.py', 'app/gone.py', locked] };
  const snapshot = await architectureOf(root, { exec: () => '', parser: null, checkout });
  assert.deepEqual(
    snapshot.files.map((file) => file.path),
    ['app/a.py', locked],
  );
  const [found, ...more] = snapshot.findings.filter((one) => one.kind === 'not-read');
  assert.deepEqual(more, []);
  assert.deepEqual(found.places, [locked]);
  assert.match(found.text, /^1 file could not be read/u);
});

const MANY = {
  'app/main.py': 'from app import util\n\nprint("ünï")',
  'app/util.py': 'def run():\n    return 1\n',
  'app/__init__.py': '',
  'app/logo.png': Buffer.from([1, 0, 2, 10, 3]),
  'README.md': '# The app\n',
  ...Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`app/empty/e${at}.py`, ''])),
};

void test('a commit too large for one answer of git grep is read by one process, as a small one is', async (t) => {
  const { root, sha } = repoOf(t, MANY);
  const runs = [];
  const tooLarge = (cmd, args, options) => {
    runs.push(args);
    if (args.includes('grep')) {
      throw new Error('stdout maxBuffer length exceeded');
    }
    return exec(cmd, args, options);
  };
  const [small, large] = [
    await architectureOf(root, { exec, sha, parser: null }),
    await architectureOf(root, { exec: tooLarge, sha, parser: null }),
  ];
  assert.deepEqual(large.files, small.files);
  assert.ok(large.files.some((file) => file.path === 'app/main.py' && file.lines === 3));
  assert.deepEqual(large.links, [{ file: 'app/main.py', target: 'app/util.py', names: ['all names'] }]);
  assert.deepEqual(large.links, small.links);
  assert.deepEqual(large.findings, small.findings);
  assert.ok(runs.length < 20, `${runs.length} git runs for ${Object.keys(MANY).length} files`);
});

void test('the empty files of a commit are read by one process', async (t) => {
  const { root, sha } = repoOf(t, MANY);
  const shown = [];
  const counted = (cmd, args, options) => {
    if (args.includes('show')) {
      shown.push(args.at(-1));
    }
    return exec(cmd, args, options);
  };
  const snapshot = await architectureOf(root, { exec: counted, sha, parser: null });
  assert.equal(snapshot.files.length, 43);
  assert.deepEqual(
    shown.filter((one) => one.endsWith('.py')),
    [],
  );
});
