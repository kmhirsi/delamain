import { h } from '../../shell/dom.mjs';

const kept = new Map();
const SWATCH = { new: 'k-new', add: 'k-new', remove: 'k-remove' };
const KINDS = [
  ['new', 'New'],
  ['edit', 'Changed'],
  ['remove', 'Removed'],
];

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const typing = (el) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(el?.tagName);

export function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
}

export function seg(name, choices, now, pick, extra = {}) {
  return h(
    'div',
    { class: 'seg', role: 'group', 'aria-label': name, ...extra },
    ...choices.map(([key, ...text]) =>
      button(`${name.toLowerCase()}:${key}`, () => pick(key), { 'aria-pressed': String(now === key) }, ...text),
    ),
  );
}

export function heldOf(session, part) {
  const key = `${session.id}:${part}`;
  if (!kept.has(key)) {
    kept.set(key, { at: null, open: new Set(), top: 0, hit: null });
  }
  return kept.get(key);
}

export function asks(fx, part) {
  const to = (one) => fx.ui?.aimTo?.(part, one);
  return Object.assign(to, { wire: (go) => fx.ui?.wire?.(part, go) });
}

export const swatch = (change) => h('i', { class: `pc-swatch ${SWATCH[change] ?? 'k-edit'}` });

export const legend = () => KINDS.map(([kind, word]) => h('span', {}, swatch(kind), word));

function rowOf(one, hit) {
  const row = button(
    one.item ?? `row:${one.key}`,
    () => hit(one.key),
    {
      class: 'pc-row',
      'data-key': one.key,
      'data-change': one.change ?? null,
      'data-ok': String(!one.bad),
      'data-wrap': one.wrap ? '' : null,
      'data-off': one.off ? '' : null,
      'aria-pressed': 'false',
      title: one.title ?? one.name,
    },
    one.lead ?? swatch(one.change),
    h('span', { class: 'pc-name' }, one.name),
    one.flag ? h('span', { class: 'pc-flag', 'aria-label': one.flag, title: one.flag }, '▲') : null,
    one.off ? h('span', { class: 'lens-num' }, 'not on this screen') : null,
    one.end ? h('span', { class: 'lens-num' }, one.end) : null,
  );
  return one.act ? h('div', { class: 'pc-line' }, row, one.act) : row;
}

function section({ name, rows, tests = [] }, hit, held) {
  const folded =
    tests.length > 0
      ? h(
          'details',
          { open: held.open.has(name) ? true : null },
          h('summary', {}, plural(tests.length, 'test')),
          ...tests.map((one) => rowOf(one, hit)),
        )
      : null;
  folded?.addEventListener('toggle', () => held.open[folded.open ? 'add' : 'delete'](name));
  return h(
    'section',
    { 'aria-label': name },
    name ? h('h3', {}, name) : null,
    ...rows.map((one) => rowOf(one, hit)),
    folded,
  );
}

export function pane({
  groups,
  held,
  main,
  show,
  top = [],
  after = [],
  says = null,
  rest = () => [],
  open = null,
  keep = false,
  fresh = false,
  ask = null,
  label = 'Changes',
  anchors = ['files', 'map'],
}) {
  held.open ??= new Set();
  const full = groups.filter((g) => g.rows.length > 0 || (g.tests ?? []).length > 0);
  const entries = new Map(full.flatMap((g) => [...g.rows, ...(g.tests ?? [])]).map((one) => [one.key, one]));
  const foot = says ? h('p', { class: 'pc-foot', role: 'status' }) : null;
  const listEl = h('div', { class: 'pc-list', 'aria-label': label });
  const rows = () => [...listEl.querySelectorAll('.pc-row')];
  const tell = () => {
    const one = entries.get(held.at);
    for (const row of rows()) {
      row.setAttribute('aria-pressed', String(row.dataset.key === held.at));
    }
    foot?.replaceChildren(...(one ? says(one) : rest()).filter(Boolean));
  };
  const reveal = () => {
    const row = rows().find((el) => el.dataset.key === held.at);
    const fold = row?.closest('details');
    if (fold) {
      fold.open = true;
    }
    row?.scrollIntoView({ block: 'nearest' });
    return row;
  };
  const go = (key) => {
    const known = entries.has(key);
    if (!known && keep) {
      return;
    }
    held.at = known ? key : null;
    show(entries.get(held.at) ?? null);
    tell();
    ask?.(entries.get(held.at) ?? null);
    reveal()?.focus({ preventScroll: true });
  };
  const hit = (key) => {
    if (open && held.at === key) {
      open(entries.get(key));
    } else {
      go(key);
    }
  };
  listEl.append(...full.map((group) => section(group, hit, held)), ...after.filter(Boolean));
  listEl.addEventListener('scroll', () => {
    held.top = listEl.scrollTop;
  });
  globalThis.requestAnimationFrame?.(() => {
    listEl.scrollTop = held.top ?? 0;
  });
  const el = h(
    'div',
    { class: 'pc' },
    h('div', { class: 'pc-side', 'data-anchor': anchors[0] }, ...top, listEl),
    h('div', { class: 'pc-map', 'data-anchor': anchors[1] }, main, foot),
  );
  el.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (typing(e.target)) {
      return;
    }
    if (step) {
      const seen = rows().filter((row) => !row.closest('details:not([open])'));
      const now = seen.findIndex((row) => row.dataset.key === held.at);
      e.preventDefault();
      e.stopPropagation();
      go(seen[Math.min(seen.length - 1, Math.max(0, now + step))]?.dataset.key);
    } else if (e.key === 'Escape' && held.at && !keep) {
      e.stopPropagation();
      go(null);
    }
  });
  ask?.wire?.(keep ? null : go);
  if (held.at && !entries.has(held.at) && !keep) {
    held.at = null;
    queueMicrotask(() => ask?.(null));
  } else if (held.at && fresh) {
    globalThis.requestAnimationFrame?.(() => show(entries.get(held.at) ?? null));
  }
  tell();
  return { el, go, tell, reveal };
}
