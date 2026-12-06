// `GET /codebase`: the architecture snapshot of the last HEAD of main (SPEC 5.10). It is made once for each HEAD:
// a later call on the same HEAD takes it from memory, or from `.claude/swarm/architecture.json` after a restart.
import { mainSha, recordArchitecture } from '../health/architecture.mjs';
import { lensesOf } from '../health/architecture-findings.mjs';
import { lastQualityRecord } from '../health/quality-history.mjs';
import { execFile } from '../health/index.mjs';
import { reply } from './webui-control.mjs';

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
 * The handler of `GET /codebase` for the repo `root`: the snapshot, and `lenses` with the findings of the Structure
 * and the Code quality lens. The quality findings read the quality record of the same HEAD only.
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
      reply(res, 200, { ...snapshot, lenses });
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
}
