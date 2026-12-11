// The health check registry: is a repo ready for agents. Run it as a program with the repo root to print the
// result as JSON; the Web UI server does that, so no check blocks it.
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { cachedModels } from '../providers/model-list.mjs';
import { listExec } from '../runner/interface-processes.mjs';
import { cheatingChecks } from './standards/cheating.mjs';
import { configNotes } from './registry/config-notes.mjs';
import { contextChecks } from './context/context.mjs';
import { customChecks } from './registry/custom.mjs';
import { demonstratorChecks } from './demonstrator/demonstrator.mjs';
import { hygieneWarnings } from './hygiene/hygiene.mjs';
import { modelsListed } from './runtime/models-listed.mjs';
import { pipelineChecks } from './runtime/pipeline.mjs';
import { withReviews } from './context/review.mjs';
import { defaultProvider, providerSet, runtimeChecks } from './runtime/runtime.mjs';
import { searchChecks } from './context/search.mjs';
import { configOf, execFile } from './registry/shared.mjs';
import { standardsChecks } from './standards/standards.mjs';
import { trackerChecks } from './runtime/tracker.mjs';

/**
 * @typedef {(cmd: string, args: string[], options?: object) => string} Exec runs a program and throws when it
 *   fails
 * @typedef {{ command?: string, skill?: string, open?: string }} Fix
 * @typedef {{ status: 'pass' | 'warn' | 'fail' | 'skip' | 'pending' | 'unknown', detail: string, fix?: Fix,
 *   url?: string }} Outcome `pending` and `unknown` are of the repo gates in CI
 * @typedef {{ id: string, group: string, title: string, blocking: boolean, perProvider?: boolean,
 *   run: (root: string, tools: { exec: Exec, now?: () => number, provider?: string, named?: boolean }) => Outcome }} Check
 * @typedef {Omit<Check, 'run' | 'perProvider'> & Outcome & { provider?: string }} Checked
 *
 * A check with `perProvider` (agent-cli, plan-usage, agent-definitions, webui-skills) runs once for each Provider
 * of `providerSet`. Each of its outcomes keeps the check `id` and names its Provider id in a `provider` field.
 * @typedef {{ checks: Checked[], score: number, blocking: number,
 *   warnings?: import('./hygiene/hygiene.mjs').HealthWarning[] }} Health
 */

/**
 * The built-in fast checks; `schedule.mjs` adds the slow ones, the repo gates and the
 * test count. A repo adds its own in
 * `swarm.health` of its board config.
 */
export const CHECKS = [
  ...contextChecks,
  ...searchChecks,
  ...standardsChecks,
  ...cheatingChecks,
  ...trackerChecks,
  ...runtimeChecks,
  ...pipelineChecks(),
  ...demonstratorChecks,
];

/**
 * The checks that block a start on a named Provider: its CLI and its skills. A per-Provider check blocks only for
 * the lead Provider: the named one, else the default.
 */
export const PROVIDER_CHECKS = ['agent-cli', 'webui-skills'];

/** The cached model list of a Provider, never waiting on its CLI. */
const cachedList = (adapter, cfg) => cachedModels(adapter, cfg, { exec: listExec }).models;

/** What each status adds to the score. A skipped check does not count. */
const WORTH = { pass: 1, warn: 0.5, fail: 0 };

export { execFile };

// The names the Web UI server takes from the checks, so it reaches them through this registry.
export { configOf };
export { lensesOf } from './architecture/architecture-findings.mjs';
export { STANDARDS } from './standards/cheating.mjs';
export { adrFiles } from './context/context.mjs';
export { goneOf, readMap } from './architecture/map-reader.mjs';
export { pipelineSteps } from './runtime/pipeline.mjs';
export { lastQualityRecord } from './quality/quality-history.mjs';
export { installCommand, missingSkills } from './runtime/runtime.mjs';

/** @returns {Checked} */
function checked({ id, group, title, blocking, run: runCheck }, root, tools, extra = {}) {
  const named = Boolean(tools.named ?? tools.provider) && PROVIDER_CHECKS.includes(id);
  const head = { id, group, title, blocking: blocking || named, ...extra };
  try {
    const outcome = runCheck(root, tools);
    if (outcome.status !== 'skip' && !Object.hasOwn(WORTH, outcome.status)) {
      throw new Error(`unknown status "${outcome.status}"`);
    }
    return { ...head, ...outcome };
  } catch (error) {
    const detail = String(error.stderr || error.message || error).trim();
    return { ...head, status: 'fail', detail };
  }
}

/**
 * The result of `checks`. `score` is 0 to 100: a pass counts 1 and a warning half, a skipped,
 * pending or unknown check nothing.
 * `blocking` counts the blocking checks that fail.
 * @param {Checked[]} checks
 * @returns {Health}
 */
export function summarize(checks) {
  const counted = checks.filter((c) => Object.hasOwn(WORTH, c.status));
  const sum = counted.reduce((total, c) => total + WORTH[c.status], 0);
  return {
    checks,
    score: counted.length > 0 ? Math.round((100 * sum) / counted.length) : 100,
    blocking: checks.filter((c) => c.blocking && c.status === 'fail').length,
  };
}

/**
 * Runs the checks of the repo `root`. `only` keeps the checks with one of these ids or groups. The per-Provider
 * checks run for each Provider of `providerSet`, and block only for the default one. A named `provider` (a start on
 * it) runs them for that Provider alone, and makes its `PROVIDER_CHECKS` blocking. `warnings` are outside the
 * score; `statfs` reads the free disk space for them. A context doc row has the cached verdict of its review.
 * @param {{ root: string, exec?: Exec, now?: () => number, only?: string | string[], provider?: string,
 *   statfs?: typeof import('node:fs').statfsSync }} opts
 * @returns {Health}
 */
export function runChecks({ root, exec = execFile, now, only, provider, statfs }) {
  const wanted = only && new Set([only].flat());
  // The rows of the repo's pipeline (a row per unit) join the static checks; the file check is already in CHECKS.
  const known = new Set(CHECKS.map((c) => c.id));
  const pipeline = pipelineChecks({ root, exec }).filter((c) => !known.has(c.id));
  const listed = modelsListed(root, configOf(root), { models: cachedList });
  const all = [...CHECKS, ...pipeline, ...listed, ...customChecks(root)];
  const asked = all.filter((c) => !wanted || wanted.has(c.id) || wanted.has(c.group));
  let set = null;
  const providers = () => (set ??= providerSet(root, { exec, provider }));
  const lead = provider || defaultProvider(root);
  const outcomes = asked.flatMap((c) => {
    if (!c.perProvider) {
      return [checked(c, root, { exec, now, provider })];
    }
    return providers().map((id) => {
      const head = id === lead ? c : { ...c, blocking: false };
      return checked(head, root, { exec, provider: id, named: Boolean(provider) && id === lead }, { provider: id });
    });
  });
  // A cached review verdict of a doc counts in place of its fast check.
  const health = summarize(withReviews(root, outcomes, { provider }));
  return {
    ...health,
    warnings: [...hygieneWarnings(root, { exec, statfs, wanted }), ...configNotes(root, { wanted })],
  };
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
  const options = { provider: { type: 'string' }, only: { type: 'string' } };
  const { values, positionals } = parseArgs({ options, allowPositionals: true });
  const root = path.resolve(positionals[0] ?? '.');
  const health = runChecks({ root, provider: values.provider, only: values.only?.split(',') });
  process.stdout.write(JSON.stringify(health));
}
