// The lenses of the Review step (SPEC 5.12): the story the feature serves and the places of the app it changes
// (Story), the files it edits on the map of the code (Code), and what its mockups do to the rules of the UI view (UI).
// The planner writes them in one impact turn and code checks them; the owner signs each one off before Create.
// Every plan has a contract: Story and Code always, UI only when the plan has screens.
// `actions` is the state of the view and what it can do; every part of it is optional.
import { h } from '../../shell/dom.mjs';
import { orb } from '../../shell/marks.mjs';
import { assetRow, check, section, tile } from '../ui/ui-parts.mjs';
import { COMPONENTS, NEED } from '../ui/ui-tokens.mjs';
import { deltaOf, selectorClasses } from '../../../plan/webui-ui-delta.mjs';
import { journeysStatus, oldShots, storyWarning } from './plan-fresh.mjs';
import { approvedNow, shippingOf, vLabel } from './plan-takes.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

/** The lenses, in the order the owner signs them off, with the name of each. */
export const LENSES = [
  ['story', 'Story'],
  ['code', 'Code'],
  ['ui', 'UI'],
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

/** The tone of the chip of each kind of change. */
const TONES = { new: 'green', ext: 'blue', mod: 'amber', del: 'red', same: 'grey' };

/** A chip of one change: new, extend, modify, remove or reused. */
export const chip = (change) => h('span', { class: 'chip', 'data-tone': TONES[CHIP[change] ?? 'same'] }, change);

/** The line under an item that does not check, or nothing. */
const why = (one) =>
  one.ok === false
    ? h('span', { class: 'lens-why fail' }, `▲ ${one.why}`)
    : one.why
      ? h('span', { class: 'lens-why' }, one.why)
      : null;

function button(text, item, click, { kind = null, off = false, pressed = null } = {}) {
  const el = h(
    'button',
    { type: 'button', class: kind, 'data-item': item, disabled: off, 'aria-pressed': pressed },
    text,
  );
  el.addEventListener('click', click);
  return el;
}

const link = (text, href) => h('a', { class: 'lens-link', href }, text);

/** The components of the impact, each checked against the UI view: a reused or extended one must be there, a new one must not. */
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

/** The decisions of the impact that have no choice yet. */
export const openDecisions = (session) => list(session.impact?.decisions).filter((d) => !session.choices?.[d.id]);

/** The rows of `rows` whose check fails. */
const failing = (rows) => list(rows).filter((one) => one.ok === false);

/**
 * The lenses of `session`: Story and Code always, UI only when it has screens or component mockups (as `lensesOf` of the
 * server, whose `screens` hold both).
 */
export const lensesIn = (session) =>
  LENSES.filter(([lens]) => lens !== 'ui' || list(session.screens).length > 0).map(([lens]) => lens);

/** The lens that holds the open decisions: the last one the owner signs off. */
const decidingLens = (session) => lensesIn(session).at(-1);

/** What keeps lens `lens` from its sign-off: the items that do not check and, on the last lens, the open decisions. */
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

/**
 * The titles of the screens whose mockup is not approved as it stands: the UI lens waits for them. A mockup with
 * takes is approved when its approved version is the newest of its own take (`approvedNow`).
 */
export function mockupsLeft(session) {
  return list(session.screens)
    .filter((s) => !approvedNow(list(session.mockups).find((m) => m.screen === s.id)))
    .map((s) => s.title);
}

/** The lenses of `session` that are not signed off. Every plan has its contract: Story and Code at least. */
export function unsignedLenses(session) {
  return lensesIn(session).filter((lens) => session.signoff?.[lens] !== true);
}

/** The mark between two steps of the sign-off strip. */
const arrow = () => h('span', { class: 'so-arrow', 'aria-hidden': 'true' }, '›');

/** The strip over the middle column: Story, Code and UI, each with where its sign-off stands; UI only with screens. */
export function signoffStrip(session, actions = {}) {
  const screens = list(session.screens);
  const waiting = mockupsLeft(session).length;
  const step = (lens, name) => {
    const signed = session.signoff?.[lens] === true;
    const open = lens === decidingLens(session) ? openDecisions(session).length : 0;
    const mockups = lens === 'ui' ? waiting : 0;
    const bad = session.impact ? blockers(session, lens).length - open - mockups : 0;
    let said = 'to approve';
    let mark = '○';
    let kind = 'wait';
    if (signed) {
      [said, mark, kind] = ['approved', '✓', 'ok'];
    } else if (!session.impact) {
      said = 'no impact yet';
    } else if (bad > 0) {
      [said, mark, kind] = [`${bad} to fix`, '▲', 'ask'];
    } else if (mockups > 0) {
      said = `${screens.length - mockups} of ${screens.length} mockups approved`;
    } else if (open > 0) {
      [said, mark, kind] = [`${open} decision${open === 1 ? '' : 's'}`, '?', 'ask'];
    }
    const el = h(
      'button',
      {
        type: 'button',
        class: `so so-${kind}`,
        'data-item': `lens:${lens}`,
        'aria-current': actions.tab === lens ? 'true' : null,
      },
      h('span', { 'aria-hidden': 'true' }, mark),
      h('b', {}, name),
      ` ${said}`,
    );
    el.addEventListener('click', () => actions.tabTo?.(lens));
    return el;
  };
  const steps = lensesIn(session).map((lens) => step(lens, LENSES.find(([name]) => name === lens)[1]));
  return h(
    'nav',
    { class: 'signoff', 'aria-label': 'Sign off before the tickets' },
    h('span', { class: 'so-label' }, 'Sign off'),
    ...steps.flatMap((one, i) => (i === 0 ? [one] : [arrow(), one])),
  );
}

/**
 * The head of a lens: its title, a line, a link to the view it is drawn on, and the sign-off button. Nothing with
 * `actions.headless`: the frame of the plan (`plan-frame.mjs`) draws its own head.
 */
function head(session, actions, lens, title, line, [linkText, href]) {
  if (actions.headless) {
    return null;
  }
  const signed = session.signoff?.[lens] === true;
  const left = blockers(session, lens);
  const name = { story: 'the story', code: 'the code plan', ui: 'the UI' }[lens];
  const label = signed
    ? 'Approved · take back'
    : left.length > 0
      ? `Approve ${name} · ${left.length} left`
      : `Approve ${name}`;
  return h(
    'div',
    { class: 'lens-head' },
    h('h2', {}, title),
    h('span', { class: 'lens-line' }, line),
    h(
      'div',
      { class: 'lens-approve' },
      link(linkText, href),
      button(label, `signoff:${lens}`, () => actions.signoff?.(lens, !signed), {
        kind: signed ? null : 'primary',
        off: Boolean(actions.saving) || (!signed && left.length > 0),
        pressed: String(signed),
      }),
    ),
  );
}

// ---- The map of the journeys, read once per page and laid out as the Design view lays it out

/** The read of `/journeys/map.json`: `{ loading: true }`, `{ error }`, or the maps, their date and the modules. */
let journeysRead = null;
/** The embedded map of the journeys of each session, kept across redraws so its camera stays. */
const storyEmbeds = new Map();

/** The scheme the page shows: the theme picked, or the system's. */
const schemeNow = () =>
  globalThis.document?.documentElement.dataset.theme ??
  (globalThis.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');

/** The maps of the journeys; the Design modules load with them, so a plan that never opens Story loads none. */
function journeysWorld(actions) {
  // A new capture is a new map: it is read again, and each embed drawn again.
  const now = journeysStatus(actions.refresh);
  if (journeysRead?.at && now?.at && now.at !== journeysRead.at) {
    journeysRead = null;
    storyEmbeds.clear();
  }
  if (!journeysRead && typeof fetch === 'function') {
    journeysRead = { loading: true };
    void (async () => {
      try {
        const status = await (await fetch('/journeys/status')).json();
        if (!status.at) {
          throw new Error('the journeys have not been captured yet');
        }
        const at = encodeURIComponent(status.at);
        const [response, focus, marks, canvas] = await Promise.all([
          fetch(`/journeys/map.json?at=${at}`),
          import('../design/design-focus.mjs'),
          import('../design/design-impact.mjs'),
          import('../design/design-canvas.mjs'),
        ]);
        if (!response.ok) {
          throw new Error(refusalWords());
        }
        journeysRead = {
          at: status.at,
          data: await response.json(),
          shotOf: (file) => `/journeys/${file}?at=${at}`,
          variantOf: focus.variantOf,
          overlaidMap: marks.overlaidMap,
          journeyCanvas: canvas.journeyCanvas,
        };
      } catch (error) {
        journeysRead = { error: failureOf(error) };
      }
      actions.refresh?.();
    })();
  }
  return journeysRead ?? { loading: true };
}

/** The map of the journeys with the marks of the impact, or null while it loads or when it cannot be read. */
function storyMap(session, actions) {
  const read = journeysWorld(actions);
  const variant = read.data ? read.variantOf({ scheme: schemeNow() }, read.data) : null;
  if (!variant) {
    return null;
  }
  const { places, ways } = session.impact;
  const stale = oldShots(journeysStatus(actions.refresh));
  const key = JSON.stringify([
    [...stale],
    variant.key,
    places.map((p) => [p.id, p.change, p.note]),
    ways.map((w) => [w.from, w.to, w.change]),
    list(session.impact.screens).map((p) => [p.id, p.place, p.ok]),
  ]);
  let embed = storyEmbeds.get(session.id);
  if (embed?.key !== key) {
    const overlaid = read.overlaidMap(read.data.maps[variant.key], session.impact);
    const map = read.journeyCanvas({
      ...overlaid,
      shotOf: read.shotOf,
      label: 'The changes of the plan on the map of the journeys',
      stale,
    });
    embed = { key, ...map, outside: overlaid.outside };
    storyEmbeds.set(session.id, embed);
  }
  globalThis.requestAnimationFrame?.(() => embed.paint());
  return embed;
}

/** The Story lens: the story, the stories it changes, and the places and ways of the app map it touches. */
function storyLens(session, actions) {
  const { story, places, ways } = session.impact;
  const rows = (items, name) =>
    items.map((one) =>
      h(
        'tr',
        { 'data-ok': String(one.ok !== false) },
        h('td', {}, chip(one.change)),
        h('td', {}, h('b', {}, name(one))),
        h('td', {}, one.note, why(one)),
      ),
    );
  const changed = places.length;
  // The map of the journeys with the marks; the tables under it stand in while it loads or when it cannot be read.
  const drawn = places.length + ways.length > 0 ? storyMap(session, actions) : null;
  const mapNote =
    places.length + ways.length === 0
      ? null
      : journeysRead?.error
        ? h(
            'p',
            { class: 'banner', 'data-size': 'line' },
            `▲ The map of the journeys could not be read (${journeysRead.error}).`,
          )
        : journeysRead?.data
          ? h('p', { class: 'banner', 'data-size': 'line' }, '▲ The journeys have no map to draw.')
          : h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'Drawing the map of the journeys…');
  const outside = drawn?.outside ?? [];
  return h(
    'section',
    { class: 'lens', 'data-lens': 'story', 'aria-label': 'Story' },
    head(session, actions, 'story', 'User story', story.category ? `category: ${story.category}` : 'no category', [
      'Open in Design',
      '#design',
    ]),
    h('p', { class: 'lens-story' }, story.text || 'The planner wrote no story.'),
    storyWarning(session, actions.refresh),
    h(
      'div',
      { class: 'lens-legend' },
      h('h3', {}, 'On the map of the app'),
      h('span', {}, chip('new'), ' place or way'),
      h('span', {}, chip('extend'), ' adds to it'),
      h('span', {}, chip('modify'), ' changes what is there'),
      h('span', {}, chip('remove')),
      h(
        'span',
        { class: 'lens-count' },
        `${changed} place${changed === 1 ? '' : 's'} · ${ways.length} way${ways.length === 1 ? '' : 's'}`,
      ),
    ),
    drawn?.el ?? mapNote,
    outside.length > 0
      ? h(
          'div',
          { class: 'lens-card lens-outside' },
          h('h3', {}, `Not on the map · ${outside.length}`),
          h(
            'ul',
            {},
            ...outside.map((one) =>
              h(
                'li',
                {},
                chip(one.change),
                ' ',
                h('b', {}, one.from ? `${one.from} → ${one.to}` : (one.name ?? one.id)),
                h('span', { class: 'lens-why' }, one.why),
              ),
            ),
          ),
        )
      : null,
    story.stories.length > 0
      ? h(
          'table',
          { class: 'lens-table', 'aria-label': 'Stories it changes' },
          ...rows(story.stories, (one) => one.name),
        )
      : h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'It names no story of docs/STORIES.md.'),
    h(
      'table',
      { class: 'lens-table', 'aria-label': 'Places it changes' },
      ...rows(places, (one) => one.name ?? one.id),
    ),
    ways.length > 0
      ? h(
          'ul',
          { class: 'lens-ways', 'aria-label': 'Ways' },
          ...ways.map((w) =>
            h(
              'li',
              {},
              chip(w.change),
              ` ${w.from} → ${w.to}`,
              w.label ? h('span', { class: 'lens-why' }, w.label) : null,
            ),
          ),
        )
      : null,
  );
}

