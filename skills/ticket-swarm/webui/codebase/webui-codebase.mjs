import { existsSync } from 'node:fs';
import path from 'node:path';
import { architectureOf, readArchitecture, READER, recordArchitecture } from '../../health/architecture-record.mjs';
import { runCoverage } from '../../health/coverage-record.mjs';
import { execBeside, lensesOf, notesOf, recordsAt } from '../../health/index.mjs';
import { guard, reply } from '../server/webui-http.mjs';
import { git } from '../model/webui-git.mjs';
import { checkoutOf } from '../../health/architecture/checkout.mjs';
import { attacksOf } from './webui-codebase-attacks.mjs';
import { auditsOf } from './webui-codebase-audits.mjs';
import { headSha, scansOf } from './webui-codebase-scans.mjs';
import { planAt } from './webui-codebase-build.mjs';
import { builder } from './webui-codebase-thread.mjs';

const KEPT_MOST = 6;
const kept = new Map();
const making = new Map();
const latest = new Map();

function keep(key, snapshot) {
  kept.delete(key);
  kept.set(key, snapshot);
  while (kept.size > KEPT_MOST) {
    kept.delete(kept.keys().next().value);
  }
}

async function shaOf(root, exec, ref) {
  try {
    const out = await exec('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return String(out ?? '').trim() || null;
  } catch {
    return null;
  }
}

export const commitArchitecture = (root, { exec = execBeside, sha, texts = {} }) =>
  exec === execBeside && sha
    ? builder.call('buildCommit', root, sha, texts)
    : architectureOf(root, { exec, sha: sha ?? undefined, texts });

async function makeSnapshot(root, exec, sha, checkout) {
  if (sha && !checkout) {
    return commitArchitecture(root, { exec, sha });
  }
  return exec === execBeside
    ? builder.call('buildCheckout', root, checkout)
    : recordArchitecture({ root, exec, checkout });
}

const viewOf = (root, branch) => `${root}\n${branch ?? ''}`;

function lastKnown(root, branch) {
  const held = latest.get(viewOf(root, branch));
  if (held || branch !== null) {
    return held ?? null;
  }
  const recorded = readArchitecture(root);
  return recorded?.reader === READER ? { ...recorded, plan: planAt(root, recorded) } : null;
}

function unknownBranch(branch) {
  const error = new Error(`There is no local branch ${JSON.stringify(String(branch))}.`);
  error.status = 400;
  return error;
}

async function readCodebase(root, { exec = execBeside, branch = null } = {}) {
  if (branch !== null && !(await branchesOf(root))?.branches.some((one) => one.name === branch)) {
    throw unknownBranch(branch);
  }
  const at = await shaOf(root, exec, branch === null ? 'HEAD' : `refs/heads/${branch}`);
  const checkout = branch === null ? await checkoutOf(root, at, exec) : null;
  const sha = checkout?.stamp ?? at;
  const key = `${root}\n${sha}`;
  if (sha && kept.has(key)) {
    const snapshot = kept.get(key);
    keep(key, snapshot);
    latest.set(viewOf(root, branch), snapshot);
    return { ready: snapshot };
  }
  if (!making.has(key)) {
    const made = makeSnapshot(root, exec, sha, checkout).finally(() => making.delete(key));
    making.set(key, made);
  }
  const made = making.get(key).then((snapshot) => {
    if (snapshot.sha) {
      keep(key, snapshot);
      latest.set(viewOf(root, branch), snapshot);
    }
    return snapshot;
  });
  return { ready: null, made, stamp: sha };
}

export async function codebaseOf(root, options) {
  const { ready, made } = await readCodebase(root, options);
  return ready ?? made;
}

export async function codebaseNow(root, options = {}) {
  const { ready, made, stamp } = await readCodebase(root, options);
  const old = ready ? null : lastKnown(root, options.branch ?? null);
  if (!old || old.sha === stamp) {
    return { snapshot: ready ?? (await made), updating: false };
  }
  made.catch(() => {});
  return { snapshot: old, updating: true };
}

export async function branchesOf(root) {
  if (!existsSync(path.join(root, '.git'))) {
    return null;
  }
  const listed = await git(root, 'for-each-ref', '--format=%(refname:short)%09%(objectname)', 'refs/heads/');
  const branches = listed
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((row) => {
      const [name, sha] = row.split('\t');
      return { name, sha };
    });
  const current = (await git(root, 'symbolic-ref', '--quiet', '--short', 'HEAD')).trim() || null;
  const sha = (await git(root, 'rev-parse', '--verify', '--quiet', 'HEAD^{commit}')).trim() || null;
  const origin = await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  const named = origin.trim().replace(/^origin\//u, '') || 'main';
  return { sha, current, default: branches.some((one) => one.name === named) ? named : null, branches };
}

export async function headOf(root) {
  const head = await branchesOf(root);
  return head && { ...head, work: (await checkoutOf(root, head.sha, execBeside))?.stamp ?? head.sha };
}

export function branchesRoute({ root }) {
  return async ({ res }) => {
    try {
      reply(res, 200, (await branchesOf(root)) ?? { sha: null, current: null, default: null, branches: [] });
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
}

export function servedOf(root, snapshot, branch = null) {
  const records = recordsAt(root, snapshot);
  const lenses = lensesOf(snapshot, { records, notes: branch === null ? notesOf(root) : [] });
  const rows = records[0]?.files ?? [];
  const fileStates = Object.fromEntries(
    rows.map(({ file, grade, coverage, issues, churn }) => [file, { grade, coverage, issues, churn }]),
  );
  return {
    ...snapshot,
    branch,
    lenses,
    fileStates,
    audits: branch === null ? auditsOf(root) : {},
    attacks: branch === null ? attacksOf(root) : {},
  };
}

export function codebaseRoute({ root, exec = execBeside }) {
  return async ({ res, url }) => {
    try {
      const branch = url?.searchParams.get('branch') || null;
      const atOnce = url?.searchParams.get('now') === '1';
      const read = atOnce ? codebaseNow(root, { exec, branch }) : codebaseOf(root, { exec, branch });
      const { snapshot, updating } = atOnce ? await read : { snapshot: await read, updating: false };
      const scans = branch === null ? scansOf(root, { sha: await headSha(root) }) : null;
      reply(res, 200, { ...servedOf(root, snapshot, branch), scans, updating });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}

export function coverageRoute({ root, changed }) {
  return async (req, res) => {
    try {
      guard(req);
      const { coverageNote } = await runCoverage(root);
      changed?.();
      reply(res, 200, { note: coverageNote });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
