import { h, s } from '../../shell/dom.mjs';
import { keptMapTickets } from './plan-draft.mjs';
import { LENSES, checkComponents, decidingLens, lensesIn, mockupsLeft, openDecisions } from './plan-lenses.mjs';
import { thinking } from './plan-session.mjs';
import { hasTakes, screenWord, vLabel } from './plan-takes.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const PARTS = [['interview', 'Interview'], ...LENSES];

export const partName = (part) => PARTS.find(([key]) => key === part)?.[1] ?? part;

export const partsOf = (session) => ['interview', ...lensesIn(session)];

const failing = (items) => list(items).filter((one) => one?.ok === false);

const changedWord = (changes) =>
  changes.every((c) => c.change === 'added') ? `${changes.length} new` : `${changes.length} changed`;

const mockupFor = (session, screen) => list(session.mockups).find((m) => m.screen === screen);

function screensNeed(session, screens) {
  const left = screens.filter((one) => mockupsLeft({ ...session, screens: [one] }).length > 0);
  if (left.length === 0) {
    return null;
  }
  return left.length > 1 ? `${left.length} to approve` : screenWord(mockupFor(session, left[0].id));
}

function screensOk(session, screens) {
  const mockup = screens.length === 1 ? mockupFor(session, screens[0].id) : null;
  return mockup?.approved && hasTakes(mockup) ? `${vLabel(mockup, mockup.approved)} approved` : '';
}

export function subRows(session, lens) {
  const impact = session.impact ?? {};
  const since = list(session.signatures?.[lens]?.changes);
  const deciding = decidingLens(session) === lens;
  const decisions = list(impact.decisions);
  const open = openDecisions(session).length;
  const row = (key, name, { items = [], count = items.length, kinds = [], need = null, quiet = false, ok = '' }) => {
    const changes = since.filter((c) => kinds.includes(c.kind));
    const fails = failing(items).length;
    const base = { key, name, count, fails, changes };
    if (quiet) {
      return { ...base, kind: 'quiet', word: '' };
    }
    if (changes.length > 0) {
      return { ...base, kind: 'changed', word: changedWord(changes) };
    }
    if (fails > 0) {
      return { ...base, kind: 'fail', word: `${fails} fails` };
    }
    return need ? { ...base, kind: 'need', word: need } : { ...base, kind: 'ok', word: ok };
  };
  const decisionsRow = () =>
    deciding && decisions.length > 0
      ? row('decisions', 'Decisions', {
          items: decisions,
          kinds: ['decision'],
          need: open > 0 ? `${open} to choose` : null,
        })
      : null;
  if (lens === 'story') {
    return [
      row('story', 'Story', { items: list(impact.story?.stories), count: null, kinds: ['story', 'stories'] }),
      row('places', 'Places', { items: list(impact.places), kinds: ['place'] }),
      row('ways', 'Ways', { items: list(impact.ways), kinds: ['way'] }),
      decisionsRow(),
    ].filter(Boolean);
  }
  if (lens === 'code') {
    const deps = list(impact.deps);
    return [
      row('files', 'Files', { items: list(impact.files), kinds: ['file'] }),
      row('interfaces', 'Interfaces', { items: list(impact.interfaces), kinds: ['interface'] }),
      row('assets', 'Assets', { items: list(impact.assets), kinds: ['asset'] }),
      deps.length > 0 ? row('deps', 'Dependencies', { items: deps, kinds: ['dep'] }) : null,
      decisionsRow(),
    ].filter(Boolean);
  }
  const views = list(session.screens).filter((one) => !one.component);
  const comps = list(session.screens).filter((one) => one.component);
  return [
    row('screens', 'Screens', {
      items: list(impact.screens),
      count: views.length,
      kinds: ['screen', 'mockup'],
      need: screensNeed(session, views),
      ok: screensOk(session, views),
    }),
    row('components', 'Components', {
      items: checkComponents(impact.components),
      kinds: ['component'],
      need: screensNeed(session, comps),
    }),
    row('colour', 'Colour', { quiet: true }),
    row('assets', 'Assets', { items: list(impact.assets), count: list(impact.assets).length, quiet: true }),
    decisionsRow(),
  ].filter(Boolean);
}

export function gateOf(session) {
  const lenses = lensesIn(session);
  const segs = lenses.map((lens) => ({
    lens,
    kind: session.signoff?.[lens] === true ? 'signed' : session.signatures?.[lens]?.changed ? 'changed' : 'open',
  }));
  const signed = segs.filter((one) => one.kind === 'signed').length;
  const tickets = list(session.draft?.tickets).length + keptMapTickets(session).length;
  const open = session.state !== 'done' || list(session.decisions).some((d) => d.status !== 'settled');
  const ready =
    signed === lenses.length &&
    !open &&
    tickets > 0 &&
    !session.published &&
    !thinking(session) &&
    mockupsLeft(session).length === 0 &&
    !list(session.mockups).some((m) => m.checking || m.checksMissing);
  return { segs, signed, of: lenses.length, tickets, ready };
}