export const sign = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');

/** The last segment of a file's path. */
const fileName = (f) => f.path.split('/').pop();

/** True for a file the planner names to edit or remove without having read it; a new file has nothing to read. */
export const unread = (f) => f.change !== 'new' && !f.read;

/** The rows of the file table: a group row per part, then a row per file. */
function fileRows(parts) {
  const rows = [];
  for (const [part, areas] of parts) {
    rows.push(h('tr', { class: 'lens-group' }, h('td', { colspan: 4 }, part)));
    for (const f of [...areas.values()].flat()) {
      rows.push(
        h(
          'tr',
          { 'data-ok': String(f.ok !== false) },
          h('td', {}, chip(f.change)),
          h(
            'td',
            { class: 'lens-path' },
            f.path,
            unread(f) ? h('span', { class: 'chip lens-guess', 'data-tone': 'amber' }, 'not read') : null,
            why(f),
          ),
          h('td', { class: 'lens-num' }, f.delta === null ? '' : sign(f.delta)),
          h('td', { class: 'lens-num' }, f.tickets.map((t) => `#${t}`).join(' ')),
        ),
      );
    }
  }
  return rows;
}

// ---- The map of the code, read once per page and laid out as the Codebase view lays it out

/** The read of `GET /codebase`: `{ loading: true }`, `{ error }`, or the snapshot, its world and the modules. */
let codeRead = null;
/** The embedded map of each session, kept across redraws so its camera stays: `{ key, el, paint, outside }`. */
const embeds = new Map();

