import { h, s } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';
import { keptMapTickets } from './plan-draft.mjs';
import { LENSES, blockers, checkComponents, lensesIn, mockupsLeft, openDecisions } from './plan-lenses.mjs';
import { createWaits, stateOf } from './plan-mockups.mjs';
import { asking, label, thinking, titleOf } from './plan-session.mjs';
import { hasTakes, screenWord, vLabel } from './plan-takes.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const PARTS = [['interview', 'Interview'], ...LENSES];

export const partName = (part) => PARTS.find(([key]) => key === part)?.[1] ?? part;

export const partsOf = (session) => ['interview', ...lensesIn(session)];

const failing = (items) => list(items).filter((one) => one?.ok === false);

export function lensState(session, lens, impacting = false) {
  const sig = session.signatures?.[lens];
  const at = sig?.signedAt ? `r${sig.signedAt}` : null;
  if (session.impactRunning || impacting) {
    return { kind: 'waiting', word: 'estimating', loud: false };
  }
  if (!session.impact) {
    return { kind: 'blocked', word: 'no impact yet', loud: false };
  }
  if (session.signoff?.[lens] === true) {
    return { kind: 'signed', word: at ? `signed at ${at}` : 'signed', loud: false };
  }
  if (sig?.changed) {
    return { kind: 'changed', word: at ? `changed since ${at}` : 'changed since signed', loud: true };
  }
  const left = blockers(session, lens).length;
  if (left > 0) {
    return { kind: 'blocked', word: `blocked by ${left}`, loud: false };
  }
  return { kind: 'ready', word: 'to sign', loud: true };
}

export function interviewState(session) {
  if (thinking(session)) {
    return { kind: 'waiting', word: 'writing', loud: false };
  }
  const open = asking(session);
  if (open.length > 0) {
    return { kind: 'asking', word: `${label(session, open[0])} asks you`, loud: true };
  }
  const settled = list(session.decisions).filter((d) => !d.lookup && d.status === 'settled').length;
  return { kind: 'done', word: `${settled} settled`, loud: false };
}

export const partState = (session, part, impacting = false) =>
  part === 'interview' ? interviewState(session) : lensState(session, part, impacting);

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
  const deciding = lensesIn(session).at(-1) === lens;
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

const undrawnOf = (session) =>
  list(session.screens).filter(
    (one) => stateOf(list(session.mockups).find((m) => m.screen === one.id) ?? { versions: [] }) === 'to draw',
  );

export function nextThings(session, impacting = false) {
  const things = asking(session).map((d) => ({ part: 'interview', sub: null, text: `answer ${label(session, d)}` }));
  if (!session.draft || session.published || session.impactRunning || impacting) {
    return things;
  }
  if (!session.impact) {
    return [...things, { part: lensesIn(session)[0], sub: null, text: 'estimate the impact' }];
  }
  for (const lens of lensesIn(session)) {
    if (session.signoff?.[lens] === true) {
      continue;
    }
    const name = partName(lens);
    const rows = subRows(session, lens);
    const mine = [
      ...rows.filter((r) => r.fails > 0).map((r) => ({ part: lens, sub: r.key, text: `fix ${r.fails} in ${r.name}` })),
      ...(rows.some((r) => r.key === 'decisions')
        ? openDecisions(session).map((d) => ({ part: lens, sub: 'decisions', text: `choose: ${d.question}` }))
        : []),
      ...(lens === 'ui' && undrawnOf(session).length > 0
        ? [{ part: lens, sub: null, draw: true, text: `draw ${plural(undrawnOf(session).length, 'mockup')}` }]
        : []),
      ...(lens === 'ui'
        ? list(session.screens)
            .filter((one) => !undrawnOf(session).includes(one))
            .filter((one) => mockupsLeft({ ...session, screens: [one] }).length > 0)
            .map((one) => ({
              part: lens,
              sub: one.component ? 'components' : 'screens',
              screen: one.id,
              text: `approve ${one.title}`,
            }))
        : []),
    ];
    const again = session.signatures?.[lens]?.changed;
    things.push(
      ...(mine.length > 0 ? mine : [{ part: lens, sub: null, text: `sign ${name}${again ? ' again' : ''}` }]),
    );
  }
  return things;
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

export function askForm(name, submit, ...parts) {
  const form = h('form', { class: name }, ...parts);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit();
  });
  return form;
}

export function askBox({ name, chip, field, value = '', typed, send, busy, submit }) {
  const input = h('input', { autocomplete: 'off', maxlength: 8000, ...field });
  input.value = value;
  input.addEventListener('input', () => typed?.(input.value));
  const go = h(
    'button',
    { type: 'submit', class: 'primary', 'data-item': send.item, disabled: busy ? true : null },
    ...send.label,
  );
  return askForm(
    name,
    () => {
      const text = input.value.trim();
      if (text && !busy) {
        submit(text);
      }
    },
    chip,
    input,
    go,
  );
}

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

