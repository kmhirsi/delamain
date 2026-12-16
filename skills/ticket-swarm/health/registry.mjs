import { cheatingChecks } from './standards/cheating.mjs';
import { contextChecks } from './context/context.mjs';
import { demonstratorChecks } from './demonstrator/demonstrator.mjs';
import { pipelineChecks } from './runtime/pipeline.mjs';
import { runtimeChecks } from './runtime/runtime.mjs';
import { searchChecks } from './context/search.mjs';
import { standardsChecks } from './standards/standards.mjs';
import { trackerChecks } from './runtime/tracker.mjs';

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

export const WORTH = { pass: 1, warn: 0.5, fail: 0 };

export function summarize(checks) {
  const counted = checks.filter((c) => Object.hasOwn(WORTH, c.status));
  const sum = counted.reduce((total, c) => total + WORTH[c.status], 0);
  return {
    checks,
    score: counted.length > 0 ? Math.round((100 * sum) / counted.length) : 100,
    blocking: checks.filter((c) => c.blocking && c.status === 'fail').length,
  };
}
