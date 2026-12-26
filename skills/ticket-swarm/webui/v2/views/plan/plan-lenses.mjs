import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { VIEW_NAMES } from '../../shell/seat.mjs';
import { check, tile } from '../ui/ui-parts.mjs';
import { COMPONENTS, NEED } from '../ui/ui-tokens.mjs';
import { deltaOf, selectorClasses } from '../../../plan/webui-ui-delta.mjs';
import { approvedNow, shippingOf, vLabel } from './plan-takes.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

export const LENSES = [
  ['story', VIEW_NAMES.story],
  ['code', VIEW_NAMES.code],
  ['ui', VIEW_NAMES.ui],
];

const list = (value) => (Array.isArray(value) ? value : []);
const CHIP = {
  modify: 'mod',
  edit: 'mod',
  change: 'mod',
  extend: 'ext',
  add: 'new',
  new: 'new',
  replace: 'mod',
  remove: 'del',
  reused: 'same',
};

const TONES = { new: 'green', ext: 'blue', mod: 'amber', del: 'red', same: 'grey' };

export const chip = (change) => h('span', { class: 'chip', 'data-tone': TONES[CHIP[change] ?? 'same'] }, change);

function button(text, item, click, { kind = null, off = false, pressed = null } = {}) {
  const el = h(
    'button',
    { type: 'button', class: kind, 'data-item': item, disabled: off, 'aria-pressed': pressed },
    text,
  );
  el.addEventListener('click', click);
  return el;
}

export function checkComponents(components) {
  const known = new Map(COMPONENTS.map((name) => [name.toLowerCase(), name]));
  return list(components).map((one) => {
    const found = known.get(String(one.name).toLowerCase());
    const row = { change: one.change, name: one.name, note: one.note, ok: true };
    if (one.change === 'new' && found) {
      row.ok = false;
      row.why = `${found} is a component of the UI view already: extend it.`;
    } else if (one.change !== 'new' && found) {
      row.name = found;
    } else if (one.change !== 'new') {
      row.ok = false;
      row.why = `No component "${one.name}" in the UI view: it is new.`;
    }
    return row;
  });
}

export const openDecisions = (session) => list(session.impact?.decisions).filter((d) => !session.choices?.[d.id]);

const failing = (rows) => list(rows).filter((one) => one.ok === false);

export const lensesIn = (session) =>
  LENSES.filter(([lens]) => lens !== 'ui' || list(session.screens).length > 0).map(([lens]) => lens);

export function decidingLens(session) {
  if (lensesIn(session).includes('ui')) {
    return 'ui';
  }
  return list(session.impact?.waits).includes('code') ? 'story' : 'code';
}

export function blockers(session, lens) {
  const impact = session.impact;
  if (!impact) {
    return ['No impact yet.'];
  }
  const open = lens === decidingLens(session) ? openDecisions(session).map((d) => d.question) : [];
  if (lens === 'story') {
    return [...failing(impact.story?.stories), ...failing(impact.places)].map((one) => one.why).concat(open);
  }
  if (lens === 'code') {
    return [...failing(impact.files), ...failing(impact.interfaces), ...failing(impact.deps), ...failing(impact.assets)]
      .map((one) => one.why)
      .concat(open);
  }
  const mockups = mockupsLeft(session).map((title) => `Approve the mockup of ${title}.`);
  return [
    ...mockups,
    ...failing(impact.screens).map((one) => `${one.id}: ${one.why}`),
    ...failing(checkComponents(impact.components)).map((one) => one.why),
    ...open,
  ];
}

export function mockupsLeft(session) {
  return list(session.screens)
    .filter((s) => !approvedNow(list(session.mockups).find((m) => m.screen === s.id)))
    .map((s) => s.title);
}

export function unsignedLenses(session) {
  return lensesIn(session).filter((lens) => session.signoff?.[lens] !== true);
}

export const unread = (f) => f.change !== 'new' && !f.read;

