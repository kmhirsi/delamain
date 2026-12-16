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

const CHECKS = new Set(['merge', 'gates', 'review']);

const STEP_KINDS = { merge: 'merge', merger: 'merge', gates: 'gates', review: 'review' };

export const stageKindOf = (step) => STEP_KINDS[step] ?? null;

export const pipelineOf = (ticket, model) =>
  ticket.pipeline ?? model?.runs?.find((r) => r.key === ticket.run)?.pipeline ?? null;

export const stagesOf = (pipeline) => (pipeline ?? DEFAULT).stages;

export const checkStages = (pipeline) => stagesOf(pipeline).filter((s) => CHECKS.has(s.kind));

export function workersOf(ticket, pipeline) {
  const { workers } = pipeline ?? DEFAULT;
  return ticket?.noTests ? workers.filter((role) => role !== 'tester') : workers;
}

function finished(stage, round) {
  if (stage.kind === 'review') {
    const ran = new Set((round?.agents ?? []).map((a) => a.role));
    return Boolean(stage.agents?.every((a) => ran.has(a.role)));
  }
  const passed = new Set((round?.gates ?? []).filter((g) => g.ok).map((g) => g.cmd));
  return Boolean(stage.commands?.length) && stage.commands.every((c) => passed.has(c));
}

export function stageIndex(stages, name, round) {
  const own = stages.findIndex((s) => s.id === name);
  if (own !== -1 && round && round.verdict !== 'running') {
    return own;
  }
  const kin = stages.filter((s) => s.kind === name);
  const at = kin.find((s) => !finished(s, round)) ?? kin.at(-1);
  return at ? stages.indexOf(at) : own;
}
