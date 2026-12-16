import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { configOf } from './shared.mjs';

const SEEN = path.join('.claude', 'swarm', 'optimizer-notice.json');

function optimizerDefault(root) {
  const cfg = configOf(root);
  if (!cfg || Object.hasOwn(cfg.swarm ?? {}, 'optimizer')) {
    return null;
  }
  const file = path.join(root, SEEN);
  if (existsSync(file)) {
    return null;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, '{"shown":true}\n');
  return {
    text: 'The optimizer is on by default. Set swarm.optimizer: false in docs/agents/board.json to turn it off.',
    command: null,
  };
}

const NOTES = [{ id: 'optimizer-default', title: 'Optimizer default', run: optimizerDefault }];

export function configNotes(root, { wanted } = {}) {
  return NOTES.filter(({ id }) => !wanted || wanted.has(id)).flatMap(({ id, title, run: read }) => {
    const head = { id, title, command: null, blocking: false };
    try {
      const found = read(root);
      return found ? [{ ...head, ...found }] : [];
    } catch (error) {
      return [{ ...head, text: `${title}: ${String(error.stderr || error.message || error).trim()}` }];
    }
  });
}