const deltas = new Map();
let app = null;

async function appOf() {
  if (!app) {
    const { declaredTokens, readTokens, selectorTexts } = await import('../ui/ui-read.mjs');
    app = { tokens: readTokens(document.body, declaredTokens()), appClasses: selectorClasses(selectorTexts()) };
  }
  return app;
}

function deltaFor(actions, screen, v) {
  const key = `${actions.id}|${screen}|${v}`;
  if (!deltas.has(key) && typeof fetch === 'function') {
    deltas.set(key, { loading: true });
    const q = `id=${encodeURIComponent(actions.id)}&screen=${encodeURIComponent(screen)}&v=${v}`;
    void (async () => {
      try {
        const response = await fetch(`/plan/mockup?${q}`);
        if (!response.ok) {
          throw new Error(refusalWords());
        }
        deltas.set(key, { delta: deltaOf(await response.text(), await appOf()) });
      } catch (error) {
        deltas.set(key, { error: failureOf(error) });
      }
      actions.refresh?.();
    })();
  }
  return deltas.get(key) ?? { loading: true };
}

export function takeFacts(actions, screen, v) {
  const read = deltaFor(actions, screen, v);
  if (!read.delta) {
    return read;
  }
  const { fresh, kept, added } = read.delta;
  return { fresh, kept: kept.length, added: added.length };
}

const mockupFor = (session, screen) => list(session.mockups).find((m) => m.screen === screen.id);

const shipping = (session, screen) => shippingOf(mockupFor(session, screen)).filter((v) => Number(v) > 0);

const shownVersion = (session, screen) => {
  const mockup = mockupFor(session, screen);
  return mockup?.approved || Math.max(0, ...list(mockup?.versions).map((x) => x.version));
};

const cell = (scheme, hex, ratio) =>
  ratio === null || ratio === undefined
    ? h('span', { class: 'lens-why' }, scheme === 'light' ? 'no light value yet' : 'not read')
    : check(scheme, { hex, ratio, ok: ratio >= NEED.text, on: 'canvas' }, 'text');

const swatches = (light, dark) =>
  h(
    'td',
    { class: 'ui-chips' },
    ...[light, dark].map((c) =>
      h('i', { class: c ? 'ui-chip' : 'ui-chip lens-chip-none', style: c ? `--c: ${c}` : null }),
    ),
  );

const colourRow = (kind, light, dark, name, meaning, cells) =>
  h(
    'tr',
    { 'data-kind': kind },
    swatches(light, dark),
    h('th', { scope: 'row' }, h('code', {}, name)),
    h('td', {}, ...meaning),
    ...cells.map((c, n) => h('td', { 'data-label': n === 0 ? 'Light' : 'Dark' }, c)),
  );

function colourRows(delta, fixes = null) {
  const { fresh, drift, raw } = delta;
  const fixRow = (kind, name) => {
    const buttons = fixes ? fixes(kind, name) : [];
    return buttons.length > 0
      ? [
          h(
            'tr',
            { class: 'lens-fix', 'data-kind': 'fix' },
            h('td', { colspan: 5 }, h('span', {}, kind === 'fresh' ? 'Fix it: ' : `Fix ${name}: `), ...buttons),
          ),
        ]
      : [];
  };
  const rows = [];
  for (const t of fresh) {
    rows.push(
      colourRow(
        'new',
        null,
        t.value,
        `--${t.name}`,
        [chip('new'), ' a token the app does not have'],
        [cell('light', t.value, null), cell('dark', t.value, t.dark)],
      ),
      ...fixRow('fresh', `--${t.name}`),
    );
  }
  for (const t of drift) {
    rows.push(
      colourRow(
        'redrawn',
        t.app,
        t.value,
        `--${t.name}`,
        [chip('modify'), ` redrawn: ${t.app} in the app`],
        [h('span', { class: 'lens-why' }, 'not redrawn'), cell('dark', t.value, t.dark)],
      ),
    );
  }
  for (const c of raw.slice(0, 12)) {
    rows.push(
      colourRow(
        c.ok ? 'raw' : 'fail',
        c.colour,
        c.colour,
        c.colour,
        [h('span', { class: 'chip', 'data-tone': c.ok ? 'grey' : 'red' }, 'not a token'), ` used ${c.count}×`],
        [cell('light', c.colour, c.light), cell('dark', c.colour, c.dark)],
      ),
      ...(c.ok ? [] : fixRow('raw', c.colour)),
    );
  }
  return rows;
}

