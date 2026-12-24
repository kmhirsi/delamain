import { cheatingChecks } from './standards/cheating.mjs';
import { contextChecks } from './context/context.mjs';
import { demonstratorChecks } from './demonstrator/demonstrator.mjs';
import { pipelineChecks } from './runtime/pipeline.mjs';
import { runtimeChecks } from './runtime/runtime.mjs';
import { standardsChecks } from './standards/standards.mjs';
import { trackerChecks } from './runtime/tracker.mjs';
import { viewsChecks } from './context/views.mjs';

export const GROUPS = ['harness', 'gates', 'swarm', 'tracker', 'context', 'views', 'custom'];

export const CHECKS = [
  ...runtimeChecks,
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

export function summarize(checks) {
  const counted = checks.filter(counts);
  const done = counted.filter((c) => c.status === 'pass').length;
  return {
    checks,
    done,
    total: counted.length,
    left: counted.length - done,
    blocking: checks.filter((c) => c.blocking && c.status === 'fail').length,
  };
}
