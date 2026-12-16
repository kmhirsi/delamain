// The health checks of a branch that is not checked out (SPEC 5.8): the checks that read the files of the branch run
// on its tree (`webui/server/webui-tree.mjs`), CI is read for that branch, and every other row is of this machine (the
// logins, the Providers, the search server, the board) and comes from the live checks of the checkout. Run it as a
// program with the tree, the branch and its commit: it prints the rows of the branch as one JSON line.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { runChecks } from '../index.mjs';
import { summarize } from '../registry.mjs';
import { pipelineChecks } from '../runtime/pipeline.mjs';
import { ciOnBranch } from '../standards/standards.mjs';
import { execFile } from './shared.mjs';

/** The groups whose every check reads the files of the branch. */
const GROUPS = new Set(['context', 'custom']);

/** The other checks that read the files of the branch: the gates config, the pipeline and the UI check. */
const IDS = new Set([
  'mcp-config',
  'git-hooks',
  'gates-cover',
  'lint-strict',
  'suppressions',
  'coding-standards-doc',
  'board-config',
  'pipeline-file',
  'ui-check',
]);

/** The rows about CI and the tests of main: a branch has its own CI row in their place. */
const MAIN_ONLY = new Set(['ci-main', 'repo-gates', 'tests-ran']);

/** Whether the check `check` reads the files of the branch, so that another branch gives another result. */
export const ofBranch = (check) => GROUPS.has(check.group) || IDS.has(check.id) || check.id.startsWith('pipeline-');

/**
 * The health of a branch: its own rows, then the rows of this machine from the live health `live`, each marked
 * `machine`. The warnings (leftovers, disk) are of this machine too.
 * @param {{ checks: import('../index.mjs').Checked[] }} own the rows the program printed
 * @param {import('../index.mjs').Health | null} live
 * @returns {import('../index.mjs').Health}
 */
export function branchHealth(own, live) {
  const mine = own.checks.filter((c) => ofBranch(c) || c.id === 'ci-branch');
  const ids = new Set(mine.map((c) => c.id));
  const machine = (live?.checks ?? [])
    .filter((c) => !ofBranch(c) && !MAIN_ONLY.has(c.id) && !ids.has(c.id))
    .map((c) => Object.assign(structuredClone(c), { machine: true }));
  return { ...summarize([...mine, ...machine]), warnings: live?.warnings ?? [] };
}

/** The rows of the branch `branch` at `sha`, read in its tree `root`. */
export function branchRows({ root, branch, sha, exec = execFile }) {
  const pipeline = pipelineChecks({ root, exec }).map((c) => c.id);
  const only = [...GROUPS, ...IDS, ...pipeline];
  const { checks } = runChecks({ root, exec, only });
  const ci = { id: 'ci-branch', group: 'standards', title: `CI on ${branch}`, blocking: false };
  return { checks: [...checks.filter(ofBranch), { ...ci, ...ciOnBranch(root, branch, sha, { exec }) }] };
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
  const [root, branch, sha] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(branchRows({ root: path.resolve(root), branch, sha })));
}