export function colourFails(session, actions, screen) {
  const vs = shipping(session, screen);
  const pool = vs.length > 0 ? vs : [shownVersion(session, screen)].filter(Boolean);
  if (pool.length === 0) {
    return null;
  }
  const reads = pool.map((v) => deltaFor(actions, screen.id, v));
  return reads.every((read) => read.delta)
    ? reads.reduce((n, { delta }) => n + delta.fresh.length + delta.raw.slice(0, 12).filter((c) => !c.ok).length, 0)
    : null;
}

export function colourTables(session, actions, screen, fixes = null) {
  const vs = shipping(session, screen);
  return vs.length > 1
    ? vs.map((v) => colourTable(session, actions, screen, fixes, v))
    : [colourTable(session, actions, screen, fixes)];
}

function colourTable(session, actions, screen, fixes = null, at = null) {
  const v = at ?? shownVersion(session, screen);
  const named = vLabel(mockupFor(session, screen), v);
  const said = (text) => h('p', { class: 'plan-note', 'data-screen': screen.id }, `${screen.title}: ${text}`);
  if (!v) {
    return said('no version drawn yet.');
  }
  const read = deltaFor(actions, screen.id, v);
  if (read.loading) {
    return said('reading the mockup.');
  }
  if (read.error) {
    return said(`the mockup could not be read: ${read.error}`);
  }
  const { kept, added, raw } = read.delta;
  const rows = colourRows(read.delta, fixes);
  const all = Math.max(1, kept.length + added.length);
  const low = raw.filter((c) => !c.ok).length;
  return h(
    'div',
    { class: 'lens-delta', 'data-screen': screen.id },
    rows.length > 0
      ? h(
          'table',
          { class: 'ui-colours lens-colours', 'aria-label': `Colours of ${screen.title}` },
          h('caption', {}, `${screen.title} · ${named}`),
          h(
            'thead',
            {},
            h(
              'tr',
              {},
              h('th', { scope: 'col' }, h('span', { class: 'sr-only' }, 'Colour in light and in dark')),
              h('th', { scope: 'col' }, 'Token'),
              h('th', { scope: 'col' }, 'What the mockup does'),
              h('th', { scope: 'col' }, 'Light, on canvas'),
              h('th', { scope: 'col' }, 'Dark, on canvas'),
            ),
          ),
          h('tbody', {}, ...rows),
        )
      : said('every colour is a token of the app, unchanged.'),
    low > 0
      ? h(
          'p',
          { class: 'lens-why fail' },
          `▲ ${low} colour${low === 1 ? '' : 's'} fail ${NEED.text}:1 on a canvas: as text they would fail the audit of the rules.`,
        )
      : null,
    h(
      'div',
      { class: 'lens-classes' },
      h('span', {}, 'Classes'),
      h(
        'div',
        { class: 'lens-bar', role: 'img', 'aria-label': `${kept.length} of the app, ${added.length} new` },
        h('i', { class: 'c-same', style: `width:${(kept.length / all) * 100}%` }),
        h('i', { class: 'c-new', style: `width:${(added.length / all) * 100}%` }),
      ),
      h('span', { class: 'lens-num' }, `${kept.length} of the app · ${added.length} new`),
    ),
  );
}

const KINDS = [
  ['new', 'New', 'Each one is drawn in the mockups first, then added to the components of the UI view.'],
  ['extend', 'Extended', 'A component of the UI view that takes a new variant or state.'],
  ['reused', 'Reused', 'As the UI view draws it.'],
];

