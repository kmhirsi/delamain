import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const fileOf = (kind, key) => {
  const [root, mode] = key.split('\n');
  return path.join(root, '.claude', 'swarm', 'discovery', `${kind}-${mode}.draft`);
};

function readDraft(file) {
  try {
    const draft = JSON.parse(readFileSync(file, 'utf8'));
    return typeof draft?.after === 'string' ? draft : undefined;
  } catch {
    return undefined;
  }
}

export function keptDrafts(kind) {
  const held = new Map();
  return {
    get: (key) => held.get(key) ?? readDraft(fileOf(kind, key)),
    set: (key, draft) => {
      held.set(key, draft);
      const file = fileOf(kind, key);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(draft));
      renameSync(`${file}.tmp`, file);
    },
    delete: (key) => {
      held.delete(key);
      rmSync(fileOf(kind, key), { force: true });
    },
  };
}