/** The snapshot of the code and its world; the map modules load with it, so a plan with no Code lens loads none. */
function codeWorld(actions) {
  if (!codeRead && typeof fetch === 'function') {
    codeRead = { loading: true };
    void (async () => {
      try {
        const [response, layout, draw, marks, canvas] = await Promise.all([
          fetch('/codebase'),
          import('../codebase/codebase-layout.mjs'),
          import('../codebase/codebase-draw.mjs'),
          import('../codebase/codebase-impact.mjs'),
          import('../codebase/codebase-canvas.mjs'),
        ]);
        const body = await response.json();
        if (!response.ok) {
          throw new Error(refusalWords(body.error));
        }
        codeRead = {
          snapshot: body,
          world: layout.layoutWorld({ ...body, findings: [] }),
          drawWorld: draw.drawWorld,
          ...marks,
          mapCanvas: canvas.mapCanvas,
        };
      } catch (error) {
        codeRead = { error: failureOf(error) };
      }
      actions.refresh?.();
    })();
  }
  return codeRead ?? { loading: true };
}

/** The key of what the map shows: a new impact draws a new map, a redraw of the same one keeps the camera. */
const impactKey = ({ files, interfaces }) =>
  JSON.stringify([files.map((f) => [f.path, f.change, f.part, f.area]), interfaces.map((i) => [i.name, i.change])]);

