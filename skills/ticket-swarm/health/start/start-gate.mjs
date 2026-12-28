import '../../../update-gh-board/path-only.mjs';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { childrenPlanned } from '../../../update-gh-board/board.mjs';
import { ciState, gatesMode, headOfMain, warnIgnoredLocal } from '../standards/ci-state.mjs';
import { configOf, execFile, result } from '../registry/shared.mjs';

const BOARD = path.join(import.meta.dirname, '..', '..', '..', 'update-gh-board', 'board.mjs');
const TAIL = 200;
const STATUS = { pending: 'warn', unknown: 'skip' };

export const GATES_MAIN = { id: 'gates-main', group: 'start', title: 'Gates are green on main', blocking: true };
export const PLANNED_FEATURE = {
  id: 'planned-feature',
  group: 'start',
  title: 'A planned model on each ticket',
  blocking: true,
};

function gatesOutcome(root, exec) {
  const { mode, ignoredLocal } = gatesMode(root);
  if (ignoredLocal) {
    warnIgnoredLocal();
  }
  if (mode === 'none') {
    return result('skip', 'no CI to read');
  }
  const sha = headOfMain(root, exec);
  if (!sha) {
    return result('skip', 'main has no HEAD');
  }
  const read = ciState(root, sha, { exec });
  return { ...read, status: STATUS[read.status] ?? read.status };
}

export function gatesMain(root, { exec = execFile } = {}) {
  return { ...GATES_MAIN, ...gatesOutcome(root, exec) };
}

function plannedOutcome(root, parent, exec) {
  const cfg = configOf(root);
  if (!cfg?.fields?.planned?.id) {
    return result('skip', 'no board config');
  }
  if (!Number.isInteger(Number(parent)) || Number(parent) <= 0) {
    return result('skip', 'no feature to read');
  }
  let children;
  try {
    children = childrenPlanned(cfg, Number(parent), { exec: (args) => String(exec('gh', args, { cwd: root })) });
  } catch (error) {
    const why = String(error.stderr || error.message || error).trim();
    return result('warn', `the tickets were not read: ${why.slice(-TAIL)}`);
  }
  const open = children.filter((child) => child.state === 'OPEN');
  if (open.length === 0) {
    return result('skip', 'no open tickets');
  }
  const unplanned = open.filter((child) => !child.planned).map((child) => child.n);
  if (unplanned.length === 0) {
    return result('pass', `${open.length} open tickets, each with a planned model`);
  }
  const detail = `no planned model: ${unplanned.map((n) => `#${n}`).join(', ')}`;
  return result('fail', detail, { command: `node "${BOARD}" planned ${unplanned[0]} <model>` });
}

export function plannedFeature(root, parent, { exec = execFile } = {}) {
  return { ...PLANNED_FEATURE, ...plannedOutcome(root, parent, exec) };
}

export function startGate(root, parent, { exec = execFile } = {}) {
  return [gatesMain(root, { exec }), plannedFeature(root, parent, { exec })];
}

function isMain() {
  if (!process.argv[1]) {
    return false;
  }
  try {
    return realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isMain()) {
  const [dir = '.', parent] = process.argv.slice(2);
  process.stdout.write(JSON.stringify({ checks: startGate(path.resolve(dir), parent) }));
}
