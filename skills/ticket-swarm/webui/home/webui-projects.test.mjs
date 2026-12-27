import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { removeLater } from '../../fixtures/remove-later.mjs';
import { addressIn, cloneProject, makeRepo, nameIn, newProject, runGit } from './webui-projects.mjs';

function folder(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'webui-projects-'));
  t.after(() => removeLater(dir));
  return dir;
}

const IDENTITY = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false'];
const git = async (args, options) => runGit([...IDENTITY, ...args], options);
const gitIn = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();

void test('a new project is a folder with git, a readme and one commit on main', async (t) => {
  const parent = folder(t);
  const { root } = await newProject({ parent, name: ' my-app ' }, { git });
  assert.equal(root, path.join(parent, 'my-app'));
  assert.equal(gitIn(root, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main');
  assert.equal(gitIn(root, 'log', '--format=%s'), 'Start the project');
  assert.equal(gitIn(root, 'status', '--porcelain'), '');
  assert.equal(readFileSync(path.join(root, 'README.md'), 'utf8'), '# my-app\n');
  assert.match(readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\.env$/mu);
});

void test('a name that leaves the folder, or a folder that holds files, is refused and nothing is written', async (t) => {
  const parent = folder(t);
  for await (const name of ['', '..', '../up', String.raw`a\b`, '-x', 'dot.', '.git']) {
    await assert.rejects(newProject({ parent, name }, { git }), /Give the project a name/u, name);
  }
  mkdirSync(path.join(parent, 'taken'));
  writeFileSync(path.join(parent, 'taken', 'a.txt'), 'a');
  await assert.rejects(newProject({ parent, name: 'taken' }, { git }), /there already, and it is not empty/u);
  await assert.rejects(newProject({ parent: 'relative', name: 'x' }, { git }), /full path of the folder/u);
  await assert.rejects(newProject({ parent: path.join(parent, 'no'), name: 'x' }, { git }), /There is no folder/u);
  assert.equal(existsSync(path.join(parent, 'taken', '.git')), false);
});

void test('a clone takes an address or owner/name, and never an option of git', async (t) => {
  assert.equal(addressIn('acme/shop'), 'https://github.com/acme/shop.git');
  assert.equal(addressIn(' git@github.com:acme/shop.git '), 'git@github.com:acme/shop.git');
  assert.equal(nameIn('git@github.com:acme/shop.git'), 'shop');
  assert.equal(nameIn('https://example.com/a/shop/'), 'shop');
  for (const bad of ['', '--upload-pack=x', 'ext::sh -c x', 'C:/code/app', 'https://x.org/a b']) {
    assert.throws(() => addressIn(bad), /Give an address/u, bad);
  }
  const parent = folder(t);
  const calls = [];
  const { root } = await cloneProject(
    { parent, address: 'acme/shop' },
    {
      git: async (args, { cwd }) => {
        calls.push([args, cwd]);
      },
    },
  );
  assert.equal(root, path.join(parent, 'shop'));
  assert.deepEqual(calls, [[['clone', '--', 'https://github.com/acme/shop.git', 'shop'], parent]]);
});

void test('a plain folder becomes a repo that keeps its files, and one that is a repo stays as it is', async (t) => {
  const dir = path.join(folder(t), 'site');
  mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  writeFileSync(path.join(dir, 'index.html'), '<h1>Hi</h1>');
  writeFileSync(path.join(dir, '.env'), 'KEY=1');
  writeFileSync(path.join(dir, 'node_modules', 'a.js'), '1');
  assert.deepEqual(await makeRepo({ dir }, { git, home: tmpdir() }), { root: dir });
  assert.deepEqual(gitIn(dir, 'ls-files').split('\n'), ['.gitignore', 'index.html']);
  const head = gitIn(dir, 'rev-parse', 'HEAD');
  await makeRepo({ dir }, { git, home: tmpdir() });
  assert.equal(gitIn(dir, 'rev-parse', 'HEAD'), head);
});

const none = async () => assert.fail('git ran');

void test('the home folder, a folder above it and a whole drive never become a repo', async (t) => {
  const base = folder(t);
  const home = path.join(base, 'me');
  mkdirSync(home);
  for await (const dir of [home, base, path.parse(base).root]) {
    await assert.rejects(makeRepo({ dir }, { git: none, home }), /holds much more than one project/u, dir);
  }
});

const nameless = async (args, options) =>
  args[0] === 'commit'
    ? runGit(['-c', 'user.name=', '-c', 'user.email=', '-c', 'user.useConfigOnly=true', ...args], options)
    : runGit(args, options);

void test('a git without a name says how to give it one', async (t) => {
  const parent = folder(t);
  await assert.rejects(newProject({ parent, name: 'x' }, { git: nameless }), /git does not know your name yet/u);
});