/**
 * The map of the code with the marks of the impact, or null while it loads or when it cannot be read: `{ key, el,
 * paint, show, outside, areas }`, where `areas` are the areas the impact changes (`impactAreas`) and `show` zooms to
 * one of their boxes.
 */
export function codeMap(session, actions) {
  const read = codeWorld(actions);
  if (!read.world) {
    return null;
  }
  const key = impactKey(session.impact);
  let embed = embeds.get(session.id);
  if (embed?.key !== key) {
    const map = read.mapCanvas({
      items: read.drawWorld(read.world, read.snapshot, { impact: session.impact }),
      fit: read.impactBounds(read.world, session.impact),
      label: 'The changes of the plan on the map of the code',
    });
    const { outside } = read.placeImpact(read.world, session.impact);
    embed = { key, ...map, outside, areas: read.impactAreas(read.world, session.impact) };
    embeds.set(session.id, embed);
  }
  globalThis.requestAnimationFrame?.(() => embed.paint());
  return embed;
}

/** What a file outside the map says it is, from the map's own read; empty before the read. */
export const fileSays = (f) => codeRead?.fileSays?.(f) ?? '';

/** Why the map of the code is not drawn: its read failed, or it is still loading. */
export const codeMapNote = () =>
  codeRead?.error ? `▲ The map of the code could not be read (${codeRead.error}).` : 'Drawing the map of the code…';

/** What the marks on the map mean. */
export const legend = () =>
  h(
    'ul',
    { class: 'lens-legend', 'aria-label': 'The marks on the map' },
    h('li', {}, h('i', { class: 'k-new' }), 'new file, at the foot of its area'),
    h('li', {}, h('i', { class: 'k-edit' }), 'edited file'),
    h('li', {}, h('i', { class: 'k-remove' }), 'removed file'),
    h('li', {}, h('i', { class: 'k-face' }), 'changed interface'),
    h('li', {}, h('i', { class: 'k-dim' }), 'a part with no change'),
  );