const PATHS = {
  check: ['M3.5 8.5l3 3 6-7'],
  chevron: ['M6.5 4.5 10 8l-3.5 3.5'],
  history: ['M2.6 8a5.4 5.4 0 1 0 1.7-3.9M2.4 2.4v2.9h2.9M8 5.2v3l2 1.3'],
  lock: ['M4 7.5h8v6H4zM5.75 7.5v-2a2.25 2.25 0 0 1 4.5 0v2'],
  alert: ['M8 2 14.5 13.5h-13zM8 6.5V10M8 11.9v.2'],
  msg: ['M2.5 3.5h11v7.5H8l-3 2.5V11H2.5z'],
  send: ['M8 13V3M3.75 7.25 8 3l4.25 4.25'],
  undo: ['M5.5 3.5 2.5 6.5l3 3M2.5 6.5h7a3.5 3.5 0 0 1 0 7H6.5'],
  list: ['M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01'],
  graph: [
    'M4 4.5a1.5 1.5 0 1 0 0-.01M12 4.5a1.5 1.5 0 1 0 0-.01M8 12.5a1.5 1.5 0 1 0 0-.01M5.2 5.3 7 10.9M10.8 5.3 9 10.9',
  ],
  link: ['M9.25 2.75h4v4M13.25 2.75 7.5 8.5', 'M11.5 9.5v3.75H2.75V4.5H6.5'],
  takes: ['M2 3.5h3.5v9H2zM6.25 3.5h3.5v9h-3.5zM10.5 3.5H14v9h-3.5z'],
  swipe: ['M2.5 3.5h11v9h-11zM8 2v12'],
  overlay: ['M2.5 5.5h8v8h-8z', 'M5.5 5.5v-3h8v8h-3'],
  branch: [
    'M2.5 3.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0M2.5 12.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0M10.5 5.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0',
    'M4 5v6M12 7c0 2.5-8 1.5-8 4',
  ],
  fold: ['M3 8h10M5.5 4 8 6.5 10.5 4M5.5 12 8 9.5l2.5 2.5'],
  minus: ['M3 8h10'],
  stop: ['M4.5 4.5h7v7h-7z'],
};
const RING = 'M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5z';

export const glyph = (name) =>
  s(
    'svg',
    { class: 'pf-glyph', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
    ...PATHS[name].map((d) => s('path', { d })),
  );

const path = (d, extra = {}) => s('path', { d, ...extra });
const dot = (cx, cy, r) => s('circle', { cx, cy, r, class: 'pf-fill' });

export function mark(kind) {
  const svg = (...kids) =>
    s('svg', { class: 'pf-mark', 'data-mark': kind, viewBox: '0 0 16 16', 'aria-hidden': 'true' }, ...kids);
  switch (kind) {
    case 'done':
    case 'signed':
    case 'ok':
      return svg(path(RING), path('M5.25 8.25l2 2 3.5-4'));
    case 'changed':
      return svg(path('M10.3 2.2A6.25 6.25 0 1 0 13.8 5.7'), path('M5.25 8.25l2 2 3.5-4'), dot(12.9, 3.1, 1.9));
    case 'asking':
    case 'waiting':
      return svg(path(RING, { 'stroke-dasharray': '3 2.2' }), dot(8, 8, 2));
    case 'ready':
    case 'need':
      return kind === 'need' ? svg(path(PATHS.alert[0])) : svg(path(RING), dot(8, 8, 1.25));
    case 'fail':
      return svg(path(RING), path('M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5'));
    case 'blocked':
      return svg(path(PATHS.lock[0]));
    default:
      return null;
  }
}

const KIND_TONES = {
  signed: 'green',
  done: 'green',
  ok: 'green',
  changed: 'amber',
  asking: 'blue',
  waiting: 'blue',
  ready: 'blue',
  info: 'blue',
  blocked: 'grey',
  fail: 'red',
};

export const kindChip = (kind, ...kids) =>
  h('span', { class: 'chip', 'data-tone': KIND_TONES[kind] ?? 'grey', 'data-kind': kind }, ...kids);

export const costOf = (session) => `$${(Number(session.costUsd) || 0).toFixed(2)}`;

export const warningsIn = (session) => list(session.draft?.tickets).reduce((n, t) => n + list(t.warnings).length, 0);

export function ticketsState(session) {
  const total = list(session.draft?.tickets).length + keptMapTickets(session).length;
  const warnings = warningsIn(session);
  if (session.published?.complete) {
    return { kind: 'ok', total, warnings, word: 'on the board' };
  }
  return warnings > 0
    ? { kind: 'need', total, warnings, word: plural(warnings, 'warning') }
    : { kind: total > 0 ? 'ok' : 'blocked', total, warnings, word: total > 0 ? 'no warnings' : '' };
}
