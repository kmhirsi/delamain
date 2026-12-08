// Where the swarm finds its agent definitions: `.claude/agents/` (written by `delamain init`, git-ignored), and
// beside it the tracked `agents/` folder of a repo that keeps the sources there. A definition added to `agents/`
// after init ran, or a worktree, which has no `.claude/` at all, still finds every agent.

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const DIRS = [['.claude', 'agents'], ['agents']];

/** The agent definition files of a repo by name, `.claude/agents/` first. */
export function agentFiles(root) {
  const files = new Map();
  for (const dir of DIRS.map((parts) => path.join(root, ...parts))) {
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
export function agentFile(root, name) {
  return agentFiles(root).get(name) ?? null;
}
