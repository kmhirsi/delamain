// `GET /codebase`: the architecture snapshot of the last HEAD of main (SPEC 5.10). It is made once for each HEAD:
// a later call on the same HEAD takes it from memory, or from `.claude/swarm/architecture.json` after a restart.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { mainSha, recordArchitecture } from '../health/architecture.mjs';
import { lensesOf } from '../health/architecture-findings.mjs';
import { runCoverage } from '../health/coverage-run.mjs';
import { lastQualityRecord } from '../health/quality-history.mjs';
import { execFile } from '../health/index.mjs';
import { guard, reply } from './webui-control.mjs';
import { git } from './webui-git.mjs';

/** The last snapshot of each repo root. */
const kept = new Map();
/** The snapshot being made for each repo root, so two calls at once make it once. */
const making = new Map();

/**
 * The snapshot of the last HEAD of main of `root`, made only when that HEAD has none.
 * @param {string} root
 * @param {{ exec?: import('../health/index.mjs').Exec }} [opts]
 */
export async function codebaseOf(root, { exec = execFile } = {}) {
  const sha = await mainSha(root, exec);
  if (sha && kept.get(root)?.sha === sha) {
    return kept.get(root);
  }
  const key = `${root}\n${sha}`;
  if (!making.has(key)) {
    const made = recordArchitecture({ root, exec, sha: sha ?? undefined }).finally(() => making.delete(key));
    making.set(key, made);
  }
  const snapshot = await making.get(key);
  if (snapshot.sha) {
    kept.set(root, snapshot);
  }
  return snapshot;
}

/**
 * The sha of main in `root` (that of HEAD with no main branch), as `mainSha` finds it, with no wait on the server;
 * null with no commit. The page reads the snapshot again when it changes. A root with no `.git` runs no git: a git
 * process in the folder keeps Windows from removing it.
 * @param {string} root
 */
export async function headOf(root) {
  if (!existsSync(path.join(root, '.git'))) {
    return null;
  }
  const origin = await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD');
  const branch = origin.trim().replace(/^origin\//u, '') || 'main';
  const shaOf = async (ref) => {
    const sha = await git(root, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`);
    return sha.trim();
  };
  return (await shaOf(`refs/heads/${branch}`)) || (await shaOf('HEAD')) || null;
}

/**
 * The handler of `GET /codebase` for the repo `root`: the snapshot, and `lenses` with the findings of the Structure
 * and the Code quality lens, and `fileStates`, the grade, coverage, issues and commits in 90 days of each file. The
 * last two read the quality record of the same HEAD only.
 * @param {{ root: string, exec?: import('../health/index.mjs').Exec }} opts
 * @returns {(request: { res: import('node:http').ServerResponse }) => Promise<void>}
 */
export function codebaseRoute({ root, exec = execFile }) {
  return async ({ res }) => {
    try {
      const snapshot = await codebaseOf(root, { exec });
      const record = lastQualityRecord(root);
      const records = record?.sha === snapshot.sha ? [record] : [];
      const lenses = lensesOf(snapshot, { records });
      const rows = records[0]?.files ?? [];
      const fileStates = Object.fromEntries(
        rows.map(({ file, grade, coverage, issues, churn }) => [file, { grade, coverage, issues, churn }]),
      );
      reply(res, 200, { ...snapshot, lenses, fileStates });
    } catch (error) {
      reply(res, 500, { error: error.message });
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
