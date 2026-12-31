import { mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { writeAtomic } from '../../runner/interface-files.mjs';
import { keyOf } from '../home/webui-repos.mjs';

export function repoTrust({ root, home, now = () => new Date() }) {
  const file = path.join(home, '.claude', 'swarm', 'editor-trust.json');
  const key = keyOf(root);
  const read = () => {
    try {
      const kept = JSON.parse(readFileSync(file, 'utf8'));
      return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
    } catch {
      return {};
    }
  };
  let answer = read()[key]?.answer ?? null;
  return {
    is: () => answer === 'yes',
    answer: () => answer,
    set: (next) => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeAtomic(
        file,
        `${JSON.stringify({ ...read(), [key]: { answer: next, at: now().toISOString() } }, null, 2)}\n`,
      );
      answer = next;
    },
  };
}
