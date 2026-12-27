import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';

const DIRS = [['.claude', 'agents'], ['agents']];

export const BUNDLED = path.resolve(import.meta.dirname, '..', '..', '..', '..', 'agents');

export function agentFiles(roots) {
  const files = new Map();
  const dirs = [roots].flat().flatMap((root) => DIRS.map((parts) => path.join(root, ...parts)));
  for (const dir of [...dirs, BUNDLED]) {
    if (!existsSync(dir)) {
      continue;
    }
    const bundled = dir === BUNDLED;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.md') && (!bundled || x.startsWith('swarm-')))) {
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

export function bundledAgents() {
  return [...agentFiles([]).entries()].map(([name, full]) => ({ name, full }));
}
