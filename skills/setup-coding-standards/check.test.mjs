import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gatesOf } from './check.mjs';

const CHECK = fileURLToPath(new URL('check.mjs', import.meta.url));

function repo(t, { scripts, checks } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'delamain-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  if (scripts) {
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts }));
  }
  if (checks) {
    mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
    writeFileSync(path.join(root, 'docs', 'agents', 'board.json'), JSON.stringify({ swarm: { checks } }));
  }
  return root;
}

const run = (root, ...args) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [CHECK, ...args], { cwd: root, encoding: 'utf8' }) };
  } catch (error) {
    return { code: error.status, out: String(error.stdout) };
  }
};

void test('a Node repo runs its check:* scripts, and its fix:* scripts with --fix', (t) => {
  const root = repo(t, { scripts: { 'check:lint': 'x', 'check:format': 'y', 'fix:format': 'z', build: 'w' } });
  const gates = gatesOf(root, { fix: true });
  assert.deepEqual(
    gates.checks.map((one) => one.command),
    ['npm run --silent check:lint', 'npm run --silent check:format'],
  );
  assert.deepEqual(
    gates.fixes.map((one) => one.name),
    ['fix:format'],
  );
  assert.deepEqual(
    gatesOf(root, { only: ['lint'] }).checks.map((one) => one.name),
    ['check:lint'],
  );
});

void test('a repo with no package.json runs the commands of swarm.checks', (t) => {
  const root = repo(t, { checks: ['cargo fmt --all --check', 'cargo test'] });
  assert.deepEqual(
    gatesOf(root).checks.map((one) => one.command),
    ['cargo fmt --all --check', 'cargo test'],
  );
});

void test('check.mjs exits non-zero when a gate fails, and when there is no gate', (t) => {
  const node = JSON.stringify(process.execPath);
  const passing = repo(t, { checks: [`${node} -e "process.exit(0)"`] });
  assert.equal(run(passing).code, 0);
  const failing = repo(t, { checks: [`${node} -e "process.exit(0)"`, `${node} -e "process.exit(3)"`] });
  const failed = run(failing);
  assert.equal(failed.code, 1);
  assert.match(failed.out, /FAIL .*process\.exit\(3\)/u);
  const none = run(repo(t));
  assert.equal(none.code, 1);
  assert.match(none.out, /no gate/u);
});
