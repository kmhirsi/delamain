import { h, icon, s } from '../../shell/dom.mjs';
import { layout, nodeLabel } from '../feature/graph.mjs';
import { isDone, landingOf, STATES, ticketState } from './lanes.mjs';
import { orb } from '../../shell/marks.mjs';
import { agentLook } from '../../shell/orb-act.mjs';
import { dropGateMark, etaText, keptGateMark } from '../feature/gate-mark.mjs';
import { agentsOf, coinOf, gatePlace, gating, haltOf, lookOf, phaseBar, phaseOf, started } from '../feature/node.mjs';
import { pipelineOf } from '../../../agents/webui-stages.mjs';

const MINI = { node: { w: 160, h: 56, gx: 32, gy: 8 }, land: { w: 120, h: 40 } };
const TALL = { node: { ...MINI.node, h: 88 }, land: MINI.land };
const FULL = { node: { w: 264, h: 132, gx: 72, gy: 16 }, land: { w: 136, h: 48 } };
const BARS = 8;
const END_SUB = 20;
const CHANNEL = 6;
const LIMIT = 4;
const FOLD = 0;

const rem = (px) => `${px / 16}rem`;

const extent = (nodes) => ({
  cols: Math.max(0, ...nodes.map((n) => n.col + 1)),
  rows: Math.max(0, ...nodes.map((n) => n.row + 1)),
});

function behindFold(t, done) {
  const blockedBy = (t.blockedBy ?? []).map((n) => (done.has(n) ? FOLD : n));
  return { ...t, blockedBy };
}

function folded(tickets) {
  const { cols, rows } = extent(layout(tickets).nodes);
  const done = new Set(tickets.filter((t) => isDone(t)).map((t) => t.n));
  if ((cols <= LIMIT && rows <= LIMIT) || done.size === 0) {
    return tickets;
  }
  const open = tickets.filter((t) => !done.has(t.n)).map((t) => behindFold(t, done));
  return [{ n: FOLD, fold: done.size, state: 'done', blockedBy: [] }, ...open];
}

function places(nodes, size) {
  const { cols, rows } = extent(nodes);
  const height = rows * (size.h + size.gy) - size.gy;
  const sizes = Array.from({ length: cols }, (_, col) => nodes.filter((n) => n.col === col).length);
  const at = new Map(
    nodes.map(({ n, col, row }) => {
      const top = (height - (sizes[col] * (size.h + size.gy) - size.gy)) / 2;
      return [n, { col, x: col * (size.w + size.gx), y: top + row * (size.h + size.gy) }];
    }),
  );
  return { at, cols, height };
}

function curve(a, b, gx) {
  const k = gx * 0.55;
  return `M${a.x},${a.y} C${a.x + k},${a.y} ${b.x - k},${b.y} ${b.x},${b.y}`;
}

function around(a, b, { y, gx }) {
  const half = gx / 2;
  const first = a.x + half;
  const last = b.x - half;
  return [
    `M${a.x},${a.y} Q${first},${a.y} ${first},${a.y + half}`,
    `L${first},${y - half} Q${first},${y} ${first + half},${y}`,
    `L${last - half},${y} Q${last},${y} ${last},${y - half}`,
    `L${last},${b.y + half} Q${last},${b.y} ${b.x},${b.y}`,
  ].join(' ');
}

const left = ({ x, y }, { h: height }) => ({ x, y: y + height / 2 });
const right = ({ x, y }, { w, h: height }) => ({ x: x + w, y: y + height / 2 });

function edgeKind(from, to) {
  if (from !== 'done') {
    return 'wait';
  }
  return ['progress', 'review'].includes(to) ? 'flow' : 'ok';
}

function lines({ edges, tickets, at, land, size }) {
  const state = new Map(tickets.map((t) => [t.n, t.fold ? 'done' : ticketState(t, tickets)]));
  const links = edges.map(({ from, to, skips }) => {
    const kind = edgeKind(state.get(from), state.get(to));
    return { from, to, skips, kind, a: right(at.get(from), size), b: left(at.get(to), size) };
  });
  const blockers = new Set(edges.map((e) => e.from));
  const ends = tickets
    .filter((t) => !blockers.has(t.n))
    .map(({ n }) => ({
      from: n,
      to: 'land',
      skips: land.col - at.get(n).col > 1,
      kind: state.get(n) === 'done' ? 'ok' : 'wait',
      a: right(at.get(n), size),
      b: { x: land.x, y: land.y },
    }));
  return [...links, ...ends];
}

