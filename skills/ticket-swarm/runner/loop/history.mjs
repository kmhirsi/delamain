const STAGES = {
  code: 'build',
  test: 'build',
  'code+test': 'build',
  merge: 'merge',
  merger: 'merge',
  gates: 'gates',
  review: 'review',
};

function running(T) {
  const last = T?.history?.at(-1);
  return last?.verdict === 'running' ? last : null;
}

export function closeRound(T, verdict, stage) {
  const round = running(T);
  if (!round) {
    return;
  }
  round.verdict = verdict;
  round.stage = verdict === 'pass' ? null : (stage ?? round.stage ?? 'build');
  round.endedAt = new Date().toISOString();
}

export function openRound(T, { model, effort }) {
  const last = T.history?.at(-1);
  const cut = last?.verdict === 'running' || (last?.verdict === 'fail' && last.findings.length === 0);
  if (cut && last.round === T.rounds) {
    Object.assign(last, { tier: { model, effort }, verdict: 'running', endedAt: null });
    return;
  }
  closeRound(T, 'fail');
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

export function noteStep(T, step) {
  const round = running(T);
  if (round && STAGES[step]) {
    round.stage = STAGES[step];
  }
}

export async function keepStage(T, work) {
  const round = running(T);
  const stage = round?.stage;
  await work();
  if (round) {
    round.stage = stage;
  }
}

export function recordAgent(T, agent) {
  T?.history?.at(-1)?.agents.push(agent);
}

export function resetGates(T) {
  const round = running(T);
  if (round) {
    round.gates = [];
  }
}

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
