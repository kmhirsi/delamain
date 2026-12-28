import { cheatingChecks } from './standards/cheating.mjs';
import { contextChecks } from './context/context.mjs';
import { demonstratorChecks } from './demonstrator/demonstrator.mjs';
import { pipelineChecks } from './runtime/pipeline.mjs';
import { runtimeChecks } from './runtime/runtime.mjs';
import { setupPrompt } from './setup-prompt.mjs';
import { standardsChecks } from './standards/standards.mjs';
import { testsChecks } from './standards/tests.mjs';
import { trackerChecks } from './runtime/tracker.mjs';
import { viewsChecks } from './context/views.mjs';

export const GROUPS = ['harness', 'tests', 'gates', 'swarm', 'tracker', 'context', 'views', 'custom'];

export const CHECKS = [
  ...runtimeChecks,
  ...testsChecks,
  ...standardsChecks,
  ...cheatingChecks,
  ...pipelineChecks(),
  ...demonstratorChecks,
  ...trackerChecks,
  ...contextChecks,
  ...viewsChecks,
];

export const STATUSES = new Set(['pass', 'warn', 'fail']);

export const counts = (check) => !check.optional && !check.extra && STATUSES.has(check.status);

export const renewed = (checks, fresh) =>
  checks.map((old) => fresh.find((one) => one.id === old.id && one.provider === old.provider) ?? old);

export function summarize(checks) {
  const counted = checks.filter(counts);
  const left = counted.filter((c) => c.status !== 'pass');
  return {
    checks,
    done: counted.length - left.length,
    total: counted.length,
    left: left.length,
    setup: setupPrompt(left),
    blocking: checks.filter((c) => c.blocking && c.status === 'fail').length,
  };
}
