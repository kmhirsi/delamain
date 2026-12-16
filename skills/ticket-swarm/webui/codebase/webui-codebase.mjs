// `GET /codebase`: the architecture snapshot of the last commit of a branch (SPEC 5.10): the checked-out one (HEAD) by
// default, or a local branch named in `?branch=`, read from git with no checkout. It is made once for each commit: a
// later call on the same commit takes it from memory. Only the snapshot of main is written to
// `.claude/swarm/architecture.json`, which the places of the tickets and a restart read; a snapshot of another commit
// stays in memory. `GET /branches` lists the local branches the page may show.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { architectureOf, mainSha, recordArchitecture } from '../../health/architecture-record.mjs';
import { runCoverage } from '../../health/coverage-record.mjs';
import { execFile, lastQualityRecord, lensesOf } from '../../health/index.mjs';
import { guard, reply } from '../server/webui-http.mjs';
import { git } from '../model/webui-git.mjs';

/** How many snapshots the server keeps in memory: one per commit, so more than one branch is at hand. */
const KEPT_MOST = 6;
/** The kept snapshots, by `root` and sha, the last used last. */
const kept = new Map();
/** The snapshot being made for each repo root and sha, so two calls at once make it once. */
const making = new Map();

/** Keeps `snapshot` as the last used one of its root and sha; the oldest leaves past `KEPT_MOST`. */
function keep(key, snapshot) {
  kept.delete(key);
  kept.set(key, snapshot);
  while (kept.size > KEPT_MOST) {
    kept.delete(kept.keys().next().value);
  }
}

/** The commit sha of `ref` in `root`, or null. */
async function shaOf(root, exec, ref) {
  try {
    const out = await exec('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return String(out ?? '').trim() || null;
  } catch {
    return null;
  }
}

/** A new snapshot of `sha`: the record on disk when it is the HEAD of main (or there is no commit), else memory only. */
async function makeSnapshot(root, exec, sha) {
  if (!sha || sha === (await mainSha(root, exec))) {
    return recordArchitecture({ root, exec, sha: sha ?? undefined });
  }
  return architectureOf(root, { exec, sha });
}

/** Refuses with 400: the name is no local branch. */
function unknownBranch(branch) {
  const error = new Error(`There is no local branch ${JSON.stringify(String(branch))}.`);
  error.status = 400;
  return error;
}

/**
 * The snapshot of the last commit of `branch` in `root` (HEAD, the checked-out branch, with none), made only when that
 * commit has none. `branch` is a name of the local branch list (`branchesOf`): it is checked again here, so no other
 * string reaches git.
 * @param {string} root
 * @param {{ exec?: import('../../health/index.mjs').Exec, branch?: string | null }} [opts]
 */
export async function codebaseOf(root, { exec = execFile, branch = null } = {}) {
  if (branch !== null && !(await branchesOf(root))?.branches.some((one) => one.name === branch)) {
    throw unknownBranch(branch);
  }
  const sha = await shaOf(root, exec, branch === null ? 'HEAD' : `refs/heads/${branch}`);
  const key = `${root}\n${sha}`;
  if (sha && kept.has(key)) {
    const snapshot = kept.get(key);
    keep(key, snapshot);
    return snapshot;
  }
  if (!making.has(key)) {
    const made = makeSnapshot(root, exec, sha).finally(() => making.delete(key));
    making.set(key, made);
  }
  const snapshot = await making.get(key);
  if (snapshot.sha) {
    keep(key, snapshot);
  }
  return snapshot;
}

/**
 * The local branches of `root` with the sha of each, the checked-out one (`current`, null on a detached HEAD), the sha
 * of HEAD (`sha`) and the default branch (`default`: that of `origin/HEAD`, else `main`, when it is a local branch;
 * null with neither). Null in a folder with no `.git`: a git process in the folder keeps Windows from removing it.
 * @param {string} root
 * @returns {Promise<{ sha: string | null, current: string | null, default: string | null,
 *   branches: Array<{ name: string, sha: string }> } | null>}
 */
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

/**
 * The branches of `root` (`branchesOf`), with no wait on the server: the model carries them as `webui.head`, and the
 * page reads the snapshot again when the commit of the branch it shows moves. Null with no `.git`.
 * @param {string} root
 */
export const headOf = (root) => branchesOf(root);

/**
 * The handler of `GET /branches` for the repo `root`: `{ sha, current, default, branches }` (`branchesOf`).
 * @param {{ root: string }} opts
 */
export function branchesRoute({ root }) {
  return async ({ res }) => {
    try {
      reply(res, 200, (await branchesOf(root)) ?? { sha: null, current: null, default: null, branches: [] });
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
}

/**
 * The handler of `GET /codebase` (`?branch=<name>` for a local branch that is not checked out) for the repo `root`:
 * the snapshot, and `lenses` with the findings of the Structure and the Code quality lens, and `fileStates`, the
 * grade, coverage, issues and commits in 90 days of each file. The last two read the quality record of the same commit
 * only: the quality record is of main, so another branch has none. An unknown branch is refused with 400.
 * @param {{ root: string, exec?: import('../../health/index.mjs').Exec }} opts
 * @returns {(request: { res: import('node:http').ServerResponse, url?: URL }) => Promise<void>}
 */
export function codebaseRoute({ root, exec = execFile }) {
  return async ({ res, url }) => {
    try {
      const branch = url?.searchParams.get('branch') || null;
      const snapshot = await codebaseOf(root, { exec, branch });
      const record = lastQualityRecord(root);
      const records = record?.sha === snapshot.sha ? [record] : [];
      const lenses = lensesOf(snapshot, { records });
      const rows = records[0]?.files ?? [];
      const fileStates = Object.fromEntries(
        rows.map(({ file, grade, coverage, issues, churn }) => [file, { grade, coverage, issues, churn }]),
      );
      reply(res, 200, { ...snapshot, branch, lenses, fileStates });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}

/**
 * The handler of `POST /codebase/coverage` for the repo `root`: one coverage run, answered when it ends. A request
 * while one runs gets 409.
 * @param {{ root: string, changed?: () => void }} opts
 */
export function coverageRoute({ root, changed }) {
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const { coverageNote } = await runCoverage(root);
      changed?.();
      reply(res, 200, { note: coverageNote });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
