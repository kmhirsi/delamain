import { h } from '../../shell/dom.mjs';
import { kitRow } from '../../shell/canvas-kit.mjs';

const FILES_PER_CPU = 2;

export const LIMITS = {
  slots: {
    mark: 'helpers',
    name: 'Agents at once',
    title: 'Fewer does not stop running agents: they finish their round first.',
  },
  gates: {
    mark: 'gauge',
    name: 'Gates at once',
    title: 'Fewer does not stop a running gate; more lets a waiting gate in at once.',
  },
  files: {
    mark: 'file',
    name: 'Test files per gate',
    title: 'How many test files one gate runs at once. A change applies to the next gate.',
  },
};

export const autoFiles = (cpus) => Math.max(1, cpus * FILES_PER_CPU);

export function crowdOf({ gates, files, cpus }) {
  const room = autoFiles(cpus);
  const each = files ?? room;
  return gates * each > room
    ? `${gates} gates of ${each} files are more than the ${room} this machine runs well`
    : null;
}

function button(mark, label, { disabled, click }) {
  const el = h('button', { type: 'button', 'aria-label': label, title: label, disabled }, mark);
  el.addEventListener('click', click);
  return el;
}

export function limitRow(id, { value, max, auto = null, still = false, busy = false, note = null }, change) {
  const { mark, name, title } = LIMITS[id];
  const k = value ?? auto;
  const less = button('−', `${name}: one less`, { disabled: still || k <= 1, click: () => change(k - 1) });
  const more = button('+', `${name}: one more`, { disabled: still || k >= max, click: () => change(k + 1) });
  const count = h('b', { 'aria-live': 'polite' }, value === null ? `auto (${k})` : String(value));
  const reset =
    auto === null
      ? null
      : button('auto', `${name}: the default`, { disabled: still || value === null, click: () => change('default') });
  const end = h('span', { class: 'stepper', title, 'aria-busy': busy || null }, less, count, more);
  return kitRow(mark, name, h('span', { class: 'ex-end' }, note, reset, end));
}

export function limitsField(model, parent, picked) {
  const { limits } = model;
  if (!limits) {
    return null;
  }
  const { slots, tests } = limits;
  const own = model.features?.find((f) => f.n === parent)?.slots;
  const now = { slots: own ?? slots.now, gates: tests.gates.now, files: tests.files.now ?? null };
  const most = { slots: slots.max, gates: tests.gates.max, files: tests.files.max };
  const valueOf = (id) => (picked[id] === 'default' ? null : (picked[id] ?? now[id]));
  const rows = Object.keys(LIMITS).map((id) => ({
    id,
    now: now[id],
    value: valueOf(id),
    max: most[id],
    auto: id === 'files' ? autoFiles(tests.cpus) : null,
  }));
  return { rows, crowd: crowdOf({ gates: valueOf('gates'), files: valueOf('files'), cpus: tests.cpus }) };
}

export function limitsAsked(field) {
  const changed = (field?.rows ?? []).filter(({ value, now }) => value !== now);
  return changed.length > 0 ? Object.fromEntries(changed.map(({ id, value }) => [id, value ?? 'default'])) : undefined;
}

export const limitsBlock = ({ rows, crowd }, change) =>
  h(
    'section',
    { class: 'delegate-limits', 'aria-label': 'At the same time' },
    h('h3', { class: 'caps' }, 'At the same time'),
    ...rows.map((row) => limitRow(row.id, row, (k) => change({ [row.id]: k }))),
    crowd ? h('p', { class: 'banner', 'data-size': 'line', role: 'status' }, crowd) : null,
    h('p', { class: 'delegate-hint' }, 'Most tickets have two agents at work. A gate is the tests of one ticket.'),
  );
