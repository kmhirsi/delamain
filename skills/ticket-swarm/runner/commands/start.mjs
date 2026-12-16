// The commands that start a run: run, catchup and ticket.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Swarm } from '../loop/loop.mjs';
import { opt } from './options.mjs';
import { checkPipelineFile } from '../pipeline/pipeline.mjs';
import { git, gitOk, refuseDefaultBranch } from '../run-files/proc.mjs';
import { listProviders } from '../../providers/index.mjs';
import { asTier } from '../ladder/ladder.mjs';

/**
 * The ref a new parent branch is cut from: `from` when given, else the default branch fetched from origin.
 * The checkout can be stale or diverged; a parent cut from it would miss merged work.
 */
export function parentStart(root, from) {
  if (from) {
    return from;
  }
  const fetched = gitOk(root, 'fetch', '--quiet', 'origin');
  const branch = fetched ? originDefault(root) : '';
  if (!branch) {
    throw new Error('Could not fetch the default branch from origin: pass --from <ref> to cut the parent branch');
  }
  return `refs/remotes/origin/${branch}`;
}

/** The default branch of origin after a fetch: what origin/HEAD names, else origin's `main` or `master`. */
function originDefault(root) {
  try {
    return git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').replace(/^origin\//u, '');
  } catch {
    return ['main', 'master'].find((b) => gitOk(root, 'rev-parse', '-q', '--verify', `refs/remotes/origin/${b}`)) ?? '';
  }
}

/** The parent's base branch parent/<n>, made when missing (see `parentStart`). Never checked out. */
export function parentBranch(root, parent, from) {
  const b = `parent/${parent}`;
  if (!gitOk(root, 'rev-parse', '--verify', `refs/heads/${b}`)) {
    git(root, 'branch', '--no-track', b, parentStart(root, from));
  }
  return b;
}

/** Refuse an invalid file for a new run. A run with a state uses its copy, else the default. */
function checkNewRun(root, key) {
  if (!existsSync(path.join(root, '.claude', 'swarm', `${key}.json`))) {
    checkPipelineFile(root);
  }
}

function parentNumber(cmd, a) {
  const parent = Number(a[0]);
  if (!parent) {
    throw new Error(`${cmd} needs a parent issue number`);
  }
  return parent;
}

/** The `--provider` of a start command; undefined without the flag. */
function providerFlag(a) {
  if (!a.includes('--provider')) {
    return undefined;
  }
  const id = opt(a, '--provider');
  if (!id || id.startsWith('--')) {
    throw new Error(`--provider needs a name: ${listProviders().join(', ')}`);
  }
  return id;
}

/** `--backup` turns the backup Provider on, `--no-backup` off; undefined with neither (`swarm.backup`). */
function backupFlag(a) {
  if (a.includes('--no-backup')) {
    return false;
  }
  return a.includes('--backup') ? true : undefined;
}

async function run({ cfg }, a) {
  const parent = parentNumber('run', a);
  const key = `p${parent}`;
  checkNewRun(cfg.root, key);
  const base = opt(a, '--base');
  // The parent branch is fetched and cut only once this runner holds the run: a second runner refuses first.
  const s = new Swarm(cfg, key, base ?? `parent/${parent}`, { provider: providerFlag(a), backup: backupFlag(a) });
  if (a.includes('--slots')) {
    s.sw.slots = Number(opt(a, '--slots'));
  }
  await s.holdRun(async () => {
    if (!base) {
      parentBranch(cfg.root, parent, opt(a, '--from'));
    }
    s.emit(`START parent #${parent} base ${s.base} slots ${s.sw.slots}`);
    await s.loop({ parent });
  });
}

async function catchup({ cfg, current }, a) {
  const parent = parentNumber('catchup', a);
  const s = new Swarm(cfg, `p${parent}-catchup`, `parent/${parent}`);
  const tier = { model: asTier(opt(a, '--model', 'tier3')), effort: opt(a, '--effort', 'high') };
  const from = opt(a, '--from', current === '' ? 'HEAD' : current);
  await s.holdRun(async () => {
    s.joinPeers([]);
    await s.catchUp(parent, from, { tier, note: opt(a, '--note', ''), landFailed: a.includes('--land-failed') });
  });
}

async function ticket({ cfg, current }, a) {
  const base = opt(a, '--base', current);
  if (!base) {
    throw new Error('No base branch: pass --base');
  }
  const only = String(a[0]).split(',').map(Number).filter(Boolean);
  refuseDefaultBranch(cfg.root, base);
  const key = `t${only.join('-')}`;
  checkNewRun(cfg.root, key);
  const s = new Swarm(cfg, key, base, { provider: providerFlag(a), backup: backupFlag(a) });
  s.sw.slots = Math.max(s.sw.slots, only.length);
  await s.holdRun(async () => {
    s.emit(`START tickets ${only.map((n) => `#${n}`).join(' ')} base ${s.base}`);
    await s.loop({ only });
    await s.endGates(only);
  });
}

export const STARTS = { run, catchup, ticket };