export function componentMockup(session, name) {
  const screen = list(session.screens).find((s) => s.component === name);
  if (!screen) {
    return null;
  }
  const mockup = list(session.mockups).find((m) => m.screen === screen.id);
  const latest = Math.max(0, ...list(mockup?.versions).map((v) => Number(v.version) || 0));
  if (latest === 0) {
    return mockup?.running
      ? { id: screen.id, state: 'drawing', text: 'mockup drawing' }
      : { id: screen.id, state: 'to draw', text: 'mockup to draw' };
  }
  return mockup.approved === latest
    ? { id: screen.id, state: 'approved', text: `mockup approved, v${latest}` }
    : { id: screen.id, state: 'to approve', text: `mockup to approve, v${latest}` };
}

export function componentTiles(components, session = {}) {
  if (components.length === 0) {
    return [h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'It names no component.')];
  }
  return KINDS.flatMap(([kind, name, line]) => {
    const some = components.filter((c) => (CHIP[c.change] ?? 'same') === (CHIP[kind] ?? 'same'));
    return some.length === 0
      ? []
      : [
          h('h3', {}, `${name} · ${some.length}`),
          h('p', { class: 'ui-note' }, line),
          h(
            'div',
            { class: 'ui-tiles' },
            ...some.map((c) => {
              const drawn = componentMockup(session, c.name);
              return tile({
                show: h(
                  'span',
                  { class: 'lens-comp', 'data-ok': String(c.ok !== false) },
                  chip(c.change),
                  c.name,
                  drawn
                    ? h(
                        'span',
                        { class: 'lens-comp-mockup', 'data-screen': drawn.id, 'data-state': drawn.state },
                        drawn.text,
                      )
                    : null,
                ),
                name: c.name,
                text: [c.note, c.ok === false ? `▲ ${c.why}` : null].filter(Boolean).join(' '),
              });
            }),
          ),
        ];
  });
}

export const decisionCard = (session, actions, d) =>
  h(
    'div',
    { class: 'lens-card lens-decision', 'data-decision': d.id },
    h('h3', {}, d.question),
    ...list(d.options).map((option) =>
      button(option, `choose:${d.id}:${option}`, () => actions.choose?.(d.id, option), {
        kind: 'lens-choice',
        off: Boolean(actions.saving),
        pressed: String(session.choices?.[d.id] === option),
      }),
    ),
  );

export function impactPrice({ impactCost }) {
  const usd = Number(impactCost?.usd) || 0;
  const minutes = Math.round((Number(impactCost?.ms) || 0) / 60e3);
  const parts = [
    usd > 0 ? `$${usd < 1 ? usd.toFixed(2) : Math.round(usd)}` : null,
    minutes > 0 ? `${minutes} min` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `about ${parts.join(' and ')} last time` : 'a long one: it reads each file it names';
}

export function lensView(session, actions, lens) {
  if (session.impactRunning || actions.impacting) {
    return h(
      'section',
      { class: 'lens lens-empty empty', 'data-lens': lens, role: 'status' },
      orb({ role: 'planner', model: 'tier3', size: 40, act: 'searching' }),
      h(
        'p',
        {},
        'The planner is estimating the impact: the story, the places, the files and the components. Code checks each item against the repo.',
      ),
    );
  }
  return h(
    'section',
    { class: 'lens lens-empty empty', 'data-lens': lens },
    h(
      'p',
      {},
      'No impact yet. One planner turn writes the story the feature serves, the places of the app it changes, the files it edits and the components it adds; code checks each one against the repo.',
    ),
    button('Estimate the impact', 'estimate-impact', () => actions.impact?.(''), {
      kind: 'primary',
      off: Boolean(actions.sending),
    }),
    h('small', { 'data-item': 'impact-price' }, `One planner turn, ${impactPrice(session)}.`),
  );
}
