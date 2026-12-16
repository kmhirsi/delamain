// The graph of a feature: nodes, edges and the land node. The Map has mini nodes; the Feature view has its own
// sizes and nodes. SPEC sections 4.6 and 4.7.
import { h, icon, s } from '../../shell/dom.mjs';
import { layout, nodeLabel } from '../feature/graph.mjs';
import { isDone, landingOf, STATES, ticketState } from './lanes.mjs';
import { orb } from '../../shell/marks.mjs';
import { dropGateMark, etaText, keptGateMark } from '../feature/gate-mark.mjs';
import { agentsOf, coinOf, gatePlace, gating, haltOf, lookOf, phaseBar, phaseOf, started } from '../feature/node.mjs';
import { pipelineOf } from '../../../agents/webui-stages.mjs';

// The sizes of the mock, in px of a 16 px rem.
const MINI = { node: { w: 160, h: 56, gx: 32, gy: 8 }, land: { w: 120, h: 40 } };
const FULL = { node: { w: 264, h: 132, gx: 72, gy: 16 }, land: { w: 136, h: 48 } };
/** The height that the bars of a landing add to the land node. */
const BARS = 8;
/** The height that the second line of the running end gates adds to the land node. */
const END_SUB = 20;
/** The room between two edges that go around the nodes. */
const CHANNEL = 6;
/** A lane with more columns or rows than this folds its done tickets. */
const LIMIT = 4;
/** The number of the folded node: no issue has it. */
const FOLD = 0;

const rem = (px) => `${px / 16}rem`;

const extent = (nodes) => ({
  cols: Math.max(0, ...nodes.map((n) => n.col + 1)),
  rows: Math.max(0, ...nodes.map((n) => n.row + 1)),
});

/** Ticket `t` with the folded node as the blocker in place of each `done` one. */
function behindFold(t, done) {
  const blockedBy = (t.blockedBy ?? []).map((n) => (done.has(n) ? FOLD : n));
  return { ...t, blockedBy };
}

/** The tickets of the graph: in a large one, the done tickets are one node. */
function folded(tickets) {
  const { cols, rows } = extent(layout(tickets).nodes);
  const done = new Set(tickets.filter((t) => isDone(t)).map((t) => t.n));
  if ((cols <= LIMIT && rows <= LIMIT) || done.size === 0) {
    return tickets;
  }
  const open = tickets.filter((t) => !done.has(t.n)).map((t) => behindFold(t, done));
  return [{ n: FOLD, fold: done.size, state: 'done', blockedBy: [] }, ...open];
}

/** The top left corner of each node; each column is centred. */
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

/** A curve between two neighbour columns. */
function curve(a, b, gx) {
  const k = gx * 0.55;
  return `M${a.x},${a.y} C${a.x + k},${a.y} ${b.x - k},${b.y} ${b.x},${b.y}`;
}

/** Down from `a` in the gap after its column, along `y` below all nodes, and up in the gap before `b`. */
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

/** The ends of an edge: the middle of the left and of the right side of a node. */
const left = ({ x, y }, { h: height }) => ({ x, y: y + height / 2 });
const right = ({ x, y }, { w, h: height }) => ({ x: x + w, y: y + height / 2 });

/** `wait` while the blocker is open, `flow` while the blocked ticket runs, else `ok`. */
function edgeKind(from, to) {
  if (from !== 'done') {
    return 'wait';
  }
  return ['progress', 'review'].includes(to) ? 'flow' : 'ok';
}

/** The lines of the graph: one per blocked-by link, and one from each last ticket to the land node. */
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

/** The orb of each agent at work on `t`, at the corner of its node; null with none. */
function bees(t, { model, modelsFor, halt }) {
  if (!model || halt) {
    return null;
  }
  const run = model.runs?.find((r) => r.key === t.run);
  const states = model.webui?.selected === t.run ? (model.run?.agents ?? []) : [];
  const stateOf = (role) => states.find((a) => a.ticket === t.n && a.role === role)?.state;
  const agents = agentsOf(t, model).map(({ role, model: tier }) => {
    const state = stateOf(role);
    const still = Boolean(run?.pause) || state === 'lock' || state === 'paused';
    const mark = orb({ model: tier, models: modelsFor?.(t), role: state === 'lock' ? 'lock' : role, idle: still });
    return h('span', { class: still ? 'bee still' : 'bee', 'data-role': role }, mark);
  });
  return agents.length > 0 ? h('span', { class: 'bees' }, ...agents) : null;
}

