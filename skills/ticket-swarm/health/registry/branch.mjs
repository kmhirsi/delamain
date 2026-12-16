import { realpathSync } from 'node:fs';
import path from 'node:path';
import { runChecks } from '../index.mjs';
import { summarize } from '../registry.mjs';
import { pipelineChecks } from '../runtime/pipeline.mjs';
import { ciOnBranch } from '../standards/standards.mjs';
import { execFile } from './shared.mjs';

const GROUPS = new Set(['context', 'custom']);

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

const MAIN_ONLY = new Set(['ci-main', 'repo-gates', 'tests-ran']);

export const ofBranch = (check) => GROUPS.has(check.group) || IDS.has(check.id) || check.id.startsWith('pipeline-');

export function branchHealth(own, live) {
  const mine = own.checks.filter((c) => ofBranch(c) || c.id === 'ci-branch');
  const ids = new Set(mine.map((c) => c.id));
  const machine = (live?.checks ?? [])
    .filter((c) => !ofBranch(c) && !MAIN_ONLY.has(c.id) && !ids.has(c.id))
    .map((c) => Object.assign(structuredClone(c), { machine: true }));
  return { ...summarize([...mine, ...machine]), warnings: live?.warnings ?? [] };
}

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
