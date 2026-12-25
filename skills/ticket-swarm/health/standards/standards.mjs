import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { result, tryExec } from '../registry/shared.mjs';

export const STANDARDS_PROMPT =
  'Use /setup-coding-standards to set up the coding standards of this repo: the gates for format, lint, tests and types, the git hooks that run them, and docs/agents/coding-standards.md.';

function hooksDir(root, exec) {
  const own = tryExec(exec, 'git', ['-C', root, 'config', 'core.hooksPath']);
  const dir = own || tryExec(exec, 'git', ['-C', root, 'rev-parse', '--git-path', 'hooks']) || '.git/hooks';
  return path.resolve(root, dir);
}

function hooksFix(root) {
  const file = path.join(root, 'package.json');
  const prepare = existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).scripts?.prepare;
  return prepare ? { command: 'npm run prepare' } : { prompt: STANDARDS_PROMPT };
}

function gitHooks(root, { exec }) {
  const dir = hooksDir(root, exec);
  const hooks = existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith('.sample'))
    : [];
  return hooks.length > 0
    ? result('pass', hooks.map((e) => e.name).join(', '))
    : result(
        'warn',
        'no git hook is installed: put a pre-commit hook in a committed folder such as .githooks, then run "git config core.hooksPath .githooks" in each clone',
        hooksFix(root),
      );
}

export const standardsChecks = [
  { id: 'git-hooks', group: 'gates', title: 'Git hooks', blocking: false, run: gitHooks },
];
