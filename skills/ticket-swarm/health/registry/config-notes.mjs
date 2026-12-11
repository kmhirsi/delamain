// The config notes of health: one info line about a default the repo has not set yet. They sit outside the score and
// never block. A note is shown once: the first health run shows it and marks it seen, and the next run drops it.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { configOf } from './shared.mjs';

/** The marker of a note the owner has seen, in the state folder of the repo. */
const SEEN = path.join('.claude', 'swarm', 'optimizer-notice.json');

/**
 * The optimizer is on by default (#162). A repo with no `swarm.optimizer` key is told once; any value of the key,
 * `false` or an object, hides the note for good.
 */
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

/**
 * The config notes of the repo `root`; `wanted` keeps those with one of these ids. A note that cannot be read says why.
 * @param {string} root
 * @param {{ wanted?: Set<string> }} tools
 * @returns {import('../hygiene/hygiene.mjs').HealthWarning[]}
 */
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