function button(item, click, props, ...kids) {
  const el = h('button', { type: 'button', 'data-item': item, ...props }, ...kids);
  el.addEventListener('click', click);
  return el;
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

function top(session, actions) {
  const named = actions.shell
    ? []
    : [h('a', { class: 'back', href: '#plan' }, 'All sessions'), h('h1', { class: 'pf-title' }, titleOf(session))];
  return h(
    'div',
    { class: 'pf-top' },
    ...named,
    h(
      'div',
      { class: 'pf-meta' },
      h('span', {}, `${tierName('tier3')} · ${costOf(session)}`),
      button(
        'history',
        () => (actions.history ? actions.historyClose?.() : actions.historyOpen?.()),
        {
          class: 'pf-history toggle',
          title: 'Every revision of the plan',
          'aria-pressed': String(Boolean(actions.history)),
        },
        glyph('history'),
        'History · ',
        h('b', {}, `r${session.rev ?? 0}`),
      ),
    ),
  );
}

function partRow(session, actions, part, current) {
  const state = partState(session, part, actions.impacting);
  const row = button(
    `part:${part}`,
    () => actions.pick?.(part, null),
    {
      class: 'pf-row',
      'data-kind': state.kind,
      'data-loud': String(state.loud),
      'aria-current': current === part ? 'true' : null,
    },
    mark(state.kind),
    h('span', { class: 'pf-name' }, partName(part)),
    h('span', { class: 'pf-word', title: state.word || null }, state.word),
  );
  const subs =
    part === 'interview' || !session.impact
      ? []
      : subRows(session, part).map((one) =>
          h(
            'li',
            {},
            button(
              `sub:${part}:${one.key}`,
              () => actions.pick?.(part, one.key),
              {
                class: 'pf-sub',
                'data-kind': one.kind,
                'aria-current': current === part && actions.sub === one.key ? 'true' : null,
              },
              h('span', { class: 'pf-name' }, one.name),
              one.count ? h('small', { class: 'pf-count' }, String(one.count)) : null,
              h('span', { class: 'pf-word', title: one.word || null }, one.word),
              mark(one.kind),
            ),
          ),
        );
  return h(
    'li',
    { class: 'pf-part', 'data-part': part, 'data-kind': state.kind },
    row,
    subs.length > 0 ? h('ol', { class: 'pf-subs' }, ...subs) : null,
  );
}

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

function ticketsRow(session, actions, current) {
  const state = ticketsState(session);
  if (state.total === 0) {
    return null;
  }
  return h(
    'li',
    { class: 'pf-part', 'data-part': 'tickets', 'data-kind': state.kind },
    button(
      'part:tickets',
      () => actions.pick?.('tickets', null),
      {
        class: 'pf-row',
        'data-kind': state.kind,
        'data-loud': String(state.warnings > 0),
        'aria-current': current === 'tickets' ? 'true' : null,
      },
      mark(state.kind),
      h('span', { class: 'pf-name' }, `Tickets · ${state.total}`),
      h('span', { class: 'pf-word', title: state.word || null }, state.word),
    ),
  );
}

function publishedFoot(session, actions, current) {
  const { published } = session;
  if (published.complete || current === 'tickets') {
    const line = published.complete
      ? `On the board under #${published.parent}`
      : 'Some tickets are not on the board yet';
    return h('div', { class: 'pf-foot' }, h('p', { class: 'pf-gate', 'data-item': 'gate-done' }, line));
  }
  return h(
    'div',
    { class: 'pf-foot' },
    button(
      'gate-create',
      () => actions.create?.(),
      { class: 'pf-gate pf-create', disabled: actions.publishing ? true : null },
      h('span', { class: 'pf-name' }, actions.publishing ? 'Creating…' : 'Next: create the missing tickets'),
    ),
  );
}

function foot(session, actions, current) {
  if (session.published) {
    return publishedFoot(session, actions, current);
  }
  const things = nextThings(session, actions.impacting);
  const next =
    things.length > 0
      ? button(
          'next',
          () => actions.pick?.(things[0].part, things[0].sub, things[0].screen),
          { class: 'pf-next', title: things.map((t) => t.text).join('\n') },
          glyph('chevron'),
          h('span', { class: 'pf-name' }, `Next: ${things[0].text}`),
          h('span', { class: 'pf-word' }, `${things.length} need you`),
          h('kbd', {}, 'N'),
        )
      : h('p', { class: 'pf-next pf-none', 'data-item': 'next-none' }, 'Nothing needs you');
  const gate = gateOf(session);
  const bar = h(
    'div',
    { class: 'pf-gatebar', role: 'img', 'aria-label': `${gate.signed} of ${gate.of} signed` },
    ...gate.segs.map((one) => h('i', { 'data-kind': one.kind, title: `${partName(one.lens)}: ${one.kind}` })),
  );
  const here = current === 'tickets';
  const waits = createWaits(session);
  const tickets = plural(gate.tickets, 'ticket');
  const counted = h('span', { class: 'pf-word' }, `${gate.signed} of ${gate.of} signed`);
  const line =
    gate.ready && !here
      ? button(
          'gate-create',
          () => actions.create?.(),
          {
            class: 'pf-gate pf-create',
            disabled: actions.publishing ? true : null,
            title: 'Open the Tickets step: read, edit and create the tickets.',
          },
          h('span', { class: 'pf-name' }, actions.publishing ? 'Creating…' : `Next: create ${tickets}`),
          counted,
        )
      : h(
          'p',
          {
            class: 'pf-gate',
            'data-item': 'gate',
            title: waits.length > 0 ? `Waits for: ${waits.join(', ')}` : 'Every part is signed.',
          },
          gate.ready ? null : glyph('lock'),
          h('span', { class: 'pf-name' }, gate.ready ? `Ready: create ${tickets}` : `Create ${tickets}`),
          counted,
        );
  return h('div', { class: 'pf-foot' }, next, bar, line);
}

export function rail(session, actions = {}, current = null) {
  return h(
    'nav',
    { class: 'pf-rail', 'aria-label': 'Parts of the plan' },
    top(session, actions),
    h(
      'ol',
      { class: 'pf-parts' },
      ...partsOf(session).map((part) => partRow(session, actions, part, current)),
      ticketsRow(session, actions, current),
    ),
    foot(session, actions, current),
  );
}
