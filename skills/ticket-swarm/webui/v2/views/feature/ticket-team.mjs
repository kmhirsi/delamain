import { agentLook } from '../../shell/orb-act.mjs';
import { par, seat, seq } from '../../shell/strand-tree.mjs';
import { checkStages, stageIndex, stagesOf, workersOf } from '../../../agents/webui-stages.mjs';
import { elapsed, stagePlace } from './node.mjs';

const SECOND = 1000;
const MINUTE = 60;

export function shortTime(ms) {
  if (!ms) {
    return '';
  }
  const seconds = Math.round(ms / SECOND);
  return seconds < MINUTE ? `${seconds}s` : `${Math.round(seconds / MINUTE)}m`;
}

export const roleName = (role) =>
  role
    .replaceAll('-', ' ')
    .replace(/^./u, (letter) => letter.toUpperCase())
    .replace(/^Ui\b/u, 'UI');

const idOf = (stage, role, many) => (many ? `${stage.id}:${role}` : stage.id);

function stateOf({ i, at, live, ran }) {
  if (i !== at) {
    return i < at ? 'done' : 'todo';
  }
  return !live && ran ? 'done' : 'now';
}

function agentSeats(stage, roles, { ticket, agents, round, i, at, failed, model }) {
  return roles.map((role) => {
    const live = agents.find((a) => a.role === role);
    const ran = round?.agents?.find((a) => a.role === role);
    const state = failed ? 'done' : stateOf({ i, at, live, ran });
    const time = state === 'now' ? elapsed(ticket.stepAt) : shortTime(ran?.ms);
    return seat({
      id: idOf(stage, role, roles.length > 1),
      role,
      name: roleName(role),
      state,
      failed,
      model: live?.model ?? model,
      agent: live ?? null,
      subs: [state === 'todo' ? '' : time].filter(Boolean),
      ...(live ? agentLook(live) : {}),
    });
  });
}

function mergeSeat(stage, { agents, i, at, failed, model }) {
  const live = agents.find((a) => a.role === 'merger');
  return seat({
    id: stage.id,
    role: 'merger',
    name: 'Merge',
    state: failed ? 'done' : stateOf({ i, at, live }),
    failed,
    dot: !live,
    icon: 'changes',
    model: live?.model ?? model,
    agent: live ?? null,
    ...(live ? agentLook(live) : {}),
  });
}

function gateSeat(stage, { ticket, round, i, at, failed }) {
  const state = failed ? 'done' : stateOf({ i, at });
  const { gate, lockWait } = ticket;
  const spent = shortTime((round?.gates ?? []).reduce((sum, g) => sum + (g.ms ?? 0), 0));
  const known = gate && Number.isFinite(gate.pct);
  const waits = Boolean(lockWait) && !gate;
  return seat({
    id: stage.id,
    role: 'runner',
    name: 'Gates',
    state,
    failed,
    subs: [state === 'now' && known ? `${Math.round(gate.pct)}%` : '', state === 'done' ? spent : ''].filter(Boolean),
    act: waits ? 'waiting' : 'testing',
    progress: state === 'now' && known ? gate.pct / 100 : null,
  });
}

const SEATS = {
  work: (stage, on) => par(...agentSeats(stage, workersOf(on.ticket, on.pipeline), on)),
  review: (stage, on) =>
    par(
      ...agentSeats(
        stage,
        (stage.agents ?? [{ role: 'reviewer' }]).map((a) => a.role),
        on,
      ),
    ),
  merge: mergeSeat,
  gates: gateSeat,
  land: (stage, { i, at }) => seat({ id: 'land', role: 'land', name: 'Land', state: stateOf({ i, at }), dot: true }),
};

function backsOf(history, { stages, pipeline, live }) {
  const sent = history.filter((round) => ['fail', 'soft'].includes(round.verdict));
  return sent.slice(-2).map((round) => {
    const stage = stages[stageIndex(checkStages(pipeline), round.stage, round) + 1];
    const roles = stage.kind === 'review' ? (stage.agents ?? []) : [];
    return {
      from: idOf(stage, roles.at(-1)?.role, roles.length > 1),
      tone: round.verdict === 'fail' ? 'red' : 'amber',
      live: live && round === sent.at(-1),
      text: `Round ${round.round}`,
    };
  });
}

export function ticketTeam(ticket, { agents = [], pipeline = null, done = false } = {}) {
  const history = ticket.history ?? [];
  const round = history.at(-1);
  const [work, land] = ['work', 'land'].map((kind) => stagesOf(pipeline).find((s) => s.kind === kind));
  const stages = [
    work ?? { id: 'build', kind: 'work' },
    ...checkStages(pipeline),
    land ?? { id: 'land', kind: 'land' },
  ];
  const stopped = !done && agents.length === 0 && !ticket.step && ['fail', 'soft'].includes(round?.verdict);
  const place = stopped
    ? stageIndex(checkStages(pipeline), round.stage, round) + 1
    : stagePlace({ ...ticket, pipeline }).at;
  const at = done ? stages.length : place;
  const model = ticket.tier?.model ?? round?.tier?.model ?? ticket.planned;
  const on = { ticket, agents, pipeline, round, at, model };
  const tree = seq(...stages.map((stage, i) => SEATS[stage.kind](stage, { ...on, i, failed: stopped && i === at })));
  return { tree, backs: backsOf(history, { stages, pipeline, live: at === 0 && !stopped }) };
}
