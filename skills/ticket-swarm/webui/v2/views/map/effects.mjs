// What each change of `changes.mjs` looks like: one effect per type, on the elements of the new view. An effect
// gets the queue item, the view, the element of its node or lane, and the state of the choreography.
import { h, s } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';

const SAMPLES = 12;

/** What the queue of the choreography and the effects share. */
export const state = {
  items: [],
  ends: new Map(),
  ids: 0,
  rings: [],
  heights: new Map(),
  model: null,
  /** The actions of the orchestrator and the optimizer, and where their hive cells were. */
  actions: [],
  cells: new Map(),
  flown: new Set(),
};

/** The colour token of each change. */
const COLOURS = {
  created: 'blue',
  unblocked: 'text',
  dispatched: 'blue',
  phase: 'blue',
  fail: 'red',
  soft: 'amber',
  pass: 'green',
  needs: 'amber',
  died: 'red',
  paused: 'grey',
  landed: 'green',
  gatePass: 'green',
  gateFail: 'red',
  changed: 'blue',
};

/** Starts an animation of `item` on `el`, once; `from` and `to` are its part of the time of the item. */
export function animate(item, el, { part, frames, from = 0, to = 1, ...options }) {
  const id = `change-${item.id}-${part}`;
  // The subtree holds the animations of a pseudo element too.
  if (!el || el.getAnimations({ subtree: true }).some((a) => a.id === id)) {
    return;
  }
  const delay = item.start + from * item.duration - performance.now();
  el.animate(frames, { id, delay, duration: (to - from) * item.duration, easing: 'ease-out', ...options });
}

const ring = (colour) => [
  { boxShadow: `0 0 0 0 var(--${colour})` },
  { boxShadow: `0 0 0 0.625rem color-mix(in srgb, var(--${colour}) 0%, transparent)` },
];

const grow = (scale) => [{ transform: 'scale(1)' }, { transform: `scale(${scale})` }, { transform: 'scale(1)' }];

const outline = (colour) => ({ outline: `3px solid ${colour}`, outlineOffset: '2px' });

export function highlight(item, el) {
  const on = outline(`var(--${COLOURS[item.type]})`);
  const frames = [on, { ...on, offset: 0.8 }, outline('transparent')];
  animate(item, el, { part: 'highlight', frames, easing: 'linear' });
}

/** The node of the ticket of an item; a folded ticket has the folded node of its lane. */
export const nodeOf = (view, { ticket, lane }) =>
  view.querySelector(`:is(.node, .mini)[data-n="${ticket}"]`) ??
  view.querySelector(`:is(.lane, .feature)[data-n="${lane}"] .mini.fold`);

/** The edges at a node; the folded node has the number of its own. */
const edges = (node, end) => node.parentElement.querySelectorAll(`.edge[data-${end}="${node.dataset.n ?? 0}"]`);

/** A new lane grows from the trunk, its nodes appear from left to right, then the edges draw. */
function created(item, view, node) {
  if (item.fresh) {
    const frames = [
      { clipPath: 'inset(0 100% 0 0)', opacity: 0 },
      { clipPath: 'inset(0 0 0 0)', opacity: 1 },
    ];
    animate(item, view.querySelector(`.lane[data-n="${item.lane}"]`), { part: 'lane', frames, to: 0.35 });
  }
  const mates = state.items.filter((o) => o.type === 'created' && o.lane === item.lane);
  const left = (o) => Number(nodeOf(view, o)?.style.left.replace('rem', '')) || 0;
  const rank = mates.toSorted((a, b) => left(a) - left(b)).indexOf(item);
  const from = 0.15 + (0.3 * rank) / Math.max(1, mates.length - 1);
  const frames = [
    { opacity: 0, transform: 'translateX(-0.75rem)' },
    { opacity: 1, transform: 'none' },
  ];
  animate(item, node, { part: 'node', frames, from, to: from + 0.2, fill: 'backwards' });
  for (const edge of edges(node, 'to')) {
    const length = edge.getTotalLength();
    const draw = [
      { strokeDasharray: length, strokeDashoffset: length },
      { strokeDasharray: length, strokeDashoffset: 0 },
    ];
    animate(item, edge, { part: 'edge', frames: draw, from: 0.65, fill: 'backwards' });
  }
}

function greenEdges(item, list) {
  for (const edge of list) {
    animate(item, edge, { part: 'edge', frames: [{ stroke: 'var(--grey)', offset: 0 }] });
  }
}

function unblocked(item, view, node) {
  const frames = [
    { borderStyle: 'dashed', transform: 'scale(1)' },
    { borderStyle: 'solid', transform: 'scale(1.1)', offset: 0.5 },
    { transform: 'scale(1)' },
  ];
  animate(item, node, { part: 'node', frames });
  greenEdges(item, edges(node, 'to'));
}

export const centre = ({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 });

