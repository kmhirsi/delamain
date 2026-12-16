import { DEFAULT_PIPELINE, defaultPipeline, loadPipeline, resolvePipeline } from './pipeline.mjs';

export function webuiPipeline(pipeline) {
  const stages = Array.isArray(pipeline?.stages) ? pipeline.stages : DEFAULT_PIPELINE.stages;
  const work = stages.find((s) => s.kind === 'work');
  return { workers: (work?.agents ?? []).map((a) => a.role), stages };
}

export function newState(root, sw, { key, base }) {
  const state = { key, base, tickets: {} };
  try {
    state.pipeline = loadPipeline(root, sw);
  } catch (error) {
    console.error(`pipeline not copied: ${error.message}`);
  }
  return state;
}

export const resolveFromCopy = (state, sw, ticket) => resolvePipeline(state?.pipeline ?? defaultPipeline(sw), ticket);

export function profileEvents(noTests, profile) {
  if (noTests && (!profile || profile === 'no-tests')) {
    return [`Tests: none, no tester${profile ? ` (profile ${profile})` : ''}`];
  }
  return profile ? [`profile ${profile}${noTests ? ', no tester' : ''}`] : [];
}

export function ticketPipeline(state, sw, n) {
  const T = state?.tickets[n];
  return T?.pipeline ?? resolveFromCopy(state, sw, { body: T?.noTests ? 'Tests: none' : '' });
}
