import { tierKey } from '../ladder/ladder.mjs';

export const OPTIMIZER_DEFAULTS = Object.freeze({ compactions: 3, failRounds: 3, cost: 15 });

export function optimizerConfig(cfg) {
  const setting = cfg?.swarm?.optimizer;
  if (setting === false) {
    return null;
  }
  return { ...OPTIMIZER_DEFAULTS, ...setting };
}

function checks(T, limits) {
  const attempts = T.attempts ?? [];
  const timeouts = attempts.filter((a) => a.timedOut).length;
  const compactions = Math.max(0, ...attempts.map((a) => a.compactions ?? 0));
  const fails = T.failRounds ?? 0;
  const cost = Math.max(
    T.cost ?? 0,
    attempts.reduce((sum, a) => sum + (a.cost ?? 0), 0),
  );
  return [
    ['timeout', timeouts > 0 ? `${timeouts} of ${attempts.length} agent run(s) timed out` : null],
    ['size', T.unfinished ? 'the review found work left undone because of the ticket size' : null],
    [
      'compactions',
      compactions >= (limits.compactions ?? Infinity)
        ? `an agent run compacted ${compactions} times, at or over the limit of ${limits.compactions}`
        : null,
    ],
    [
      'failRounds',
      fails >= (limits.failRounds ?? Infinity) ? `${fails} FAIL round(s), the limit is ${limits.failRounds}` : null,
    ],
    [
      'cost',
      cost >= (limits.cost ?? Infinity)
        ? `cost $${cost.toFixed(2)}, the limit is $${Number(limits.cost).toFixed(2)}`
        : null,
    ],
  ];
}

export function triggerFor(ticketState, cfg) {
  const limits = optimizerConfig(cfg);
  if (!limits) {
    return null;
  }
  for (const [trigger, reason] of checks(ticketState, limits)) {
    if (reason && !ticketState.triggered?.includes(trigger)) {
      return { trigger, reason };
    }
  }
  return null;
}

function missingParts(child) {
  const missing = [];
  if (!child.acceptance?.length) {
    missing.push('acceptance items');
  }
  if (!child.testSeam?.trim()) {
    missing.push('test seam');
  }
  if (!child.files?.length) {
    missing.push('owned files');
  }
  if (!tierKey(child.model)) {
    missing.push('planned model');
  }
  return missing.map((part) => `child ${child.id}: no ${part}`);
}

function blockersOf(byId, child) {
  const seen = new Set();
  const todo = [...(child.blockedBy ?? [])];
  while (todo.length > 0) {
    const id = todo.pop();
    if (id !== undefined && byId.has(id) && !seen.has(id)) {
      seen.add(id);
      todo.push(...(byId.get(id)?.blockedBy ?? []));
    }
  }
  return seen;
}

function linkErrors(children) {
  const byId = new Map(children.map((c) => [c.id, c]));
  const errors = byId.size < children.length ? ['two children have the same id'] : [];
  for (const child of children) {
    for (const id of child.blockedBy ?? []) {
      if (!byId.has(id)) {
        errors.push(`child ${child.id}: unknown blocked-by link ${id}`);
      }
    }
    if (blockersOf(byId, child).has(child.id)) {
      errors.push(`child ${child.id}: cyclic blocked-by link`);
    }
  }
  return errors;
}

function fileErrors(children) {
  const byId = new Map(children.map((c) => [c.id, c]));
  const errors = [];
  for (const [i, a] of children.entries()) {
    for (const b of children.slice(i + 1)) {
      if (!blockersOf(byId, a).has(b.id) && !blockersOf(byId, b).has(a.id)) {
        const shared = [...new Set(a.files)].filter((file) => b.files?.includes(file));
        errors.push(...shared.map((file) => `children ${a.id} and ${b.id}: both own ${file} with no blocked-by order`));
      }
    }
  }
  return errors;
}

export function checkSplit(source, children) {
  const covered = new Set(
    children.flatMap((c) => [...(c.acceptance ?? []), ...(c.covers ?? [])]).map((item) => item.trim()),
  );
  const uncovered = source.acceptance.filter((item) => !covered.has(item.trim()));
  return [
    ...children.flatMap((c) => missingParts(c)),
    ...uncovered.map((item) => `no child covers the acceptance item: ${item}`),
    ...linkErrors(children),
    ...fileErrors(children),
  ];
}
