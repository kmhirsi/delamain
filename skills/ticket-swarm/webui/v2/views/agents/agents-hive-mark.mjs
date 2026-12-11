// The mark of the Agents view: a honeycomb. The centre cell has the count at work and is the orchestrator (its
// border is lit in the colour of the model while the orchestrator thinks), a cell around it stands for each agent
// role (lit in the colour of the model while that agent thinks), a dashed cell for each free slot. The styles are
// in `agents.css`. The import has no DOM access.
import { MODELS } from '../../../../runner/interface-ladder.mjs';
import { s } from '../../shell/dom.mjs';
import { capital } from './agents-marks.mjs';
import { modelName } from '../../shell/marks.mjs';

/** The radius of a cell and the distance of two cells, in units of the view box. */
const R = 7;
const D = R * Math.sqrt(3) + 1.5;
/** The centre of the mark and the size of its view box with one ring. */
const C = 22;
const BOX = 44;
/** The model of an optimizer run: its own tier. */
const OPTIMIZER_MODEL = 'sonnet';

/**
 * The agents that think now, by role: `{ model, count }`. `hive` is the part of the view model with the agents
 * of the live runs, the optimizer runs and the orchestrators.
 */
export function liveByRole(hive) {
  const live = {};
  const add = (role, model) => {
    live[role] ??= { model: model ?? null, count: 0 };
    live[role].model ??= model ?? null;
    live[role].count++;
  };
  for (const { role, model } of hive?.agents ?? []) {
    add(role, model);
  }
  for (const _ of hive?.optimizers ?? []) {
    add('optimizer', OPTIMIZER_MODEL);
  }
  for (const { model } of (hive?.orchestrators ?? []).filter((o) => o.state === 'turn')) {
    add('orchestrator', model);
  }
  return live;
}

/**
 * The cells around the centre, in order: one per role of `roles` and per role at work that is not in them, then one
 * per free slot. The orchestrator takes no slot: its cell is the centre. A cell is `{ role, live }` or
 * `{ free: true }`.
 */
export function hiveCells(roles, live, free) {
  const names = [...new Set([...roles, ...Object.keys(live)])].filter((role) => role !== 'orchestrator');
  return [
    ...names.map((role) => ({ role, live: live[role] ?? null })),
    ...Array.from({ length: Math.max(0, free) }, () => ({ free: true })),
  ];
}

const at = (angle, distance) => [C + distance * Math.cos(angle), C + distance * Math.sin(angle)];

/**
 * The place of cell `i`, as `[x, y]`: the first 6 cells make the ring around the centre, the next 12 the ring
 * around that one. A cell after those has no place.
 */
export function cellPlace(i) {
  const step = Math.PI / 3;
  if (i < 6) {
    return at(step * i - Math.PI / 6, D);
  }
  if (i >= 18) {
    return null;
  }
  const k = i - 6;
  // The corners of the second ring are 2 cells away; a cell between two corners is nearer.
  return k % 2 === 0 ? at(step * (k / 2) - Math.PI / 6, 2 * D) : at(step * ((k - 1) / 2), Math.sqrt(3) * D);
}

const points = (cx, cy) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${(cx + R * Math.cos(a)).toFixed(2)},${(cy + R * Math.sin(a)).toFixed(2)}`;
  }).join(' ');

const titled = (text) => s('title', {}, text);

/** The cell of a role: lit with one pip per agent while it thinks. */
function roleCell({ role, live }, [x, y], i, models) {
  const tone = live && MODELS.includes(live.model) ? live.model : 'blue';
  const shown = Math.min(live?.count ?? 0, 3);
  const pips = Array.from({ length: shown }, (_, k) =>
    s('circle', { class: 'pip', cx: (x + (k - (shown - 1) / 2) * 4).toFixed(2), cy: y.toFixed(2), r: 1.4 }),
  );
  const on = live?.model ? ` on ${modelName(live.model, models)}` : '';
  const text = live ? `${live.count} at work${on}` : 'idle';
  return s(
    'g',
    { style: `--m:var(--${live ? tone : 'grey'});--d:${(i * -0.4).toFixed(1)}s` },
    s('polygon', { class: live ? 'cell lit' : 'cell', points: points(x, y) }),
    ...pips,
    titled(`${capital(role)}: ${text}`),
  );
}

/**
 * The centre cell, which is the orchestrator: `lit` while it thinks, `tone` the colour of its model, `title` what
 * it does in words. `live` is the answer of `liveByRole`.
 */
export function hiveCore(live, models) {
  const turn = live.orchestrator ?? null;
  const on = turn?.model ? ` on ${modelName(turn.model, models)}` : '';
  return {
    lit: Boolean(turn),
    tone: turn && MODELS.includes(turn.model) ? turn.model : 'blue',
    title: turn ? `Orchestrator: thinks${on}` : 'Orchestrator: idle',
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The mark. `roles` are the role names of the roster, `hive` the agents at work and `free` the count of free
 * slots; `models` names a model in the words of the Provider.
 */
export function hiveMark({ roles, hive, free = 0, models }) {
  const live = liveByRole(hive);
  const cells = hiveCells(roles, live, free)
    .map((cell, i) => ({ cell, i, place: cellPlace(i) }))
    .filter(({ place }) => place);
  const drawn = cells.map(({ cell, i, place }) =>
    cell.free
      ? s('polygon', { class: 'cell free', points: points(...place) }, titled('1 free slot'))
      : roleCell(cell, place, i, models),
  );
  const count = Object.entries(live)
    .filter(([role]) => role !== 'orchestrator')
    .reduce((sum, [, { count: n }]) => sum + n, 0);
  const core = hiveCore(live, models);
  // A second ring needs more room: the mark keeps its size and its cells get smaller.
  const pad = cells.length > 6 ? D : 0;
  return s(
    'svg',
    {
      class: 'hive-mark',
      viewBox: `${-pad} ${-pad} ${BOX + 2 * pad} ${BOX + 2 * pad}`,
      role: 'img',
      'aria-label': `${plural(count, 'agent')} at work, ${plural(free, 'free slot')}`,
    },
    ...drawn,
    s(
      'g',
      { style: `--m:var(--${core.tone})` },
      s('polygon', { class: core.lit ? 'cell core lit' : 'cell core', points: points(C, C) }),
      s('text', { x: C, y: 25.2 }, String(count)),
      titled(core.title),
    ),
  );
}