/** One dep or asset of the Code lens: its change, its name and what it says, with why it fails. */
const extraRow = (one, name, says) =>
  h(
    'li',
    { 'data-ok': String(one.ok !== false) },
    chip(one.change),
    ' ',
    h('code', {}, name),
    says ? h('span', { class: 'lens-why' }, ` ${says}`) : null,
    one.ok === false ? why(one) : null,
  );

/**
 * The dependencies and the assets the plan adds or takes away, the parts of the change that are no file of the code
 * map: a dep is checked against package.json, an asset against the files of the repo. Nothing when it names none.
 */
export function extrasCard(impact) {
  const deps = list(impact?.deps);
  const assets = list(impact?.assets);
  if (deps.length === 0 && assets.length === 0) {
    return null;
  }
  return h(
    'div',
    { class: 'lens-card lens-extras', 'aria-label': 'Dependencies and assets' },
    deps.length > 0 ? h('h3', {}, `Dependencies · ${deps.length}`) : null,
    deps.length > 0
      ? h(
          'ul',
          { class: 'lens-deps' },
          ...deps.map((d) => extraRow(d, d.name, [d.dev ? 'dev' : null, d.source, d.note].filter(Boolean).join(' · '))),
        )
      : null,
    assets.length > 0 ? h('h3', {}, `Assets · ${assets.length}`) : null,
    assets.length > 0
      ? h(
          'ul',
          { class: 'lens-assets-list' },
          ...assets.map((a) =>
            extraRow(
              a,
              a.path,
              [a.kind, list(a.usedBy).length ? `used by ${list(a.usedBy).join(', ')}` : null]
                .filter(Boolean)
                .join(' · '),
            ),
          ),
        )
      : null,
  );
}

