import { par, seat, seq } from '../../shell/strand-tree.mjs';
import { shortTime } from '../feature/ticket-team.mjs';
import { since } from './facts.mjs';

const STEPS = ['catchup', 'tests', 'ci', 'ready', 'merged'];
const PASSED = new Set(['pass', 'skipping']);

const stateAt = (i, at) => {
  if (i === at) {
    return 'now';
  }
  return i < at ? 'done' : 'todo';
};

export const checksOf = (landing) => {
  const checks = landing.checks ?? [];
  return { all: checks.length, passed: checks.filter((c) => PASSED.has(c.bucket)).length };
};

function ciSeat(landing, at) {
  const { all, passed } = checksOf(landing);
  const ended = all > 0 && passed === all;
  const state = at === 2 && ended ? 'done' : stateAt(2, at);
  const failed = (landing.checks ?? []).some((c) => c.bucket === 'fail');
  return seat({
    id: 'ci',
    role: 'runner',
    name: 'CI',
    state,
    failed,
    act: 'testing',
    progress: state === 'now' && all > 0 ? passed / all : null,
    subs: all > 0 && state !== 'todo' ? [`${passed} of ${all}`] : [],
  });
}

function demoSeat(landing, at) {
  const { state: own, since: from, verdict } = landing.demo ?? {};
  const ended = at === 2 && own === 'done';
  const state = ended ? 'done' : stateAt(2, at);
  return seat({
    id: 'demo',
    role: 'demonstrator',
    name: 'Demo',
    state,
    failed: ended && ['GAPS', 'BLOCKED'].includes(verdict),
    model: 'tier3',
    act: own === 'run' && from ? 'browsing' : 'waiting',
    subs: state === 'now' && from ? [since(from)].filter(Boolean) : [],
  });
}

function shotsSeat({ shots }, at) {
  const { state: own, since: from } = shots;
  const ended = own !== 'run';
  const state = at === 2 && ended ? 'done' : stateAt(2, at);
  return seat({
    id: 'shots',
    role: 'runner',
    name: 'Screens',
    state,
    failed: own === 'failed',
    act: 'browsing',
    subs: state === 'now' && from ? [since(from)].filter(Boolean) : [],
  });
}

function fixedText(landing, going) {
  const n = landing.fixes?.length ?? 0;
  if (n === 0) {
    return null;
  }
  return `${n} ${n === 1 ? 'gap' : 'gaps'}, ${going ? 'fixing' : 'fixed'}`;
}

export function landingTeam(landing, { merger = null, gate = null } = {}) {
  const at = STEPS.indexOf(landing.step);
  const fixing = landing.state === 'fixing';
  const stopped = ['held', 'failed'].includes(landing.state);
  const back = fixedText(landing, fixing);
  const step = (i) => (stopped && i === at ? 'done' : stateAt(i, at));
  const tree = seq(
    seat({
      id: 'catchup',
      role: 'merger',
      name: 'Catch up',
      state: step(0),
      failed: stopped && at === 0,
      model: merger?.model ?? 'tier2',
      act: 'writing',
      dot: !merger,
      icon: 'branch',
    }),
    seat({
      id: 'gates',
      role: 'runner',
      name: 'Gates',
      state: step(1),
      failed: stopped && at === 1,
      act: 'testing',
      progress: at === 1 && Number.isFinite(gate?.pct) ? gate.pct / 100 : null,
      subs: at === 1 && Number.isFinite(gate?.pct) ? [`${Math.round(gate.pct)}%`] : [],
    }),
    par(...[ciSeat(landing, at), demoSeat(landing, at), landing.shots ? shotsSeat(landing, at) : null].filter(Boolean)),
    seat({ id: 'you', name: 'You', dot: true, icon: 'eye', state: at < 3 ? 'todo' : stateAt(3, at) }),
  );
  return { tree, backs: back ? [{ from: 'demo', tone: 'amber', text: back, live: fixing }] : [] };
}

export function humanTeam(ticket, done = false) {
  const { state, since: from, ms, gaps = 0, fixes = [] } = ticket.demo ?? {};
  const ran = ['pass', 'gaps', 'blocked'].includes(state);
  const open = fixes.length > 0;
  const lit = state === 'run' ? 'now' : 'todo';
  const time = state === 'run' ? since(from) : shortTime(ms);
  const tree = seq(
    seat({
      id: 'demo',
      role: 'demonstrator',
      name: 'Demo',
      state: ran || done ? 'done' : lit,
      failed: state === 'blocked',
      model: 'tier3',
      act: 'browsing',
      subs: [time].filter(Boolean),
    }),
    seat({
      id: 'you',
      name: 'You',
      dot: true,
      icon: 'eye',
      state: { true: 'done' }[done] ?? (ran && !open ? 'now' : 'todo'),
    }),
  );
  const count = open ? fixes.length : gaps;
  const word = count === 1 ? 'gap' : 'gaps';
  const text = open ? `${count} ${word}, fixing` : `${count} ${word}`;
  return { tree, backs: count > 0 ? [{ from: 'demo', tone: 'amber', text, live: open }] : [] };
}
