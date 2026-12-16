import { s } from '../../shell/dom.mjs';
import { capital } from './agents-marks.mjs';
import { modelName, tierClass } from '../../shell/marks.mjs';

const R = 7;
const D = R * Math.sqrt(3) + 1.5;
const C = 22;
const BOX = 44;
const OPTIMIZER_MODEL = 'tier2';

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

export function hiveCells(roles, live, free) {
  const names = [...new Set([...roles, ...Object.keys(live)])].filter((role) => role !== 'orchestrator');
  return [
    ...names.map((role) => ({ role, live: live[role] ?? null })),
    ...Array.from({ length: Math.max(0, free) }, () => ({ free: true })),
  ];
}

const at = (angle, distance) => [C + distance * Math.cos(angle), C + distance * Math.sin(angle)];

export function cellPlace(i) {
  const step = Math.PI / 3;
  if (i < 6) {
    return at(step * i - Math.PI / 6, D);
  }
  if (i >= 18) {
    return null;
  }
  const k = i - 6;
  return k % 2 === 0 ? at(step * (k / 2) - Math.PI / 6, 2 * D) : at(step * ((k - 1) / 2), Math.sqrt(3) * D);
}

const points = (cx, cy) =>
  Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    return `${(cx + R * Math.cos(a)).toFixed(2)},${(cy + R * Math.sin(a)).toFixed(2)}`;
  }).join(' ');

const titled = (text) => s('title', {}, text);

function roleCell({ role, live }, [x, y], i, models) {
  const tone = (live && tierClass(live.model)) || 'blue';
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

export function hiveCore(live, models) {
  const turn = live.orchestrator ?? null;
  const on = turn?.model ? ` on ${modelName(turn.model, models)}` : '';
  return {
    lit: Boolean(turn),
    tone: (turn && tierClass(turn.model)) || 'blue',
    title: turn ? `Orchestrator: thinks${on}` : 'Orchestrator: idle',
  };
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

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