function bees(t, { model, modelsFor, halt }) {
  if (!model || halt) {
    return null;
  }
  const run = model.runs?.find((r) => r.key === t.run);
  const states = model.webui?.selected === t.run ? (model.run?.agents ?? []) : [];
  const stateOf = (role) => states.find((a) => a.ticket === t.n && a.role === role)?.state;
  const agents = agentsOf(t, model).map(({ role, model: tier, tool, lockWait }) => {
    const look = agentLook({ tool, lockWait, state: stateOf(role) }, { paused: Boolean(run?.pause) });
    const still = look.act === 'paused' || look.act === 'waiting';
    const mark = orb({
      model: tier,
      models: modelsFor?.(t),
      role,
      floats: true,
      id: `${gatePlace(t)}#${role}`,
      ...look,
    });
    return h('span', { class: still ? 'bee still' : 'bee', 'data-role': role }, mark);
  });
  return agents.length > 0 ? h('span', { class: 'bees' }, ...agents) : null;
}

function progress(t, state, { model, halt, look }) {
  const pipeline = pipelineOf(t, model);
  const { segments, line } = phaseOf({ ...t, pipeline }, Date.now(), halt);
  const works = segments.includes('active');
  const bar = started(t, look) ? phaseBar(pipeline, segments) : null;
  return { bar, words: works ? line : STATES[state].word };
}

function gateCorner(t, { model, halt, look }) {
  const agents = model ? agentsOf(t, model) : (t.agents ?? []);
  if (!gating(t, { look, agents, halt })) {
    dropGateMark(gatePlace(t), { size: 'mini' });
    return null;
  }
  return h(
    'span',
    { class: 'bees' },
    h('span', { class: 'bee gate-bee' }, keptGateMark(gatePlace(t), t.gate, { size: 'mini' })),
  );
}

export function miniNode(t, siblings, { feature, modelsFor, model }) {
  if (t.fold) {
    const label = `${t.fold} done tickets`;
    const props = { class: 'mini fold', 'data-state': 'done', 'aria-label': label };
    return feature === null
      ? h('div', { ...props, role: 'group', tabindex: '0' }, `+${t.fold} done`)
      : h('a', { ...props, href: `#feature/${feature}` }, `+${t.fold} done`);
  }
  const state = ticketState(t, siblings);
  const halt = model ? haltOf(t, model) : null;
  const look = lookOf(t, siblings);
  const { bar, words } = progress(t, state, { model, halt, look });
  const coin = coinOf(t, look, siblings);
  const round = t.round ? `R${t.round}` : '';
  const title = t.title ?? '';
  const props = {
    class: 'mini',
    'data-n': t.n,
    'data-state': state,
    title: `#${t.n} ${title}`,
    'aria-label': nodeLabel(t, siblings, modelsFor?.(t)),
    href: feature === null ? null : `#feature/${feature}?sel=${t.n}`,
    role: feature === null ? 'group' : null,
    tabindex: feature === null ? '0' : null,
  };
  return h(
    feature === null ? 'div' : 'a',
    props,
    h('span', { class: 'mini-title' }, h('b', {}, `#${t.n}`), h('span', {}, title)),
    ...(bar ? [bar] : []),
    h('span', { class: 'mini-meta' }, [words, round].filter(Boolean).join(' · ')),
    bees(t, { model, modelsFor, halt }) ?? gateCorner(t, { model, halt, look }),
    coin,
  );
}

const place = (el, { x, y }, { w, h: height }) => {
  Object.assign(el.style, { left: rem(x), top: rem(y), width: rem(w), height: rem(height) });
  return el;
};

export function landNode(feature, landing, endGates = feature.endGates ?? null) {
  const { pr, total } = feature;
  const ready = pr?.state === 'OPEN';
  const bars = landing && h('span', { class: 'land-bars', 'aria-hidden': 'true' });
  bars?.append(...landing.bars.map((bar) => h('i', { 'data-bar': bar })));
  const line = ready ? 'ready for review' : `opens at ${total} of ${total}`;
  const end = endLine(endGates, feature.n);
  const tooltip = landing?.tone === 'bad' ? (feature.landing.reason ?? landing.label) : null;
  return h(
    'div',
    {
      class: ready ? 'land ready' : 'land',
      'data-landing': landing?.tone ?? null,
      'data-end': end?.phase ?? null,
      title: end?.title ?? tooltip,
    },
    h('b', {}, icon('pr'), ready ? `PR #${pr.n}` : 'PR to main'),
    ...(bars ? [bars] : []),
    ...(end?.ring ? [h('span', { class: 'bees end-ring' }, h('span', { class: 'bee gate-bee' }, end.ring))] : []),
    h('span', { class: end ? 'end-line' : null }, end?.text ?? landing?.label ?? line),
    ...(end?.sub ? [h('span', { class: 'end-sub' }, end.sub)] : []),
  );
}