/** The Code lens: the files it touches by part and area of the code map, the interfaces, and a summary. */
function codeLens(session, actions) {
  const { files, interfaces } = session.impact;
  const count = (change) => files.filter((f) => f.change === change).length;
  const added = files.reduce((n, f) => n + (f.change !== 'remove' && f.delta > 0 ? f.delta : 0), 0);
  const removed = files.reduce((n, f) => n + (f.delta < 0 ? -f.delta : 0), 0);
  const guesses = files.filter(unread).length;
  const parts = new Map();
  for (const f of files) {
    const part = f.part ?? 'Outside the map';
    const area = f.area ?? '';
    if (!parts.has(part)) {
      parts.set(part, new Map());
    }
    const areas = parts.get(part);
    areas.set(area, [...(areas.get(area) ?? []), f]);
  }
  const total = Math.max(1, files.length);
  const bar = h(
    'div',
    {
      class: 'lens-bar',
      role: 'img',
      'aria-label': `${count('new')} new, ${count('edit')} edited, ${count('remove')} removed`,
    },
    h('i', { class: 'c-new', style: `width:${(count('new') / total) * 100}%` }),
    h('i', { class: 'c-mod', style: `width:${(count('edit') / total) * 100}%` }),
    h('i', { class: 'c-del', style: `width:${(count('remove') / total) * 100}%` }),
  );
  const summary = h(
    'div',
    { class: 'lens-card lens-summary' },
    h(
      'p',
      {},
      h('b', { class: 'lens-big' }, String(files.length)),
      ' files ',
      h('span', { class: 'lens-plus' }, `+${added}`),
      ' ',
      h('span', { class: 'lens-minus' }, `−${removed}`),
      ` · ${parts.size} part${parts.size === 1 ? '' : 's'} · ${interfaces.length} interface${interfaces.length === 1 ? '' : 's'}`,
    ),
    bar,
    h(
      'p',
      { class: 'plan-note' },
      `${count('new')} new · ${count('edit')} edited · ${count('remove')} removed.`,
      guesses > 0
        ? h(
            'span',
            { class: 'lens-guess-note' },
            ` ▲ ${guesses} not read: the planner did not open ${guesses === 1 ? 'it' : 'them'}.`,
          )
        : null,
    ),
  );
  const map = h(
    'div',
    { class: 'lens-map', 'aria-label': 'On the map of the code' },
    ...[...parts].map(([part, areas]) =>
      h(
        'div',
        { class: 'lens-part' },
        h(
          'h3',
          {},
          part,
          ' ',
          h('span', { class: 'chip', 'data-tone': 'amber' }, `${[...areas.values()].flat().length} files`),
        ),
        ...[...areas].map(([area, rows]) =>
          h(
            'div',
            { class: 'lens-area' },
            area ? h('span', { class: 'lens-area-name' }, area) : null,
            h(
              'div',
              { class: 'lens-files' },
              ...rows.map((f) =>
                h(
                  'span',
                  {
                    class: `lens-file c-${CHIP[f.change]}`,
                    'data-ok': String(f.ok !== false),
                    title: `${f.path} (${f.change})`,
                  },
                  fileName(f),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
    ...interfaces.map((i) =>
      h(
        'span',
        { class: `lens-iface c-${CHIP[i.change]}`, 'data-ok': String(i.ok !== false) },
        `${i.change === 'add' ? '+' : '~'} ${i.name}`,
      ),
    ),
  );
  // The map of the code with the marks; the list by part stands in while it loads or when it cannot be read.
  const drawn = codeMap(session, actions);
  const mapNote = codeRead?.error
    ? h(
        'p',
        { class: 'banner', 'data-size': 'line' },
        `▲ The map of the code could not be read (${codeRead.error}); the files by part:`,
      )
    : h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'Drawing the map of the code…');
  const outside = drawn?.outside ?? [];
  const outsideCard =
    outside.length > 0
      ? h(
          'div',
          { class: 'lens-card lens-outside' },
          h('h3', {}, `Outside the map · ${outside.length}`),
          h(
            'ul',
            {},
            ...outside.map((f) => h('li', {}, chip(f.change), ' ', h('code', { title: codeRead.fileSays(f) }, f.path))),
          ),
        )
      : null;
  const extras = extrasCard(session.impact);
  const table = h(
    'table',
    { class: 'lens-table lens-files-table', 'aria-label': 'Files' },
    ...fileRows(parts),
    ...(interfaces.some((i) => i.ok === false)
      ? interfaces
          .filter((i) => i.ok === false)
          .map((i) =>
            h('tr', { 'data-ok': 'false' }, h('td', {}, chip(i.change)), h('td', { colspan: 3 }, i.name, why(i))),
          )
      : []),
  );
  return h(
    'section',
    { class: 'lens', 'data-lens': 'code', 'aria-label': 'Code' },
    head(session, actions, 'code', 'Where the code changes', 'an estimate on the map of the code (docs/MAP.md)', [
      'Open in Codebase',
      '#codebase',
    ]),
    h(
      'div',
      { class: drawn ? 'lens-code lens-code-drawn' : 'lens-code' },
      drawn ? drawn.el : h('div', { class: 'lens-map-wait' }, mapNote, map),
      h('div', { class: 'lens-side' }, summary, drawn ? legend() : null, extras, outsideCard),
    ),
    table,
  );
}

// ---- The UI delta of each mockup, read once per version

/** The deltas read so far, by `<id>|<screen>|<version>`: `{ delta }`, `{ error }` or `{ loading: true }`. */
const deltas = new Map();
let app = null;

/** The tokens and class names of the app, read once per page. */
async function appOf() {
  if (!app) {
    const { readTokens, selectorTexts } = await import('../ui/ui-read.mjs');
    app = { tokens: readTokens(document.body), appClasses: selectorClasses(selectorTexts()) };
  }
  return app;
}

/** The delta of the mockup of `screen` the lens shows: its approved version, else its newest. */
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

/**
 * The facts of version `v` of mockup `screen` under a take: the new tokens, the classes of the app it reuses and its
 * new classes, read from its HTML as the colour table reads it. `{ loading }` or `{ error }` until it is read.
 */
export function takeFacts(actions, screen, v) {
  const read = deltaFor(actions, screen, v);
  if (!read.delta) {
    return read;
  }
  const { fresh, kept, added } = read.delta;
  return { fresh, kept: kept.length, added: added.length };
}

/** The mockup of `screen` in `session`. */
const mockupFor = (session, screen) => list(session.mockups).find((m) => m.screen === screen.id);

/**
 * The versions of the mockup of `screen` the lens reads: those that ship (`shippingOf`), its approved one, else the
 * newest of each open take; none before the first.
 */
const shipping = (session, screen) => shippingOf(mockupFor(session, screen)).filter((v) => Number(v) > 0);

/** The version of the mockup of `screen` the lens reads first: its approved one, else its newest; 0 before the first. */
const shownVersion = (session, screen) => {
  const mockup = mockupFor(session, screen);
  return mockup?.approved || Math.max(0, ...list(mockup?.versions).map((x) => x.version));
};

/** A cell of contrast on the canvas of `scheme`, as the colour table of the UI view draws it. */
const cell = (scheme, hex, ratio) =>
  ratio === null || ratio === undefined
    ? h('span', { class: 'lens-why' }, scheme === 'light' ? 'no light value yet' : 'not read')
    : check(scheme, { hex, ratio, ok: ratio >= NEED.text }, 'text');

/** The swatches of one row: one per scheme, a dashed one where the value is missing. */
const swatches = (light, dark) =>
  h(
    'td',
    { class: 'ui-chips' },
    ...[light, dark].map((c) =>
      h('i', { class: c ? 'ui-chip' : 'ui-chip lens-chip-none', style: c ? `--c: ${c}` : null }),
    ),
  );

/** One row of the colour table: its swatches, its name, what the mockup does with it, and its two cells. */
const colourRow = (kind, light, dark, name, meaning, cells) =>
  h(
    'tr',
    { 'data-kind': kind },
    swatches(light, dark),
    h('th', { scope: 'row' }, h('code', {}, name)),
    h('td', {}, ...meaning),
    ...cells.map((c) => h('td', {}, c)),
  );

/**
 * The rows of colour one mockup adds: its new tokens, the tokens it redraws and the colours that are no token. With
 * `fixes`, each row that fails (a new token with no light value yet, a colour under 4.5:1) is followed by the row of
 * its fixes: `fixes(kind, name)` gives them.
 */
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

/**
 * How many rows of colour of the mockup of `screen` fail: its new tokens with no light value yet and its colours
 * under 4.5:1 on a canvas. Null while the mockup is read, or with no version.
 */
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

/**
 * The colour tables of the mockup of `screen`: one per version that ships, so each open take is read until one is
 * approved; each is captioned with its label (`Home · B2`).
 */
export function colourTables(session, actions, screen, fixes = null) {
  const vs = shipping(session, screen);
  return vs.length > 1
    ? vs.map((v) => colourTable(session, actions, screen, fixes, v))
    : [colourTable(session, actions, screen, fixes)];
}

/**
 * The colour table of one mockup, in the format of the UI view: what it adds, and how it reads on each canvas. With
 * `fixes`, each row that fails is followed by its fixes (`colourRows`).
 */
export function colourTable(session, actions, screen, fixes = null, at = null) {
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

/** The kinds of component, in the order the lens shows them. */
const KINDS = [
  ['new', 'New', 'Each one is drawn in the mockups first, then added to the components of the UI view.'],
  ['extend', 'Extended', 'A component of the UI view that takes a new variant or state.'],
  ['reused', 'Reused', 'As the UI view draws it.'],
];

/**
 * Where the mockup of a new or extended component stands, as one line: `approved, v2`, `to approve, v3`, `drawing` or `to draw`;
 * null for a component with no mockup (a reused one). Its mockup is the screen of `session` with that `component`.
 */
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

/**
 * The components as tiles of the UI view: new, extended and reused, each with its note and its check. A new or
 * extended one says where its own mockup stands (`componentMockup`).
 */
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

/** The new assets of the plan as the rows of the Assets of the UI view: each path, its kind and what uses it. */
export function assetRows(assets) {
  if (assets.length === 0) {
    return h(
      'p',
      { class: 'empty plan-note', 'data-size': 'line' },
      'It names no new asset: the icons, the marks and the fonts are those of the app.',
    );
  }
  return h(
    'ul',
    { class: 'ui-assets' },
    ...assets.map((a) =>
      assetRow(
        chip(a.change ?? 'new'),
        a.path,
        [
          a.kind,
          list(a.usedBy).length ? `used by ${list(a.usedBy).join(', ')}` : null,
          a.ok === false ? `▲ ${a.why}` : null,
        ]
          .filter(Boolean)
          .join(' · '),
      ),
    ),
  );
}

/** The card of decision `d` of the impact: its question and one button per option, the one chosen pressed. */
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

/** The sections of the UI lens: `[id, name]`. Each one is `#ui-lens-<id>` on the page. */
const UI_SECTIONS = [
  ['screens', 'Screens'],
  ['colour', 'Colour'],
  ['components', 'Components'],
  ['assets', 'Assets'],
  ['decisions', 'Decisions'],
];

/** The rail of the lens: a button per section that scrolls to it; the address of the page does not change. */
function uiRail(counts) {
  return h(
    'nav',
    { class: 'lens-ui-rail', 'aria-label': 'Sections of the UI lens' },
    ...UI_SECTIONS.map(([id, name]) =>
      button(counts[id] ? `${name} · ${counts[id]}` : name, `ui-section:${id}`, () =>
        globalThis.document?.getElementById(`ui-lens-${id}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }),
      ),
    ),
  );
}

/**
 * Where each screen of the plan sits on the journeys map, as the impact places it: a place the map has, or a new
 * place of the Story lens. A screen with no place, or one the map does not have, says why. Nothing with no screen; a
 * component mockup has no place.
 */
export function screenPlaces(session) {
  const screens = list(session.screens).filter((s) => !s.component);
  if (screens.length === 0) {
    return null;
  }
  const placed = list(session.impact?.screens);
  return h(
    'ul',
    { class: 'lens-screen-places', 'aria-label': 'The place of each screen' },
    ...screens.map((screen) => {
      const at = placed.find((p) => p.id === screen.id && p.place) ?? null;
      const bad = placed.find((p) => p.id === screen.id && p.ok === false) ?? null;
      return h(
        'li',
        { 'data-screen': screen.id, 'data-ok': String(!bad && Boolean(at)) },
        h('b', {}, screen.title ?? screen.id),
        ' at ',
        at ? h('span', { class: 'lens-place-name' }, at.name ?? at.place) : h('i', {}, 'no place yet'),
        at?.fresh ? h('span', { class: 'chip', 'data-tone': 'green' }, 'new place') : null,
        bad ? why(bad) : null,
      );
    }),
  );
}

/**
 * The UI lens, drawn as the UI view draws the rules: the screens with their mockups to approve, the colours they add
 * with their contrast on each canvas, the components new, extended and reused, the new assets, and the decisions.
 */
function uiLens(session, actions) {
  const screens = list(session.screens);
  const components = checkComponents(session.impact.components);
  const assets = list(session.impact.assets);
  const decisions = list(session.impact.decisions);
  const decision = (d) => decisionCard(session, actions, d);
  const counts = {
    screens: screens.length,
    components: components.length,
    assets: assets.length,
    decisions: openDecisions(session).length,
  };
  return h(
    'section',
    { class: 'lens', 'data-lens': 'ui', 'aria-label': 'UI' },
    head(
      session,
      actions,
      'ui',
      'The UI of the feature, as the rules read it',
      'the mockups, and what they add to the colours, the components and the assets',
      ['Open UI rules', '#ui'],
    ),
    uiRail(counts),
    h(
      'div',
      { class: 'ui-main lens-ui-main' },
      section(
        'lens-screens',
        'Screens',
        'One mockup per screen, drawn by the designer from the stylesheet of the app. Approve each one: the UI is signed off on the approved versions.',
        screenPlaces(session),
        actions.screens?.() ?? null,
      ),
      section(
        'lens-colour',
        'Colour',
        'Read from the HTML of each mockup and measured on the canvas of each theme, as the Colour of the UI view: text needs 4.5:1. A new token needs a light value before it ships.',
        ...screens.flatMap((screen) => colourTables(session, actions, screen)),
      ),
      section(
        'lens-components',
        'Components',
        'Each component is checked against the components of the UI view: a reused or extended one must be there, a new one must not.',
        ...componentTiles(components, session),
      ),
      section(
        'lens-assets',
        'Assets',
        'The icons, images and fonts the feature adds to the repo, each with what uses it.',
        assetRows(assets),
      ),
      section(
        'lens-decisions',
        'Decisions',
        'The choices the mockups leave open. A choice takes the sign-off of the UI back.',
        decisions.length > 0 ? null : h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'No decision to take.'),
        h('div', { class: 'lens-decisions' }, ...decisions.map(decision)),
      ),
    ),
  );
}

/** The lens `lens` of `session`, or how to get one: a button that starts the impact turn, or the turn running. */
export function lensView(session, actions, lens) {
  if (session.impactRunning || actions.impacting) {
    return h(
      'section',
      { class: 'lens lens-empty empty', 'data-lens': lens, role: 'status' },
      orb({ role: 'planner', model: 'tier3', size: 40 }),
      h(
        'p',
        {},
        'The planner is estimating the impact: the story, the places, the files and the components. Code checks each item against the repo.',
      ),
    );
  }
  if (!session.impact) {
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
    );
  }
  const view = { story: storyLens, code: codeLens, ui: uiLens }[lens];
  return view(session, actions);
}

export const testing = { deltas };
