// The optimizer decisions: when to start it, and whether a proposed split is valid. Pure.
// A ticket that is too big (timeout, compactions, cost, work left undone) is split: its model is not raised for that.
import { MODELS } from '../ladder/ladder.mjs';

/**
 * @typedef {{ compactions?: number, timedOut?: boolean, cost?: number }} Attempt one agent run
 */

/**
 * The ticket state a trigger reads. `triggered` lists the triggers that already started the optimizer.
 * `unfinished`: the last review failed on work left undone because of the ticket size.
 * @typedef {{ attempts?: Attempt[], failRounds?: number, cost?: number, unfinished?: boolean,
 *   triggered?: string[] }} TicketState
 */

/**
 * `swarm.optimizer` of the board config. An omitted limit takes its default (`OPTIMIZER_DEFAULTS`); `false` turns the
 * optimizer off. A timeout and a size FAIL always trigger.
 * @typedef {{ compactions?: number, failRounds?: number, cost?: number }} Limits
 */

/** The limits of a repo that sets no `swarm.optimizer` key, or an object that names only some of them. */
export const OPTIMIZER_DEFAULTS = Object.freeze({ compactions: 3, failRounds: 3, cost: 15 });

/**
 * The optimizer settings of a board config: the defaults, with the keys of `swarm.optimizer` on top. The optimizer
 * is on unless the config sets `swarm.optimizer` to `false`.
 * @param {{ swarm?: { optimizer?: Limits | false } }} cfg the board config
 * @returns {Limits | null} the merged settings, or null when the optimizer is off
 */
export function optimizerConfig(cfg) {
  const setting = cfg?.swarm?.optimizer;
  if (setting === false) {
    return null;
  }
  return { ...OPTIMIZER_DEFAULTS, ...setting };
}

/** @typedef {'timeout' | 'size' | 'compactions' | 'failRounds' | 'cost'} TriggerName */

/**
 * A sub-ticket of a proposed split. `covers` lists source acceptance items it takes over in other words;
 * `blockedBy` lists the `id` of sibling sub-tickets.
 * @typedef {{ id: string | number, acceptance?: string[], covers?: string[], testSeam?: string,
 *   files?: string[], model?: string, blockedBy?: (string | number)[] }} Child
 */

/**
 * @param {TicketState} T
 * @param {Limits} limits
 * @returns {[TriggerName, string | null][]} each trigger with its reason, or null when it does not fire
 */
function checks(T, limits) {
  const attempts = T.attempts ?? [];
  const timeouts = attempts.filter((a) => a.timedOut).length;
  const compactions = Math.max(0, ...attempts.map((a) => a.compactions ?? 0));
  const fails = T.failRounds ?? 0;
  // The ticket total can miss a timed-out attempt, and the attempts can miss an older run.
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

/**
 * The first trigger that fires and has not started the optimizer on this ticket yet, or null.
 * @param {TicketState} ticketState
 * @param {{ swarm?: { optimizer?: Limits | false } }} cfg the board config
 * @returns {{ trigger: TriggerName, reason: string } | null}
 */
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

/** @param {Child} child */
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
  if (!MODELS.includes(String(child.model).toLowerCase())) {
    missing.push('planned model');
  }
  return missing.map((part) => `child ${child.id}: no ${part}`);
}

/**
 * Every child that `child` waits for, directly or through another child.
 * @param {Map<string | number, Child>} byId
 * @param {Child} child
 */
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

/** @param {Child[]} children */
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

/** @param {Child[]} children */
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

/**
 * The errors of a proposed split of `source` into `children`; none when it is valid. A source acceptance item is
 * covered when a child has it, word for word, in `acceptance` or `covers`.
 * @param {{ acceptance: string[] }} source
 * @param {Child[]} children
 * @returns {string[]}
 */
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