function spanText(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

function leftText(ms) {
  return Number.isFinite(ms) && ms >= 60e3 ? `~${Math.round(ms / 60e3)}m left` : etaText(ms);
}

function endLine(end, n) {
  if (!end?.phase) {
    return null;
  }
  const { phase } = end;
  if (phase === 'running') {
    const gate = end.gate ?? { mode: 'unknown', pct: 0 };
    const pct = gate.mode === 'count' || gate.mode === 'estimate' ? ` · ${Math.round(Number(gate.pct) || 0)}%` : '';
    const eta = gate.mode === 'pass' || gate.mode === 'fail' ? '' : leftText(gate.eta);
    return {
      phase,
      text: `full suite${pct}`,
      sub: eta || null,
      title: null,
      ring: keptGateMark(`end#${n}`, gate, { size: 'mini' }),
    };
  }
  dropGateMark(`end#${n}`, { size: 'mini' });
  if (phase === 'passed') {
    return { phase, text: `full suite passed · ${spanText(end.ms)}`, sub: null, title: null, ring: null };
  }
  const cmd = end.failedCmd ? `: ${end.failedCmd}` : '';
  return { phase, text: `full suite failed${cmd}`, sub: null, title: end.tail || null, ring: null };
}

function graphList({ n, tickets }, modelsFor) {
  const numbers = new Set(tickets.map((t) => t.n));
  const items = tickets.map((t) => {
    const blockers = (t.blockedBy ?? []).filter((b) => numbers.has(b)).map((b) => `#${b}`);
    const after = blockers.length > 0 ? `, blocked by ${blockers.join(' and ')}` : '';
    return h('li', {}, `${nodeLabel(t, tickets, modelsFor?.(t))}${after}`);
  });
  return h('ul', { class: 'sr-only', 'aria-label': `Tickets of #${n}` }, ...items);
}

export function graphWidth(tickets, full = false) {
  const { node, land } = full ? FULL : MINI;
  return extent(layout(tickets).nodes).cols * (node.w + node.gx) + land.w;
}

function graphOf(feature, tickets, { sizes, draw, modelsFor }) {
  const { node: size } = sizes;
  const landing = landingOf(feature);
  const extra = (landing ? BARS : 0) + (feature.endGates?.phase === 'running' ? END_SUB : 0);
  const landSize = { ...sizes.land, h: sizes.land.h + extra };
  const { nodes, edges } = layout(tickets);
  const placed = places(nodes, size);
  const { at, cols } = placed;
  const height = Math.max(placed.height, landSize.h);
  const land = { col: cols, x: cols * (size.w + size.gx), y: height / 2 };
  let channels = 0;
  const paths = lines({ edges, tickets, at, land, size }).map(({ from, to, skips, kind, a, b }) => {
    channels += skips ? 1 : 0;
    const d = skips ? around(a, b, { y: height + CHANNEL * channels, gx: size.gx }) : curve(a, b, size.gx);
    return s('path', { class: `edge ${kind}`, d, 'data-from': from, 'data-to': to, 'data-skips': skips || null });
  });
  const whole = { w: land.x + landSize.w, h: height + (channels ? CHANNEL * (channels + 1) : 0) };
  const svg = s('svg', { class: 'edges', viewBox: `0 0 ${whole.w} ${whole.h}`, 'aria-hidden': 'true' }, ...paths);
  const graph = h(
    'div',
    { class: 'graph' },
    svg,
    ...tickets.map((t) => place(draw(t, tickets), at.get(t.n), size)),
    place(landNode(feature, landing), { x: land.x, y: land.y - landSize.h / 2 }, landSize),
  );
  Object.assign(graph.style, { width: rem(whole.w), height: rem(whole.h) });
  graph.append(graphList(feature, modelsFor));
  return graph;
}

export function featureGraph(feature, modelsFor, model) {
  const draw = (t, siblings) => miniNode(t, siblings, { feature: feature.n, modelsFor, model });
  return graphOf(feature, folded(feature.tickets), { sizes: MINI, draw, modelsFor });
}

export function wholeGraph(feature, node, modelsFor, small = null) {
  const mini = (t, siblings) =>
    small ? small.draw(t, siblings) : miniNode(t, siblings, { feature: feature.n, modelsFor });
  const draw = (t, siblings) => (node ? node(t) : mini(t, siblings));
  const sizes = node ? FULL : small?.tall ? TALL : MINI;
  return graphOf(feature, feature.tickets, { sizes, draw, modelsFor });
}

export function looseNodes(tickets, modelsFor, model) {
  const nodes = tickets.map((t) => miniNode(t, tickets, { feature: null, modelsFor, model }));
  return h('div', { class: 'loose' }, ...nodes);
}
