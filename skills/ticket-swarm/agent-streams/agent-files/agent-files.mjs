import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const DIRS = [['.claude', 'agents'], ['agents']];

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

export function agentFile(roots, name) {
  return agentFiles(roots).get(name) ?? null;
}