/** The phase track of `t` and the words under it: the active phase and its time, else the state word. */
function progress(t, state, { model, halt, look }) {
  const pipeline = pipelineOf(t, model);
  const { segments, line } = phaseOf({ ...t, pipeline }, Date.now(), halt);
  const works = segments.includes('active');
  // A ticket that nobody took up has no track: its pipeline is not known yet.
  const bar = started(t, look) ? phaseBar(pipeline, segments) : null;
  return { bar, words: works ? line : STATES[state].word };
}

/** The gate mark at mini size, at the corner of the node, while the runner tests `t`; null else. */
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

function miniNode(t, siblings, { feature, modelsFor, model }) {
  if (t.fold) {
    const label = `${t.fold} done tickets`;
    const props = { class: 'mini fold', 'data-state': 'done', 'aria-label': label };
    // The feature is the way to the done tickets; a lane of no feature has no view to open.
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
    // A loose ticket opens nothing, but the arrows reach it.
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

/** The land node; with a landing, its four bars and its line take the place of the second line. */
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

/** `4m 12s`, `42s`. */
function spanText(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  return sec < 60 ? `${sec}s` : `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

/** `~40s left`, `~3m left`: the time left of the full suite, whole minutes from one minute on. */
function leftText(ms) {
  return Number.isFinite(ms) && ms >= 60e3 ? `~${Math.round(ms / 60e3)}m left` : etaText(ms);
}

/** What the PR node says of the end gates `end`: its phase, text, second line, tooltip and ring; null with none. */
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

/** The graph as a list for screen readers: each ticket, also a folded one, with its blockers. */
function graphList({ n, tickets }, modelsFor) {
  const numbers = new Set(tickets.map((t) => t.n));
  const items = tickets.map((t) => {
    const blockers = (t.blockedBy ?? []).filter((b) => numbers.has(b)).map((b) => `#${b}`);
    const after = blockers.length > 0 ? `, blocked by ${blockers.join(' and ')}` : '';
    return h('li', {}, `${nodeLabel(t, tickets, modelsFor?.(t))}${after}`);
  });
  return h('ul', { class: 'sr-only', 'aria-label': `Tickets of #${n}` }, ...items);
}

/** The width of the graph of `tickets` in px, with mini nodes or with `full` ones. */
export function graphWidth(tickets, full = false) {
  const { node, land } = full ? FULL : MINI;
  return extent(layout(tickets).nodes).cols * (node.w + node.gx) + land.w;
}

/** The graph of `tickets`, with its land node and its list form. */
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

/**
 * The graph of a lane of the Map: mini nodes; a large one folds its done tickets. With `model`, a node has the orbs
 * of the agents at work on its ticket.
 */
export function featureGraph(feature, modelsFor, model) {
  const draw = (t, siblings) => miniNode(t, siblings, { feature: feature.n, modelsFor, model });
  return graphOf(feature, folded(feature.tickets), { sizes: MINI, draw, modelsFor });
}

/** The graph of all tickets of `feature`: full nodes from `node`, or mini nodes with no `node`. */
export function wholeGraph(feature, node, modelsFor) {
  const draw = (t, siblings) => (node ? node(t) : miniNode(t, siblings, { feature: feature.n, modelsFor }));
  return graphOf(feature, feature.tickets, { sizes: node ? FULL : MINI, draw, modelsFor });
}

/** The loose tickets: mini nodes with no edge and no feature to open. */
export function looseNodes(tickets, modelsFor, model) {
  const nodes = tickets.map((t) => miniNode(t, tickets, { feature: null, modelsFor, model }));
  return h('div', { class: 'loose' }, ...nodes);
}
