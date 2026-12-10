// The repo and board config of the catch-up end-to-end tests: a parent branch and `main` that each hold a commit
// of their own, and a gate script in `.claude`. Importing it clears the git and agent variables of the caller.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

for (const name of Object.keys(process.env)) {
  if (name.startsWith('GIT_') || name === 'CLAUDE_BIN' || name === 'SWARM_EFFORT') {
    Reflect.deleteProperty(process.env, name);
  }
}

export const PARENT = 7;
export const BRANCH = `parent/${PARENT}`;
export const OPTIONS = { timeout: 120_000 };

export const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

/** Commit the file `name` holding its name; returns the new HEAD. */
export function commitFile(cwd, name) {
  writeFileSync(path.join(cwd, name), `${name}\n`);
  git(cwd, 'add', '--', name);
  git(cwd, 'commit', '-q', '-m', `add ${name}`);
  return git(cwd, 'rev-parse', 'HEAD');
}

const CONFIG = [
  ['user.name', 'test'],
  ['user.email', 'test@example.com'],
  ['commit.gpgsign', 'false'],
  ['core.autocrlf', 'false'],
  ['core.hooksPath', '.git/no-hooks'],
];

/**
 * A temp repo `<prefix>*`, removed when the test ends, on `main`: the parent branch and `main` each hold a commit
 * of their own, with no conflict. `.claude/` is ignored and holds `gate.mjs` with the text `gate`, and an empty
 * fake `claude`.
 */
export function makeRepo(t, prefix, gate) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  git(root, 'init', '-q', '-b', 'main');
  for (const [key, value] of CONFIG) {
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
  writeFileSync(path.join(root, '.claude', 'gate.mjs'), gate);
  writeFileSync(path.join(root, '.claude', 'claude-fake'), '');
  return root;
}

/** The board config of the repo `root`: one slot, no auto pause, the fake `claude`, and `swarm` over them. */
export const configOf = (root, swarm) => ({
  root,
  repo: 'o/r',
  o: 'o',
  r: 'r',
  owner: 'o',
  number: 1,
  projectId: 'P',
  fields: {},
  swarm: { claudeBin: path.join(root, '.claude', 'claude-fake'), autoPause: false, slots: 1, ...swarm },
});

/** The JSON file `name` under the `.claude` of `root`. */
export const claudeJson = (root, ...name) => JSON.parse(readFileSync(path.join(root, '.claude', ...name), 'utf8'));
