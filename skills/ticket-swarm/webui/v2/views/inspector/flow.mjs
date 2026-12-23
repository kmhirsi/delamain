import { h, s } from '../../shell/dom.mjs';
import { layoutOf, SIZES } from './flow-layout.mjs';
import { isDone } from '../map/lanes.mjs';
import { orb } from '../../shell/marks.mjs';
import { agentLook } from '../../shell/orb-act.mjs';
import { checkStages, stageIndex, workersOf } from '../../../agents/webui-stages.mjs';

function namedRoles(workers, round) {
  const names = new Set((round.findings ?? []).flatMap(({ role }) => (workers.includes(role) ? [role] : workers)));
  return workers.filter((role) => names.has(role));
}

function launched(workers, previous) {
  const named = previous ? namedRoles(workers, previous) : [];
  return named.length > 0 ? named : workers;
}

function workerState(ticket, role, workers) {
  const history = ticket.history ?? [];
  const round = history.at(-1);
  if (!round) {
    return isDone(ticket) ? 'done' : 'todo';
  }
  const ran = (round.agents ?? []).some((agent) => agent.role === role);
  const previous = history.slice(0, -1).findLast((r) => r.findings?.length);
  const asked = launched(workers, previous).includes(role);
  const building = round.verdict === 'running' && (round.stage ?? 'build') === 'build';
  if (building) {
    if ((ticket.agents ?? []).some((agent) => agent.role === role)) {
      return 'active';
    }
    if (ran) {
      return 'done';
    }
    return asked ? 'active' : 'skip';
  }
  return ran || asked ? 'done' : 'skip';
}

function stageState(ticket, stages, own) {
  if (isDone(ticket) || ticket.step === 'squash') {
    return 'done';
  }
  const round = ticket.history?.at(-1);
  if (!round) {
    return 'todo';
  }
  if (round.verdict === 'pass') {
    return 'done';
  }
  const at = stageIndex(stages, round.stage, round);
  if (own < at) {
    return 'done';
  }
  return own === at && round.verdict === 'running' ? 'active' : 'todo';
}

function landState(ticket) {
  if (isDone(ticket)) {
    return 'done';
  }
  return ticket.step === 'squash' ? 'active' : 'todo';
}

function backsOf(round, { workers, stages }) {
  const failed = round.verdict === 'fail' || round.verdict === 'soft';
  const from = failed ? stages[stageIndex(stages, round.stage, round)]?.id : null;
  if (!from) {
    return [];
  }
  const soft = round.verdict === 'soft';
  return namedRoles(workers, round).map((to) => ({ from, to, round: round.round, soft }));
}

export function flowModel(ticket, pipeline = ticket.pipeline) {
  const workers = workersOf(ticket, pipeline);
  const stages = checkStages(pipeline);
  return {
    nodes: [
      ...workers.map((id) => ({ id, state: workerState(ticket, id, workers) })),
      ...stages.map(({ id }, i) => ({ id, state: stageState(ticket, stages, i) })),
      { id: 'land', state: landState(ticket) },
    ],
    backs: (ticket.history ?? []).flatMap((round) => backsOf(round, { workers, stages })),
  };
}

const NODE_HEIGHT = 22;

const EDGE_CLASS = { done: 'ok', active: 'flow', skip: 'wait', todo: 'wait' };

function edgesOf(states, { places, count, middle }) {
  const chain = places.slice(count);
  const [{ x: nextX }] = chain;
  const fromWorkers = places.slice(0, count).map(({ id, x, w, y }) => {
    const from = x + w;
    const mid = (from + nextX) / 2;
    const kind = states[id] === 'done' ? 'ok' : 'wait';
    return s('path', {
      class: `flow-edge ${kind}`,
      d: `M${from},${y} C${mid},${y} ${mid},${middle} ${nextX},${middle}`,
    });
  });
  const along = chain.slice(1).map(({ id, x }, i) => {
    const before = chain[i];
    const d = `M${before.x + before.w},${middle} H${x}`;
    return s('path', { class: `flow-edge ${EDGE_CLASS[states[id]]}`, d });
  });
  return [...fromWorkers, ...along];
}

const markOf = ({ round, soft }) => `R${round} ${soft ? '≈' : '✕'}`;

let markers = 0;

