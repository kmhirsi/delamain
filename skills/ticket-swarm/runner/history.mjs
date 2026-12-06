// The history of a ticket's rounds, kept in its state: `history`, oldest first. It records the loop and steers
// nothing. `webui-history.mjs` reads it.

/** The stage of a round that each runner step belongs to; other steps (squash, none) belong to no round. */
const STAGES = {
  code: 'build',
  test: 'build',
  'code+test': 'build',
  merge: 'merge',
  merger: 'merge',
  gates: 'gates',
  review: 'review',
};

/** The round that still runs, or null. */
function running(T) {
  const last = T?.history?.at(-1);
  return last?.verdict === 'running' ? last : null;
}

/**
 * End the running round, if one is. `verdict` is 'pass', 'fail' (it climbs the ladder or stops the ticket) or
 * 'soft'. A round that did not pass names the stage it was in, or `stage`.
 */
export function closeRound(T, verdict, stage) {
  const round = running(T);
  if (!round) {
    return;
  }
  round.verdict = verdict;
  round.stage = verdict === 'pass' ? null : (stage ?? round.stage ?? 'build');
  round.endedAt = new Date().toISOString();
}

/**
 * Start round `T.rounds` at `tier`. A round that a stop or a restart cut goes on in its entry; a round with a
 * verdict of the gates or the review keeps its entry, also when its number runs again.
 */
export function openRound(T, { model, effort }) {
  const last = T.history?.at(-1);
  const cut = last?.verdict === 'running' || (last?.verdict === 'fail' && last.findings.length === 0);
  if (cut && last.round === T.rounds) {
    Object.assign(last, { tier: { model, effort }, verdict: 'running', endedAt: null });
    return;
  }
  closeRound(T, 'fail'); // a restart left it: the ticket counted a new round
  T.history ??= [];
  T.history.push({
    round: T.rounds,
    tier: { model, effort },
    verdict: 'running',
    stage: null,
    startedAt: new Date().toISOString(),
    endedAt: null,
    agents: [],
    gates: [],
    findings: [],
  });
}

/** The runner moved to `step`: the running round is in its stage. */
export function noteStep(T, step) {
  const round = running(T);
  if (round && STAGES[step]) {
    round.stage = STAGES[step];
  }
}

/** Do `work` without a move of the running round's stage: the round was cut before that work. */
export async function keepStage(T, work) {
  const round = running(T);
  const stage = round?.stage;
  await work();
  if (round) {
    round.stage = stage;
  }
}

/** Add an agent run to the last round: the merger and the optimizer also work after its verdict. */
export function recordAgent(T, agent) {
  T?.history?.at(-1)?.agents.push(agent);
}

/** The gates of the running round start again. */
export function resetGates(T) {
  const round = running(T);
  if (round) {
    round.gates = [];
  }
}

/** The check stages (ids) that the running round skips: `recheck: from-failed` starts at the one that failed. */
export function recordSkipped(T, ids) {
  const round = running(T);
  if (round && ids.length > 0) {
    round.skipped = ids;
  } else if (round) {
    delete round.skipped;
  }
}

export function recordGate(T, gate) {
  running(T)?.gates.push(gate);
}

/**
 * Keep the findings of the running round, with the acceptance item that a finding names as unmet. A repo gate
 * finding has no size, so no severity.
 */
export function recordFindings(T, findings) {
  const round = running(T);
  if (round) {
    round.findings = findings.map((f) => ({
      role: f.role,
      severity: f.size ?? null,
      text: `${f.file}${f.line ? `:${f.line}` : ''}: ${f.problem}`,
      ...(f.acceptance ? { acceptance: f.acceptance } : {}),
    }));
  }
}
