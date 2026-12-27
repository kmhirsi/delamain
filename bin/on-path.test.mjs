import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { commandDir, withCommand } from './on-path.mjs';

function tempHome(t) {
  const home = mkdtempSync(path.join(tmpdir(), 'delamain on path-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return home;
}

void test('delamain on the PATH of a child is this copy, with its arguments and its exit code', (t) => {
  const home = tempHome(t);
  const cli = path.join(home, 'cli.mjs');
  writeFileSync(cli, 'console.log(JSON.stringify(process.argv.slice(2)));\nprocess.exitCode = 3;\n');
  const env = withCommand(process.env, { cli, home });
  const res = spawnSync('delamain swarm status', { env, encoding: 'utf8', shell: true });
  assert.deepEqual(JSON.parse(res.stdout), ['swarm', 'status']);
  assert.equal(res.status, 3);
});

void test('a folder that is on the PATH already is not added twice, and the name of the variable stays', (t) => {
  const home = tempHome(t);
  const options = { cli: '/pkg/bin/cli.mjs', home };
  const once = withCommand({ Path: '/usr/bin' }, options);
  assert.deepEqual(Object.keys(once), ['Path']);
  assert.deepEqual(withCommand(once, options), once);
  assert.equal(once.Path.split(path.delimiter).at(-1), '/usr/bin');
});

void test('the command files are written once', (t) => {
  const home = tempHome(t);
  const options = { cli: '/pkg/bin/cli.mjs', home };
  const file = path.join(commandDir(options), 'delamain');
  const before = statSync(file).mtimeMs;
  commandDir(options);
  assert.equal(statSync(file).mtimeMs, before);
  assert.match(readFileSync(file, 'utf8'), /^#!\/bin\/sh\n/u);
});

void test('a home that cannot be written leaves the environment as it is', (t) => {
  const home = tempHome(t);
  mkdirSync(path.join(home, 'x'));
  writeFileSync(path.join(home, 'x', '.claude'), 'a file');
  const env = { PATH: '/usr/bin' };
  assert.equal(withCommand(env, { cli: '/pkg/bin/cli.mjs', home: path.join(home, 'x') }), env);
});
