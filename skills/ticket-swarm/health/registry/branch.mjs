import '../../../update-gh-board/path-only.mjs';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { runChecks } from '../index.mjs';
import { summarize } from '../registry.mjs';
import { pipelineChecks } from '../runtime/pipeline.mjs';
import { execFile } from './shared.mjs';

const GROUPS = new Set(['context', 'custom', 'views', 'gates']);

const IDS = new Set(['board-config', 'pipeline-file', 'ui-check']);

export const ofBranch = (check) => GROUPS.has(check.group) || IDS.has(check.id) || check.id.startsWith('pipeline-');

export function branchHealth(own, live) {
  const mine = own.checks.filter(ofBranch);
  const ids = new Set(mine.map((c) => c.id));
  const machine = (live?.checks ?? [])
    .filter((c) => !ofBranch(c) && !ids.has(c.id))
    .map((c) => Object.assign(structuredClone(c), { machine: true }));
  return { ...summarize([...mine, ...machine]), warnings: live?.warnings ?? [], harnesses: live?.harnesses ?? [] };
}

export function branchRows({ root, exec = execFile }) {
  const pipeline = pipelineChecks({ root, exec }).map((c) => c.id);
  const only = [...GROUPS, ...IDS, ...pipeline];
  const { checks } = runChecks({ root, exec, only });
  return { checks: checks.filter(ofBranch) };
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
  const [root] = process.argv.slice(2);
  process.stdout.write(JSON.stringify(branchRows({ root: path.resolve(root) })));
}
