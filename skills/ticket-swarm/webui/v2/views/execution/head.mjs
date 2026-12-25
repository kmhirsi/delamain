import { h, icon, menuOf } from '../../shell/dom.mjs';
import { iconButton } from '../../shell/canvas-kit.mjs';
import { pendingNote, pendingOf } from '../../shell/pending.mjs';
import { VIEW_NAMES } from '../../shell/seat.mjs';
import { answerHash, hashOf, runningOf } from './facts.mjs';
import { drawLimits, repoLimits } from './limits-box.mjs';
import { settingsRows } from './settings.mjs';

const ORDER = ['done', 'run', 'need', 'wait'];

export const LENSES = [
  { id: null, name: 'Tickets', mark: 'branch' },
  { id: 'code', name: VIEW_NAMES.code, mark: 'structure' },
  { id: 'story', name: VIEW_NAMES.story, mark: 'stories' },
  { id: 'ui', name: VIEW_NAMES.ui, mark: 'image' },
  { id: 'demo', name: 'Demo', mark: 'play' },
];

const money = (usd) => `$${(usd ?? 0).toFixed(2)}`;

export const stateEl = ({ tone, word, time, live, title }) =>
  h(
    'span',
    { class: 'ex-state', 'data-tone': tone, 'data-live': String(Boolean(live)), title },
    h('i', {}),
    h('b', {}, word),
    time ? h('small', {}, time) : null,
  );

function act(words, { mark = null, main = false, click }) {
  const el = h('button', { type: 'button', class: main ? 'primary' : null }, mark ? icon(mark) : null, words);
  el.addEventListener('click', click);
  return el;
}

const menu = (mark, title, rows) => menuOf({ kind: 'kit-icon', title, name: 'ex-menu' }, [icon(mark)], ...rows);

function runControl(context, acts) {
  const { run, phase, info, due } = context;
  if (phase === 'ready') {
    return [
      act('Send back', { click: () => acts['send-back'](context) }),
      act('Merge', { mark: 'check', main: true, click: () => acts.merge(context) }),
    ];
  }
  if (run?.pause) {
    return [act('Resume', { mark: 'play', main: true, click: () => acts.resume(context) })];
  }
  if (run?.live) {
    const now = act('Pause now', { click: () => acts.pause(context) });
    const drain = act('Finish, then stop', { click: () => acts.drain(context) });
    return [menu('pause', 'Pause', [now, drain])];
  }
  if (['restart', 'land', 'start'].includes(due?.act)) {
    return [act(due.word, { mark: 'play', main: true, click: () => acts[due.act](context) })];
  }
  return info.terminal ? [h('small', { class: 'ex-note' }, 'Runs from a terminal')] : [];
}

function behindControl(context, acts) {
  const { feature, info } = context;
  if (!(feature.behind > 0) || info.catchUp) {
    return null;
  }
  const el = iconButton('download', `${feature.behind} commits behind main: catch up`, () => acts.catchup(context));
  el.className = 'ex-behind';
  el.append(h('small', {}, String(feature.behind)));
  return el;
}

const lensLinks = (feature, lens) =>
  h(
    'nav',
    { class: 'seg ex-lenses', 'aria-label': 'The contract' },
    ...LENSES.map(({ id, name, mark }) =>
      h(
        'a',
        { href: hashOf(feature, { lens: id }), title: name, 'aria-current': lens === id ? 'page' : null },
        icon(mark),
        h('span', {}, name),
      ),
    ),
  );

function barEl({ kinds, looks }) {
  const cells = [...kinds].toSorted(([, a], [, b]) => ORDER.indexOf(a) - ORDER.indexOf(b));
  return h(
    'span',
    { class: 'ex-bar', 'aria-hidden': 'true' },
    ...cells.map(([n, kind]) => h('i', { 'data-kind': kind, 'data-look': looks.get(n) })),
  );
}

function drawHead(head, seen, kids) {
  const now = JSON.stringify(seen);
  if (head.dataset.seen !== now) {
    head.dataset.seen = now;
    head.replaceChildren(...kids().filter(Boolean));
  }
}

function settingsMenu(head) {
  head.settings ??= menu('steer', 'Run settings', []);
  return head.settings;
}

function fillSettings(head, context, { post }) {
  const box = settingsMenu(head).lastElementChild;
  const again = () => fillSettings(head, context, { post });
  const { feature, model } = context;
  const own = model.webui?.selected === `p${feature.n}` ? model.run : null;
  const rows = settingsRows(context, { post, again });
  const drawn = rows.map((row) => [row.textContent, row.querySelector('[aria-busy]') !== null]);
  const seen = JSON.stringify([feature.n, own?.live, feature.backup, feature.lockedProvider, drawn]);
  if (box.dataset.seen !== seen) {
    box.dataset.seen = seen;
    box.replaceChildren(...rows);
  }
}

export function openHead(head, context, { lens, acts, post }) {
  const { feature, state, kinds, run, due, info, phase } = context;
  const seen = [
    [feature.n, feature.title, feature.done, feature.total, feature.costUsd, feature.behind],
    [state, [...kinds.values()], [...context.looks.values()], lens, due, phase],
    [run?.live, run?.pause, info.terminal, Boolean(info.catchUp)],
  ];
  drawHead(head, seen, () => [
    h(
      'a',
      { class: 'button kit-bare', href: '#map', title: 'All features (Esc)', 'aria-label': 'All features' },
      icon('back'),
    ),
    h('h1', {}, h('span', {}, feature.title ?? ''), feature.n ? h('code', {}, `#${feature.n}`) : null),
    feature.n ? lensLinks(feature, lens) : null,
    stateEl(state),
    phase ? null : h('span', { class: 'ex-count' }, h('b', {}, String(feature.done)), ` of ${feature.total}`),
    h('span', { class: 'ex-cost', title: 'Spent so far' }, money(feature.costUsd)),
    behindControl(context, acts),
    due?.act === 'answer' ? h('a', { class: 'button primary', href: answerHash(due.id) }, due.word) : null,
    ...(feature.n ? runControl(context, acts) : []),
    feature.n ? settingsMenu(head) : null,
    barEl(context),
  ]);
  if (feature.n) {
    fillSettings(head, context, { post });
  }
}

function repoBox(head, model, again) {
  head.limits ??= h('div', { class: 'ex-limits ex-limits-all', role: 'group', 'aria-label': 'All features' });
  drawLimits(head.limits, repoLimits(model), { caption: 'All features', again });
  return head.limits;
}

export function mapHead(head, contexts, { model, again }) {
  const running = runningOf(contexts);
  const live = contexts.some(({ working }) => working);
  const limits = repoBox(head, model, again);
  drawHead(head, ['map', running, live, pendingOf(['stale'], model)], () => [
    h('h1', {}, h('span', {}, 'Execution')),
    limits,
    stateEl(live ? { tone: 'blue', word: 'Running', live } : { tone: 'grey', word: 'Nothing runs' }),
    h('span', { class: 'grow' }),
    pendingNote(['stale'], model),
  ]);
}
