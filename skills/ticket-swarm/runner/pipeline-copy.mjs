// The pipeline a run keeps: its copy in the state, and the resolved one of each ticket.
import { DEFAULT_PIPELINE, defaultPipeline, loadPipeline, resolvePipeline } from './pipeline.mjs';

/**
 * @typedef {{ id: string, kind: string, agents?: { role: string, agent?: string }[], commands?: string[] }} Stage
 * @typedef {{ workers: string[], stages: Stage[] }} WebuiPipeline
 */

/**
 * What the Web UI draws of a pipeline copy: the roles of its `work` stage and its stages; the default with no copy.
 * @returns {WebuiPipeline}
 */
export function webuiPipeline(pipeline) {
  const stages = Array.isArray(pipeline?.stages) ? pipeline.stages : DEFAULT_PIPELINE.stages;
  const work = stages.find((s) => s.kind === 'work');
  return { workers: (work?.agents ?? []).map((a) => a.role), stages };
}

/**
 * The state of a new run, with its copy of the pipeline: a later change of the file applies to later runs.
 * A broken file gives no copy, so gc and stop paths work (`run` and `ticket` refuse it).
 */
export function newState(root, sw, { key, base }) {
  const state = { key, base, tickets: {} };
  try {
    state.pipeline = loadPipeline(root, sw);
  } catch (error) {
    console.error(`pipeline not copied: ${error.message}`);
  }
  return state;
}

/** The pipeline of `ticket` (`{ body, labels }`), from the copy of the run; from the default with no copy. */
export const resolveFromCopy = (state, sw, ticket) => resolvePipeline(state?.pipeline ?? defaultPipeline(sw), ticket);

/** The event that names the profile of a ticket and says that it has no tester; no event with neither. */
export function profileEvents(noTests, profile) {
  if (noTests && (!profile || profile === 'no-tests')) {
    return [`Tests: none, no tester${profile ? ` (profile ${profile})` : ''}`];
  }
  return profile ? [`profile ${profile}${noTests ? ', no tester' : ''}`] : [];
}

/** The resolved pipeline of ticket `n`: the one in its state, else that of the run, with `T.noTests`. */
export function ticketPipeline(state, sw, n) {
  const T = state?.tickets[n]; // makes no state entry
  return T?.pipeline ?? resolveFromCopy(state, sw, { body: T?.noTests ? 'Tests: none' : '' });
}
