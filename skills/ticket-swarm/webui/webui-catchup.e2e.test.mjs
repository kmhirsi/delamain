// The Web UI reads what a real `catchup` of the runner leaves behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { STARTS } from '../runner/start.mjs';
import { snapshot } from './webui-model.mjs';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}

const PARENT = 7;
const BRANCH = `parent/${PARENT}`;
const OPTIONS = { timeout: 120_000 };

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

function commitFile(cwd, name) {
  writeFileSync(path.join(cwd, name), `${name}\n`);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
}

/** The gate: fails with one failing test when `.claude/fail` exists. */
const GATE = `
import { existsSync } from 'node:fs';
import path from 'node:path';
if (existsSync(path.join(import.meta.dirname, 'fail'))) {
  console.log('✖ the parent keeps its totals (3ms)');
  process.exit(1);
}
`;

/** A repo whose parent branch and \`main\` each hold a commit of their own, with no conflict. */
function makeRepo(t) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'webui-catchup-e2e-')));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of [
    ['user.name', 'test'],
    ['user.email', 'test@example.com'],
    ['commit.gpgsign', 'false'],
    ['core.autocrlf', 'false'],
    ['core.hooksPath', '.git/no-hooks'],
  ]) {
    git(root, 'config', key, value);
  }
  writeFileSync(path.join(root, '.gitignore'), '.claude/\n');
  git(root, 'add', '--', '.gitignore');
  git(root, 'commit', '-q', '-m', 'ignore .claude');
  git(root, 'checkout', '-q', '-b', BRANCH);
  commitFile(root, 'parent.txt');
  git(root, 'checkout', '-q', 'main');
  commitFile(root, 'main.txt');
  mkdirSync(path.join(root, '.claude'), { recursive: true });
  writeFileSync(path.join(root, '.claude', 'gate.mjs'), GATE);
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

async function runCatchUp(root) {
  const cfg = {
    root,
    repo: 'o/r',
    o: 'o',
    r: 'r',
    owner: 'o',
    number: 1,
    projectId: 'P',
    fields: {},
    swarm: {
      claudeBin: path.join(root, '.claude', 'claude-fake'),
      autoPause: false,
      slots: 1,
      checks: [`node "${path.join(root, '.claude', 'gate.mjs')}"`],
    },
  };
  await STARTS.catchup({ cfg, current: 'main' }, [String(PARENT)]);
}

/** The catch-up of the parent as the Web UI shows it after its runner ended. */
const shown = (root) => snapshot(root, new Date(), { pidAlive: () => false }).parents?.[PARENT]?.catchUp;

void test('the Web UI shows a finished catch-up as done', OPTIONS, async (t) => {
  const root = makeRepo(t);
  await runCatchUp(root);
  assert.equal(shown(root)?.phase, 'done');
});

void test('the Web UI shows the failing tests of a catch-up whose gate failed', OPTIONS, async (t) => {
  const root = makeRepo(t);
  writeFileSync(path.join(root, '.claude', 'fail'), '');
  await assert.rejects(runCatchUp(root), /catch-up gate failed/u);
  const c = shown(root);
  assert.equal(c?.phase, 'failed');
  assert.match((c.failedTests ?? []).join('\n'), /the parent keeps its totals/u);
});