/** The frame of the orb in flight at a point of the page. */
export const flightAt = ({ x, y }) => ({ opacity: 1, transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` });

/** An orb leaves a free cell of the hive bar and goes to the node, which then turns blue. */
function dispatched(item, view, node) {
  animate(item, node, { part: 'node', frames: ring('blue'), from: 0.7 });
  const [origin] = state.rings;
  if (item.flown || !origin) {
    return;
  }
  item.flown = true;
  const agent = state.model.hive?.agents.find((a) => a.ticket === item.ticket);
  const flight = h('div', { class: 'flight' }, orb({ model: agent?.model, role: agent?.role ?? 'coder' }));
  document.body.append(flight);
  const start = centre(origin);
  const end = centre((node.querySelector('.node-title > :first-child, .bees') ?? node).getBoundingClientRect());
  const frames = [flightAt(start), flightAt(end)];
  animate(item, flight, { part: 'flight', frames, to: 0.75, easing: 'ease-in-out' });
  setTimeout(
    () => {
      flight.remove();
    },
    item.start + item.duration - performance.now(),
  );
}

function phase(item, view, node) {
  const active = node.querySelector('.progress > .active');
  const frames = [{ transform: 'scaleY(1)' }, { transform: 'scaleY(2.5)' }, { transform: 'scaleY(1)' }];
  animate(item, active, { part: 'segment', frames });
  animate(item, node, { part: 'node', frames: ring('blue') });
}

/** The new pip joins the pips; after a FAIL the tier badge climbs. */
function verdict(item, view, node) {
  const pip = [...node.querySelectorAll(`.pips > .${item.type}`)].at(-1);
  const frames = [
    { display: 'inline-block', transform: 'scale(2.4)', opacity: 0 },
    { display: 'inline-block', transform: 'scale(1)', opacity: 1 },
  ];
  animate(item, pip, { part: 'pip', frames });
  if (item.type === 'fail') {
    const climb = [{ transform: 'translateY(0.5rem)' }, { transform: 'none' }];
    animate(item, node.querySelector('.tier'), { part: 'tier', frames: climb });
  }
  animate(item, node, { part: 'node', frames: ring(COLOURS[item.type]) });
}

/** The edge paths from the node to the land node. */
function wayToLand(node) {
  const way = [];
  let [edge] = edges(node, 'from');
  while (edge) {
    way.push(edge);
    edge = edge.parentElement.querySelector(`.edge[data-from="${edge.dataset.to}"]`);
  }
  return way;
}

function dotToLand(item, node) {
  const way = wayToLand(node);
  const svg = way[0]?.parentElement;
  if (!svg) {
    return;
  }
  const part = `dot-${item.id}`;
  let dot = svg.querySelector(`[data-part="${part}"]`);
  if (!dot) {
    dot = s('circle', { class: 'pass-dot', r: 5, 'data-part': part });
    svg.append(dot);
  }
  const frames = way.flatMap((path) => {
    const length = path.getTotalLength();
    return Array.from({ length: SAMPLES + 1 }, (_, i) => {
      const { x, y } = path.getPointAtLength((length * i) / SAMPLES);
      return { opacity: 1, transform: `translate(${x}px, ${y}px)` };
    });
  });
  animate(item, dot, { part: 'dot', frames, from: 0.2, easing: 'linear' });
}

function pass(item, view, node) {
  const [lit, out] = ring('green');
  const frames = [
    { ...lit, transform: 'scale(1)' },
    { transform: 'scale(1.1)', offset: 0.4 },
    { ...out, transform: 'scale(1)' },
  ];
  animate(item, node, { part: 'node', frames });
  greenEdges(item, edges(node, 'from'));
  dotToLand(item, node);
}

function needs(item, view, node) {
  animate(item, node, { part: 'node', frames: ring('amber') });
  const chip = view.querySelector(`.lane[data-n="${item.lane}"] .chip[data-tone="amber"]`);
  animate(item, chip, { part: 'chip', frames: grow(1.25) });
}

/** The chip of the lane pops; when the runner crashed, the branch line turns red. */
function laneChange(item, view, lane) {
  // The head of the Feature view has no branch line.
  if (item.type === 'died' && lane.matches('.lane')) {
    const frames = [{ borderColor: 'var(--line)', offset: 0 }];
    animate(item, lane, { part: 'branch', frames, pseudoElement: '::before' });
  }
  animate(item, lane.querySelector('.chip'), { part: 'chip', frames: grow(1.25) });
}

/** The lane folds into its Shipped line, and the green dot appears on the trunk. */
function landed(item, view, line) {
  const height = state.heights.get(item.lane);
  if (height && line.matches('.commit')) {
    // A redraw during the fold reads the same two heights.
    item.fold ??= [{ height: `${height}px` }, { height: `${line.offsetHeight}px` }];
    animate(item, line, { part: 'fold', frames: item.fold });
    animate(item, line, { part: 'dot', frames: grow(1.8), from: 0.5, pseudoElement: '::before' });
  } else {
    animate(item, line, { part: 'line', frames: ring('green') });
  }
}

/** The ring of the gate mark takes its end state and holds it; a pass bursts, a fail shakes. */
function gateEnd(item, node) {
  const mark = node.querySelector('.gate');
  if (!mark) {
    return;
  }
  const passed = item.type === 'gatePass';
  mark.setAttribute('data-end', passed ? 'pass' : 'fail');
  mark.setAttribute('data-end-mode', mark.getAttribute('data-mode') ?? '');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
  const frames = passed
    ? [{ transform: 'scale(1)' }, { transform: 'scale(1.25)', offset: 0.4 }, { transform: 'scale(1)' }]
    : [
        { transform: 'translateX(0)' },
        { transform: 'translateX(-0.25rem)', offset: 0.2 },
        { transform: 'translateX(0.25rem)', offset: 0.4 },
        { transform: 'translateX(-0.2rem)', offset: 0.6 },
        { transform: 'translateX(0.1rem)', offset: 0.8 },
        { transform: 'translateX(0)' },
      ];
  animate(item, mark, { part: 'gate', frames });
  if (passed) {
    animate(item, mark, { part: 'burst', frames: ring('green') });
  }
}

export const EFFECTS = {
  gatePass: gateEnd,
  gateFail: gateEnd,
  created,
  unblocked,
  dispatched,
  phase,
  fail: verdict,
  soft: verdict,
  pass,
  needs,
  died: laneChange,
  paused: laneChange,
  landed,
};