function backArrows(backs, layout) {
  const id = `flow-back-${++markers}`;
  const head = s(
    'marker',
    { id, viewBox: '0 0 6 6', refX: 5, refY: 3, markerWidth: 6, markerHeight: 6, orient: 'auto' },
    s('path', { class: 'flow-head', d: 'M0 0 6 3 0 6z' }),
  );
  const parts = [s('defs', {}, head)];
  const used = { above: 0, below: 0 };
  const { places, count, middle, height, width } = layout;
  for (const [i, { id: to, x, w, y }] of places.slice(0, count).entries()) {
    const own = backs.filter((back) => back.to === to);
    if (own.length === 0) {
      continue;
    }
    const above = i < count / 2;
    const side = above ? -1 : 1;
    const bend = above ? 6 : height - 6;
    const inner = i > 0 && i < count - 1;
    const end = x + w / 2;
    const into = inner ? `${x + w + 16},${y} ${x + w},${y}` : `${end},${bend} ${end},${y + (side * NODE_HEIGHT) / 2}`;
    for (const from of new Set(own.map((back) => back.from))) {
      const source = places.find((place, k) => k >= count && place.id === from);
      const start = source.x + source.w / 2;
      parts.push(
        s('path', {
          class: 'flow-edge back',
          'data-from': from,
          'data-to': to,
          'marker-end': `url(#${id})`,
          d: `M${start},${middle + (side * NODE_HEIGHT) / 2} C${start},${bend} ${into}`,
        }),
      );
    }
    const marks = [...new Set(own.map((back) => markOf(back)))].join(' · ');
    const slot = used[above ? 'above' : 'below']++;
    const text = above ? 11 + 12 * slot : height - 2 - 12 * slot;
    parts.push(s('text', { x: width * 0.43, y: text }, `${marks} back to the ${to}`));
  }
  return parts;
}

function rolesAt(ticket, { kind, roles }) {
  if (kind === 'merge') {
    return ticket.step === 'merger' ? ['merger'] : [];
  }
  return kind === 'work' || kind === 'review' ? roles : [];
}

function orbsOf(ticket, place, { agents, models }) {
  return rolesAt(ticket, place).flatMap((role) => {
    if (!agents) {
      return [orb({ model: ticket.history?.at(-1)?.tier?.model ?? ticket.tier?.model, models, role })];
    }
    const agent = agents.find((a) => a.role === role);
    return agent ? [orb({ model: agent.model, models, role, ...agentLook(agent) })] : [];
  });
}

const STATE_TEXT = { done: 'done', active: 'active', skip: 'not rerun', todo: 'to do' };
const STATE_MARKS = { done: '✓', skip: '⊖' };

function nodeOf(ticket, { state, place }, { width, agents, models }) {
  const { id, kind, x, w, y } = place;
  const unit = (value) => `${(value / width) * 100}cqw`;
  const top = y - NODE_HEIGHT / 2;
  const mark = STATE_MARKS[state] ? h('span', { class: 'flow-mark', 'aria-hidden': 'true' }, STATE_MARKS[state]) : null;
  const label = `${id}: ${STATE_TEXT[state]}`;
  const orbs = state === 'active' ? orbsOf(ticket, place, { agents, models }) : [];
  const note = state === 'skip' ? h('small', {}, STATE_TEXT.skip) : null;
  return h(
    'span',
    {
      class: 'flow-node',
      'data-node': id,
      'data-kind': kind,
      'data-state': state,
      title: label,
      'aria-label': label,
      role: orbs.length > 0 ? 'group' : 'img',
      style: `left:${unit(x)};top:${unit(top)};width:${unit(w)};height:${unit(NODE_HEIGHT)};font-size:${unit(note ? 10 : 11)}`,
    },
    mark,
    ...orbs,
    note ? h('span', { class: 'flow-name' }, id, note) : id,
  );
}

export function roundFlow(ticket, { wide = false, agents = null, pipeline = ticket.pipeline, models } = {}) {
  const { nodes, backs } = flowModel(agents ? { ...ticket, agents } : ticket, pipeline);
  const workers = workersOf(ticket, pipeline).map((id) => ({ id, kind: 'work', roles: [id] }));
  const checks = checkStages(pipeline).map(({ id, kind, agents: own = [] }) => ({
    id,
    kind,
    roles: own.map((a) => a.role),
  }));
  const land = { id: 'land', kind: 'land', roles: [] };
  const layout = layoutOf(workers, [...checks, land], wide ? SIZES.wide : SIZES.narrow);
  const { width, height, places } = layout;
  const states = Object.fromEntries(nodes.map(({ id, state }) => [id, state]));
  const drawing = s(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, 'aria-hidden': 'true' },
    ...backArrows(backs, layout),
    ...edgesOf(states, layout),
  );
  const drawn = nodes.map(({ state }, i) => nodeOf(ticket, { state, place: places[i] }, { width, agents, models }));
  const said = backs.map((back) => `${markOf(back)} from ${back.from} to the ${back.to}`).join(', ');
  return h(
    'div',
    {
      class: wide ? 'round-flow wide' : 'round-flow',
      role: 'group',
      'aria-label': said ? `Round flow. Back: ${said}` : 'Round flow',
    },
    h('div', { class: 'flow-canvas', style: `aspect-ratio:${width} / ${height}` }, drawing, ...drawn),
  );
}
