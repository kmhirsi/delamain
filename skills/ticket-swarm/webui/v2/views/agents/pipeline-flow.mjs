// The flow of a pipeline: its stages as cards from left to right, the wires between them, the land pill, and under
// them the way back of each stage that can FAIL. `flowLayout` gives the places and has no DOM access; `pipeFlow`
// draws them. The styles are in `pipeline.css`.
import { MODELS } from '../../../../runner/interface-ladder.mjs';
import { h, s } from '../../shell/dom.mjs';
import { chip, glyph, pill } from './agents-marks.mjs';
import { orb } from '../../shell/marks.mjs';

/** The line of the wires, and the room between two stages, in px. */
export const MID = 76;
const GAP = 56;
const WIDTH = { work: 230, merge: 170, gates: 200, review: 230 };
const LAND_WIDTH = 124;
/** The heights of the parts of a card. */
const HEAD = 28;
const AGENT = 26;
const LINE = 17;
const ROOM = 16;
const LEAST = 80;
/** The first way back is this far under the lowest card; each next one a level lower. */
const LEVEL = 24;
/** The most command lines a gates card shows. */
const COMMANDS = 3;

const ICONS = { work: 'code', merge: 'merge', gates: 'check', review: 'eye' };
const FAILS = { gates: 'soft', review: 'hard' };

const list = (v) => (Array.isArray(v) ? v : []);

/** The name of an agent definition without `swarm-`. */
const shortName = (definition) => String(definition ?? '').replace(/^swarm-/u, '');

/** What a stage can do on a FAIL: `soft`, `hard`, or null for one that cannot fail. */
export const failOf = (stage) => (Object.hasOwn(FAILS, stage.kind) ? (stage.fail ?? FAILS[stage.kind]) : null);

/** The note beside an agent: what a worker owns, else its definition when the role does not name it. */
function noteOf(stage, { role, agent, owns }) {
  if (stage.kind === 'work') {
    return owns ?? '';
  }
  return shortName(agent) === role ? 'read-only' : shortName(agent);
}

/**
 * The rows of the card of `stage`: `{ agent: { role, note, model, mark } }` or `{ line, mono }`. `removed` are
 * the agents of the base stage that the unit removes, `marks` what the unit does to a role, `pin` the model of a
 * pinned role.
 */
export function stageRows(stage, { removed = [], marks = {}, pin = {} } = {}) {
  const agent = (a, note, mark) => ({
    agent: { role: a.role, note, model: a.model ?? pin[a.role] ?? null, mark: mark ?? marks[a.role] ?? null },
  });
  const agents = [
    ...list(stage.agents).map((a) => agent(a, noteOf(stage, a))),
    ...removed.map((a) => agent(a, '', 'removed')),
  ];
  if (stage.kind === 'merge') {
    const order = list(stage.order).join(' → ');
    const resolver = shortName(stage.resolver);
    return [
      ...(order ? [{ line: order, mono: true }] : []),
      ...(resolver ? [agent({ role: resolver }, 'conflicts')] : []),
    ];
  }
  if (stage.kind === 'gates') {
    const commands = list(stage.commands);
    const more = commands.length - COMMANDS;
    return [
      ...commands.slice(0, COMMANDS).map((line) => ({ line, mono: true })),
      ...(more > 0 ? [{ line: `and ${more} more` }] : []),
      ...(commands.length === 0 ? [{ line: 'no command' }] : []),
      ...(list(stage.rerun).length > 0 ? [{ line: `again once alone: ${list(stage.rerun).join(', ')}` }] : []),
    ];
  }
  if (stage.kind === 'review') {
    return [...agents, ...(stage.splitAbove ? [{ line: `splits a diff above ${stage.splitAbove} lines` }] : [])];
  }
  return agents;
}

const heightOf = (rows) => {
  const inner = rows.reduce((sum, r) => sum + (r.agent ? AGENT : LINE), 0) + 2 * Math.max(0, rows.length - 1);
  return Math.max(LEAST, HEAD + inner + ROOM);
};

/** The places of the insert points: on the wire into a check stage or the land, after the merge. */
function insertsOf(cards, land) {
  const ends = land ? [...cards, land] : cards;
  return ends.flatMap((to, k) => {
    const from = cards[k - 1];
    const open = from && from.kind !== 'work' && to.kind !== 'work' && to.kind !== 'merge';
    return open ? [{ x: (from.x + from.w + to.x) / 2, at: to.i, after: from.id }] : [];
  });
}

/**
 * The places of the flow of `stages`. `rows(stage)` gives the rows of a card and `dropped` the ids of the stages
 * that take their place and do nothing. Returns the `cards` (`{ i, id, kind, x, y, w, h, rows }`, `i` the place
 * in `stages`), the `land` pill, the `wires` (`[x1, x2]`), the `inserts` (`{ x, at, after }`), the `loops` (the
 * ways back: `{ i, id, tone, from: [x, y], y, to, end, label }`) and the `width` and `height` of it all.
 */
