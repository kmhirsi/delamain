// The built-in fast checks and the score of a list of checks. `schedule.mjs` adds the slow ones.
import { cheatingChecks } from './standards/cheating.mjs';
import { contextChecks } from './context/context.mjs';
import { demonstratorChecks } from './demonstrator/demonstrator.mjs';
import { pipelineChecks } from './runtime/pipeline.mjs';
import { runtimeChecks } from './runtime/runtime.mjs';
import { searchChecks } from './context/search.mjs';
import { standardsChecks } from './standards/standards.mjs';
import { trackerChecks } from './runtime/tracker.mjs';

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

/** What each status adds to the score. A skipped check does not count. */
export const WORTH = { pass: 1, warn: 0.5, fail: 0 };

/**
 * The result of `checks`. `score` is 0 to 100: a pass counts 1 and a warning half, a skipped,
 * pending or unknown check nothing.
 * `blocking` counts the blocking checks that fail.
 * @param {import('./index.mjs').Checked[]} checks
 * @returns {import('./index.mjs').Health}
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
