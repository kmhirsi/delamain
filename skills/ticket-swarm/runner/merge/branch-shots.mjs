import { rmSync } from 'node:fs';
import path from 'node:path';
import { readJson } from '../files.mjs';
import { hiddenSpawn } from '../run-files/hidden.mjs';
import { git } from '../run-files/proc.mjs';
import { STAMP_FILE, freshnessOf, readStamp } from './journeys-fresh.mjs';
import { recapturePlan } from './recapture.mjs';

const RECAPTURE = path.join(import.meta.dirname, 'recapture.mjs');

export const shotsDir = (root, parent) => path.join(root, '.claude', 'swarm', 'captures', `p${parent}`);

function branchStamp(root, parent) {
  const stamp = readJson(path.join(shotsDir(root, parent), STAMP_FILE));
  return stamp?.version === 1 && stamp.stories && stamp.places ? stamp : null;
}

export function dropShots(root, parent) {
  try {
    rmSync(shotsDir(root, parent), { recursive: true, force: true });
  } catch {}
}

function walk({ root, parent, head, stories }) {
  const args = [RECAPTURE, '--root', root, '--at', head, '--parent', String(parent)];
  const child = hiddenSpawn(process.execPath, [...args, '--out', shotsDir(root, parent), ...stories], {
    cwd: root,
    stdio: 'ignore',
  });
  return new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('exit', (code) => resolve(code));
  });
}

const BRANCH_SHOTS_DEPS = {
  git,
  readStamp,
  captureRunning: () => null,
  branchStamp,
  walk,
};

function staleOn({ root, parent, head, stories }, d) {
  const own = d.branchStamp(root, parent);
  if (!own) {
    return stories;
  }
  const again = new Set(freshnessOf(own, (...args) => d.git(root, ...args), head).stale);
  return stories.filter((id) => !own.stories[id]?.commit || again.has(id));
}

export async function captureBranch({ cfg, parent, head }, { seen = () => {} } = {}, deps = {}) {
  const d = { ...BRANCH_SHOTS_DEPS, ...deps };
  const { root } = cfg;
  try {
    const plan = recapturePlan({ cfg, root, tip: head }, d);
    if (!plan.capture) {
      return { shots: 'off' };
    }
    if (plan.stories.length === 0) {
      return { shots: 'none' };
    }
    const stories = staleOn({ root, parent, head, stories: plan.stories }, d);
    if (stories.length > 0) {
      seen({ state: 'run', stories: stories.length, since: new Date().toISOString() });
      const code = await d.walk({ root, parent, head, stories });
      if (code !== 0) {
        seen({ state: 'failed', stories: stories.length });
        return { shots: 'failed' };
      }
    }
    seen({ state: 'done', stories: plan.stories.length });
    return { shots: 'done' };
  } catch {
    seen({ state: 'failed', stories: 0 });
    return { shots: 'failed' };
  }
}
