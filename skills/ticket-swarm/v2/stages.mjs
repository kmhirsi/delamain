// What the Web UI reads of the pipeline of a run: its workers and its check stages. No DOM and no Node, so the
// view model and the page both import it.

/**
 * @typedef {{ id: string, kind: string, agents?: { role: string, agent?: string }[], commands?: string[] }} Stage
 * @typedef {{ workers: string[], stages: Stage[] }} WebuiPipeline
 */

/** The loop of today, for a ticket with no pipeline. */
const DEFAULT = {
  workers: ['coder', 'tester'],
  stages: [
    { id: 'build', kind: 'work', agents: [{ role: 'coder' }, { role: 'tester' }] },
    { id: 'merge', kind: 'merge' },
    { id: 'gates', kind: 'gates' },
    { id: 'review', kind: 'review', agents: [{ role: 'reviewer' }] },
    { id: 'land', kind: 'land' },
  ],
};

/** The stage kinds between the work and the land. */
const CHECKS = new Set(['merge', 'gates', 'review']);

/** The stage kind of each runner step of those stages. */
const STEP_KINDS = { merge: 'merge', merger: 'merge', gates: 'gates', review: 'review' };

export const stageKindOf = (step) => STEP_KINDS[step] ?? null;

/** The pipeline of `ticket`: its own resolved one, else that of its run in the view model; null with none. */
export const pipelineOf = (ticket, model) =>
  ticket.pipeline ?? model?.runs?.find((r) => r.key === ticket.run)?.pipeline ?? null;

export const stagesOf = (pipeline) => (pipeline ?? DEFAULT).stages;

/** The merge, gates and review stages, in the order of the pipeline. */
export const checkStages = (pipeline) => stagesOf(pipeline).filter((s) => CHECKS.has(s.kind));

/** The roles that work in parallel. A ticket with `Tests: none` has no tester. */
export function workersOf(ticket, pipeline) {
  const { workers } = pipeline ?? DEFAULT;
  return ticket?.noTests ? workers.filter((role) => role !== 'tester') : workers;
}

/** True when `round` records all the work of `stage`: each reviewer, or each gate command. */
function finished(stage, round) {
  if (stage.kind === 'review') {
    const ran = new Set((round?.agents ?? []).map((a) => a.role));
    return Boolean(stage.agents?.every((a) => ran.has(a.role)));
  }
  const passed = new Set((round?.gates ?? []).filter((g) => g.ok).map((g) => g.cmd));
  return Boolean(stage.commands?.length) && stage.commands.every((c) => passed.has(c));
}

/**
 * The place in `stages` of the stage `name` of `round`, or -1. A closed round names a stage by its id. A running
 * one names a kind: then it is the first stage of that kind with work left.
 */
export function stageIndex(stages, name, round) {
  const own = stages.findIndex((s) => s.id === name);
  if (own !== -1 && round && round.verdict !== 'running') {
    return own;
  }
  const kin = stages.filter((s) => s.kind === name);
  const at = kin.find((s) => !finished(s, round)) ?? kin.at(-1);
  return at ? stages.indexOf(at) : own;
}
