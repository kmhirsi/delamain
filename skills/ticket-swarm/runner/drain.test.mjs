// oxlint-disable-next-line vitest/no-import-node-test -- vitest excludes .claude/; skill scripts run on node:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { requestDrain } from '../swarm.mjs';

const SWARM = fileURLToPath(new URL('../swarm.mjs', import.meta.url));

function tempRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'swarm-drain-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  mkdirSync(path.join(root, '.claude', 'swarm'), { recursive: true });
  return root;
}

const drainFile = (root, key) => path.join(root, '.claude', 'swarm', `${key}.drain.json`);

void test('requestDrain writes the request file of the run', (t) => {
  const root = tempRoot(t);
  requestDrain(root, 'p200');
  assert.equal(existsSync(drainFile(root, 'p200')), true);
  assert.equal(existsSync(drainFile(root, 'p100')), false);
});

void test('swarm.mjs drain <key> writes the request file in the repo', (t) => {
  const root = tempRoot(t);
  execFileSync('git', ['init', '-q'], { cwd: root });
  mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ repo: 'o/r' }));
  // drain refuses a run with no live runner.
  writeFileSync(
    path.join(root, '.claude', 'swarm', 'p200.alive'),
    JSON.stringify({ pid: process.pid, t: new Date().toISOString() }),
  );
  execFileSync(process.execPath, [SWARM, 'drain', 'p200'], { cwd: root, stdio: 'pipe' });
  assert.equal(existsSync(drainFile(root, 'p200')), true);
});

void test('the help lists the drain and debug commands', () => {
  const help = execFileSync(process.execPath, [SWARM, 'help'], { encoding: 'utf8' });
  assert.match(help, /^\s*drain <key>/mu);
  assert.match(help, /^\s*debug <key> <n> --prompt/mu);
});