export function flowLayout(stages, { rows = (stage) => stageRows(stage), dropped = new Set() } = {}) {
  let x = 0;
  const cards = [];
  let land = null;
  for (const [i, stage] of stages.entries()) {
    if (stage.kind === 'land') {
      land = { i, id: stage.id, kind: 'land', x, w: LAND_WIDTH };
      break;
    }
    const own = rows(stage);
    const w = WIDTH[stage.kind] ?? WIDTH.review;
    const height = heightOf(own);
    cards.push({ i, id: stage.id, kind: stage.kind, x, y: MID - height / 2, w, h: height, rows: own });
    x += w + GAP;
  }
  const ends = land ? [...cards, land] : cards;
  const lines = ends.slice(1).map((to, k) => [ends[k].x + ends[k].w, to.x]);
  const work = cards.find((c) => c.kind === 'work');
  const failing = work ? cards.filter((c) => failOf(stages[c.i]) && !dropped.has(c.id)) : [];
  const bottom = Math.max(MID, ...cards.map((c) => c.y + c.h));
  const step = work ? Math.min(60, (work.w - 30) / Math.max(1, failing.length)) : 0;
  const loops = failing.map((c, k) => ({
    i: c.i,
    id: c.id,
    tone: failOf(stages[c.i]),
    from: [c.x + c.w / 2, c.y + c.h],
    y: bottom + LEVEL * (k + 1),
    to: work.x + work.w - step * (k + 1),
    end: work.y + work.h + 4,
    label: (c.x + c.w / 2 + work.x + work.w - step * (k + 1)) / 2,
  }));
  const last = ends.at(-1);
  return {
    cards,
    land,
    wires: lines,
    inserts: insertsOf(cards, land),
    loops,
    width: last ? last.x + last.w : 0,
    height: (loops.at(-1)?.y ?? bottom) + 16,
  };
}

const WHO = { 'all-workers': 'back to all workers', 'roles-in-findings': 'back to the roles in the findings' };

/**
 * The text on the way back of each loop. The first stage of a kind has no name in it. `back` says who works again,
 * `softFails` after how many soft FAILs the tier climbs.
 */
export function loopTexts(loops, { back = {}, softFails = 2 } = {}) {
  const seen = new Set();
  return loops.map(({ id, tone }) => {
    const name = seen.has(tone) ? `${id} ` : '';
    seen.add(tone);
    return tone === 'soft'
      ? `≈ ${name}small fixes · the output goes back · a step after ${softFails}`
      : `✕ ${name}failed · ${WHO[back.who] ?? WHO['roles-in-findings']} · one step up`;
  });
}

const TONES = { soft: 'amber', hard: 'red' };
const MARK_CLASS = { added: 'add', agents: 'chg', changed: 'chg', dropped: 'drop' };
const MARK_TEXT = { added: ', added', dropped: ', dropped', agents: ', with added agents', changed: ', changed' };

const marker = (id, tone) =>
  s(
    'marker',
    { id, viewBox: '0 0 6 6', refX: 5, refY: 3, markerWidth: 5, markerHeight: 5, orient: 'auto' },
    s('path', { d: 'M0 0 6 3 0 6z', style: `fill:var(--${tone});stroke:none` }),
  );

/** The path of a way back: down, to the left, and up to the work stage. */
const way = ({ from: [fx, fy], y, to, end }) =>
  `M${fx},${fy} V${y - 10} Q${fx},${y} ${fx - 10},${y} H${to + 10} Q${to},${y} ${to},${y - 10} V${end}`;

function wiresEl({ wires: all, loops, width, height }) {
  return s(
    'svg',
    { viewBox: `0 0 ${width} ${height}`, width, height, 'aria-hidden': 'true' },
    s('defs', {}, marker('parrow', 'grey'), marker('psoft', 'amber'), marker('phard', 'red')),
    ...all.map(([x1, x2]) => s('path', { class: 'wire', 'marker-end': 'url(#parrow)', d: `M${x1},${MID} H${x2 - 2}` })),
    ...loops.map((loop) => s('path', { class: loop.tone, 'marker-end': `url(#p${loop.tone})`, d: way(loop) })),
  );
}

/** One agent of a card: its orb (in the colour of its model while it works), its role, a note and its model. */
function agentRow({ role, note, model, mark }, { live, models }) {
  const at = live?.[role];
  const tone = MODELS.includes(model) ? model : null;
  return h(
    'div',
    { class: mark === 'removed' ? 'fa drop' : 'fa', 'data-role': role },
    at ? orb({ role, model: at.model, models, size: 22 }) : orb({ role, size: 22, still: true, plain: true }),
    h('b', {}, role),
    h('small', { class: 'cut grow' }, note),
    tone ? pill(tone, models) : chip('ladder'),
  );
}

const rowEl = (row, look) =>
  row.agent
    ? agentRow(row.agent, look)
    : h('span', { class: row.mono ? 'ln mono cut' : 'ln cut', title: row.line }, row.line);

