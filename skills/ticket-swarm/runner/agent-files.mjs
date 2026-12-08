// Where the swarm finds its agent definitions: `.claude/agents/` (written by `delamain init`, git-ignored), and
// beside it the tracked `agents/` folder of a repo that keeps the sources there. A definition added to `agents/`
// after init ran, or a worktree, which has no `.claude/` at all, still finds every agent. A run also passes the
// snapshot of its base branch's definitions (`base-defs.mjs`) as a later root: it adds agents, it never replaces one.

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const DIRS = [['.claude', 'agents'], ['agents']];

/** The agent definition files by name, of a root or a list of roots: the first root first, `.claude/agents/` first. */
export function agentFiles(roots) {
  const files = new Map();
  const dirs = [roots].flat().flatMap((root) => DIRS.map((parts) => path.join(root, ...parts)));
  for (const dir of dirs) {
    if (!existsSync(dir)) {
      continue;
    }
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.md'))) {
      const name = f.replace(/\.md$/u, '');
      if (!files.has(name)) {
        files.set(name, path.join(dir, f));
      }
    }
  }
  return files;
}

/** The file of one agent definition, or null. */
export function agentFile(roots, name) {
  return agentFiles(roots).get(name) ?? null;
}