/** The chips at the right of the head of a card. */
function headChips(stage, mark) {
  const fail = failOf(stage);
  return [
    mark === 'added' ? chip('added', 'green') : null,
    stage.kind === 'work' && list(stage.agents).length > 1 ? h('span', { class: 'muted' }, 'in parallel') : null,
    fail ? chip(`${fail} fail`, TONES[fail]) : null,
  ];
}

/** The card of a stage: a button that selects it. */
function card(place, stage, { mark, look }) {
  const { selected, invalid, select } = look;
  const bad = Boolean(invalid?.(place.i));
  const title = `Settings of the ${stage.id ?? ''} stage${MARK_TEXT[mark] ?? ''}`;
  const el = h(
    'div',
    {
      class: ['stage', MARK_CLASS[mark], place.i === selected ? 'sel' : null].filter(Boolean).join(' '),
      'data-stage': stage.id,
      'data-kind': stage.kind,
      'data-mark': mark,
      'data-invalid': bad,
      role: 'button',
      tabindex: '0',
      'aria-pressed': String(place.i === selected),
      title,
      'aria-label': `${title}${bad ? ': has an error' : ''}`,
      style: `left:${place.x}px;top:${place.y}px;width:${place.w}px;height:${place.h}px`,
    },
    h(
      'header',
      {},
      glyph(ICONS[stage.kind] ?? 'eye'),
      h('b', {}, stage.id ?? ''),
      h('span', { class: 'caps' }, stage.kind),
      h('span', { class: 'grow' }),
      ...headChips(stage, mark),
    ),
    h('div', { class: 'sb' }, ...place.rows.map((row) => rowEl(row, look))),
  );
  el.addEventListener('click', () => select?.(place.i));
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      select?.(place.i);
    }
  });
  return el;
}

/** The point on a wire where a stage can go in: it opens the two kinds. */
function insert(point, add) {
  const menu = h('details', { class: 'ins', style: `left:${point.x}px;top:${MID}px` });
  const option = (kind, text) => {
    const el = h('button', { type: 'button', 'data-size': 'small' }, text);
    el.addEventListener('click', () => {
      menu.open = false;
      add(kind, point);
    });
    return el;
  };
  menu.append(
    h('summary', { title: 'Add a stage here', 'aria-label': 'Add a stage here' }, glyph('plus')),
    h('div', {}, option('gates', 'Gates'), option('review', 'Review')),
  );
  return menu;
}

/**
 * The flow of the `stages`. `marks` is what a unit does (`{ stages: { id: mark }, agents: { role: mark } }`, or
 * null), `base` the stages of the pipeline under the unit. `look` has what the cards show and do: `selected`,
 * `invalid(i)`, `select(i)`, `add(kind, { at, after })`, `live` (the agents at work by role), `models`, `pin`,
 * `back` and `softFails`.
 */
export function pipeFlow({ stages, marks = null, base = stages }, look = {}) {
  const dropped = new Set(Object.keys(marks?.stages ?? {}).filter((id) => marks.stages[id] === 'dropped'));
  const removedOf = (stage) =>
    list(base.find((b) => b.id === stage.id)?.agents).filter((a) => marks?.agents[a.role] === 'removed');
  const markOf = (stage) => {
    const own = marks?.stages[stage.id];
    const touched = [...list(stage.agents), ...removedOf(stage)].some((a) => marks?.agents[a.role]);
    return own ?? (touched ? 'agents' : null);
  };
  const rows = (stage) => stageRows(stage, { removed: removedOf(stage), marks: marks?.agents, pin: look.pin });
  const layout = flowLayout(stages, { rows, dropped });
  const texts = loopTexts(layout.loops, look);
  const { land } = layout;
  const pillEl = land
    ? h(
        'span',
        { class: 'pland', style: `left:${land.x}px;top:${MID}px` },
        glyph('branch', 'green'),
        h('span', {}, h('b', {}, 'land'), h('small', {}, 'squash · close')),
      )
    : null;
  return h(
    'div',
    {
      class: 'pflow',
      'data-w': layout.width,
      style: `width:${layout.width}px;height:${layout.height}px`,
    },
    wiresEl(layout),
    ...layout.cards.map((place) => card(place, stages[place.i], { mark: markOf(stages[place.i]), look })),
    pillEl,
    ...(look.add ? layout.inserts.map((point) => insert(point, look.add)) : []),
    ...layout.loops.map((loop, k) =>
      h(
        'span',
        { class: 'loop', style: `left:${loop.label}px;top:${loop.y}px;--c:var(--${TONES[loop.tone]})` },
        texts[k],
      ),
    ),
  );
}

/** A flow is never drawn smaller than this: a narrow box scrolls. */
const LEAST_ZOOM = 0.6;

/** Makes `flow` as small as the width of `box` needs: the whole flow shows, never larger than drawn. */
export function fitFlow(flow, box) {
  const width = Number(flow?.dataset.w);
  if (width > 0 && box.clientWidth > 0) {
    flow.style.zoom = String(Math.max(LEAST_ZOOM, Math.min(1, box.clientWidth / width)));
  }
}
