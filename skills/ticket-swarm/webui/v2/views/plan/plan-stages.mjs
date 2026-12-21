import { h } from '../../shell/dom.mjs';
import { storyWarning } from './plan-fresh.mjs';
import {
  codeMap,
  codeMapNote,
  lensView,
  sign,
  scopeOff,
  scopeWords,
  storyMap,
  storyMapNote,
  storyVariants,
  unread,
} from './plan-lenses.mjs';
import { asks, button, heldOf, legend, pane, seg } from './plan-pane.mjs';

export { seg };
import { uiStage } from './plan-ui.mjs';
import { answerText, asking, card, label, thinking, writing } from './plan-session.mjs';

export { answerText } from './plan-session.mjs';
import { mark } from './plan-rail.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const questionsOf = (session) => list(session.decisions).filter((d) => !d.lookup);

export function interviewSummary(session) {
  const questions = questionsOf(session);
  const settled = questions.filter((d) => d.status === 'settled').length;
  const open = asking(session).length;
  const waits = questions.length - settled - open;
  const rest = [open > 0 ? `${open} open` : null, waits > 0 ? `${waits} wait${waits === 1 ? 's' : ''}` : null];
  return [`${plural(questions.length, 'question')}: ${settled} settled`, ...rest.filter(Boolean)].join(', ');
}

const settledLine = (session, d) =>
  h(
    'li',
    { class: 'pf-q', 'data-status': 'settled', 'data-question': d.id },
    mark('done'),
    h('span', { class: 'pf-qn' }, label(session, d)),
    h('span', { class: 'pf-qtext' }, d.question),
    h('b', { class: 'pf-qanswer' }, answerText(d.answer)),
  );

const waitingLine = (session, d) =>
  h(
    'li',
    { class: 'pf-q', 'data-status': 'waiting', 'data-question': d.id },
    mark('blocked'),
    h('span', { class: 'pf-qn' }, label(session, d)),
    h('span', { class: 'pf-qtext' }, d.question),
    h('span', { class: 'pf-word' }, 'waits'),
  );

export function interviewStage(session, fx) {
  if (fx.iview === 'graph') {
    return h('div', { class: 'pf-graph' }, fx.tree?.() ?? null);
  }
  const lines = questionsOf(session).map((d) => {
    if (d.status === 'settled') {
      return settledLine(session, d);
    }
    if (d.status === 'asking') {
      return h(
        'li',
        { class: 'pf-q', 'data-status': 'asking', 'data-question': d.id },
        ...(fx.ui
          ? [card(fx.ui, session, d)]
          : [
              mark('asking'),
              h('span', { class: 'pf-qn' }, label(session, d)),
              h('span', { class: 'pf-qtext' }, d.question),
            ]),
      );
    }
    return waitingLine(session, d);
  });
  return h(
    'div',
    { class: 'pf-thread-stage' },
    h('ol', { class: 'pf-questions', 'aria-label': 'Questions' }, ...lines),
    thinking(session)
      ? writing(session.rewriting?.length ? 'Claude rewrites the draft.' : 'Claude writes the next round.')
      : null,
    session.state === 'done' && asking(session).length === 0
      ? h('p', { class: 'plan-note' }, 'No question is left. Ask the planner to change the draft.')
      : null,
  );
}

export function codeCounts(impact) {
  const files = list(impact?.files);
  return {
    files: files.length,
    added: files.reduce((n, f) => n + (f.change !== 'remove' && f.delta > 0 ? f.delta : 0), 0),
    removed: files.reduce((n, f) => n + (f.delta < 0 ? -f.delta : 0), 0),
    parts: new Set(files.map((f) => f.part ?? 'Outside the map')).size,
    interfaces: list(impact?.interfaces).length,
    assets: list(impact?.assets).length,
    unread: files.filter(unread).length,
  };
}

function strip(impact) {
  const n = codeCounts(impact);
  return h(
    'p',
    { class: 'pf-strip' },
    h('b', {}, plural(n.files, 'file')),
    ' ',
    h('span', { class: 'lens-plus' }, `+${n.added}`),
    ' ',
    h('span', { class: 'lens-minus' }, `−${n.removed}`),
    n.unread > 0
      ? h('span', { class: 'banner pf-warn', 'data-size': 'line' }, `▲ ${plural(n.unread, 'file')} not read`)
      : null,
  );
}

const changeOf = (session, path) =>
  list(session.signatures?.code?.changes).find((c) => c.kind === 'file' && c.key === path) ?? null;

const TEST = /\.test\.[a-z]+$|(^|\/)(tests?|__tests__)\//u;
const AROUND = 7;

function sinceOf(session, path) {
  const since = changeOf(session, path);
  if (!since) {
    return null;
  }
  const was = since.was?.delta;
  return typeof was === 'number' && session.signatures?.code?.signedAt
    ? `${sign(was)} lines when you signed`
    : 'changed since you signed';
}

function fileEntry(session, f) {
  const bad = f.ok === false ? f.why : null;
  const since = sinceOf(session, f.path);
  const skipped = unread(f);
  return {
    key: f.path,
    change: f.change,
    name: f.path.split('/').pop(),
    title: f.path,
    says: f.note ?? '',
    end: f.delta ? sign(f.delta) : null,
    flag: bad ?? since ?? (skipped ? 'not read' : null),
    bad,
    unread: skipped,
    since,
  };
}

const extra = (name, rows) => [{ name, rows, tests: [] }];

const plain = (one, kind, name, says, more = {}) => ({
  key: `${kind}:${name}`,
  change: one.change ?? 'add',
  name: name.split('/').pop(),
  title: name,
  says,
  bad: one.ok === false ? one.why : null,
  flag: one.ok === false ? one.why : null,
  ...more,
});

function codeGroups(session) {
  const impact = session.impact;
  const areas = new Map();
  for (const f of list(impact.files)) {
    const name = f.area ?? f.part ?? 'Outside the map';
    areas.set(name, [...(areas.get(name) ?? []), f]);
  }
  const groups = [...areas]
    .toSorted(([, a], [, b]) => b.length - a.length)
    .map(([name, files]) => ({
      name,
      rows: files.filter((f) => !TEST.test(f.path)).map((f) => fileEntry(session, f)),
      tests: files.filter((f) => TEST.test(f.path)).map((f) => fileEntry(session, f)),
    }));
  return [
    ...groups,
    ...extra(
      'Interfaces',
      list(impact.interfaces).map((i) => plain(i, 'face', i.name, i.note ?? '', { name: i.name, spot: i.name })),
    ),
    ...extra(
      'Packages',
      list(impact.deps).map((d) => plain(d, 'dep', d.name, d.note ?? '', { name: d.name })),
    ),
    ...extra(
      'Assets',
      list(impact.assets).map((a) =>
        plain(a, 'asset', a.path, list(a.usedBy).length > 0 ? `Used by ${a.usedBy.join(', ')}` : (a.kind ?? '')),
      ),
    ),
  ];
}

const around = (r) => ({
  x: r.x + r.width / 2 - (r.width * AROUND) / 2,
  y: r.y - r.height,
  width: r.width * AROUND,
  height: r.height * 3,
});

const entrySays = (one, onMap) => [
  h('b', {}, one.name),
  one.bad ? h('span', { class: 'fail' }, `▲ ${one.bad}`) : null,
  one.says ? h('span', {}, one.says) : null,
  one.since ? h('span', { class: 'pc-since' }, one.since) : null,
  one.unread ? h('span', { class: 'pc-since' }, 'The planner did not read this file.') : null,
  onMap ? null : h('span', {}, 'Not on the map.'),
];

function freshMap(drawn) {
  const fresh = drawn?.fresh === true;
  if (fresh) {
    drawn.fresh = false;
  }
  return fresh;
}

const BARE = {
  code: { draw: codeMap, wait: codeMapNote, what: 'the code as it is' },
  story: { draw: storyMap, wait: storyMapNote, what: 'the journeys as they are' },
};

function bareMap(session, fx, lens) {
  if (session.impactRunning || fx.impacting) {
    return lensView(session, { ...fx, headless: true }, lens);
  }
  const { draw, wait, what } = BARE[lens];
  const drawn = draw(session, fx);
  return h(
    'div',
    { class: 'pc-map', 'data-bare': 'true', 'data-anchor': 'map' },
    h(
      'p',
      { class: 'pf-strip' },
      h('span', {}, `No impact yet: this is ${what}. One planner turn marks what the feature changes on it.`),
      button('estimate-impact', () => fx.impact?.(''), { disabled: fx.sending ? true : null }, 'Estimate the impact'),
    ),
    drawn ? drawn.el : h('p', { class: 'plan-note' }, wait()),
  );
}

export function codeStage(session, fx) {
  if (!session.impact) {
    return bareMap(session, fx, 'code');
  }
  const drawn = codeMap(session, fx);
  const held = heldOf(session, 'code');
  const groups = codeGroups(session);
  const spotOf = (one) => drawn?.spots.get(one.spot ?? one.key) ?? null;
  const { el, go } = pane({
    groups,
    held,
    fresh: freshMap(drawn),
    top: [strip(session.impact)],
    main: drawn ? drawn.el : h('p', { class: 'plan-note' }, codeMapNote()),
    rest: legend,
    ask: asks(fx, 'code'),
    says: (one) => entrySays(one, !drawn || spotOf(one) !== null),
    show: (one) => {
      const spot = one ? spotOf(one) : null;
      drawn?.show(spot ? around(spot) : null, spot);
    },
  });
  const known = new Set(groups.flatMap((g) => g.rows.concat(g.tests)).map((one) => one.key));
  held.hit = (name) => go(known.has(name) ? name : `face:${name}`);
  return el;
}

const placeName = (id) => id.split('/').pop();

const scoped = (one, said = one.note) =>
  [Array.isArray(one.on) && one.on.length > 0 ? scopeWords(one.on) : '', said ?? ''].filter(Boolean).join(' · ');

function storyGroups(session, drawn) {
  const { places, ways, story } = session.impact;
  const missing = new Map(
    list(drawn?.outside).map((one) => [one.id ? `place:${one.id}` : `way:${one.from}>${one.to}`, one.why]),
  );
  const rows = [
    ...list(places).map((p) => ({
      area: drawn?.areas.get(p.id) ?? 'Places',
      row: {
        key: `place:${p.id}`,
        change: p.change,
        name: p.name ?? placeName(p.id),
        title: p.id,
        says: scoped(p),
        bad: p.ok === false ? p.why : null,
        spots: scopeOff(p.on) ? [] : [p.id],
        off: scopeOff(p.on),
      },
    })),
    ...list(ways).map((w) => ({
      area: 'Ways',
      row: {
        key: `way:${w.from}>${w.to}`,
        change: w.change,
        name: `${placeName(w.from)} → ${placeName(w.to)}`,
        title: `${w.from} → ${w.to}`,
        says: scoped(w, w.label ?? w.note),
        bad: w.ok === false ? w.why : null,
        spots: scopeOff(w.on) ? [] : [w.from, w.to],
        off: scopeOff(w.on),
      },
    })),
  ];
  const areas = new Map();
  for (const { area, row } of rows) {
    const why = missing.get(row.key);
    const bad = row.bad ?? why ?? null;
    Object.assign(row, { bad, flag: bad, spots: why ? [] : row.spots });
    const name = why ? 'Not on the map' : area;
    areas.set(name, [...(areas.get(name) ?? []), row]);
  }
  return [
    ...[...areas].map(([name, kids]) => ({ name, rows: kids })),
    {
      name: 'Stories',
      rows: list(story.stories).map((one) => ({
        key: `story:${one.name}`,
        change: one.change,
        name: one.name,
        says: one.note ?? '',
        bad: one.ok === false ? one.why : null,
        flag: one.ok === false ? one.why : null,
        spots: [],
      })),
    },
  ];
}

const storySays = (one) => [
  h('b', {}, one.name),
  one.bad ? h('span', { class: 'fail' }, `▲ ${one.bad}`) : null,
  one.says ? h('span', {}, one.says) : null,
];

export function storyStage(session, fx) {
  if (!session.impact) {
    return bareMap(session, fx, 'story');
  }
  const drawn = storyMap(session, fx);
  const held = heldOf(session, 'story');
  const { story } = session.impact;
  const { el, go } = pane({
    groups: storyGroups(session, drawn),
    held,
    fresh: freshMap(drawn),
    top: [storyWarning(session, fx.refresh), storyVariants(session, fx)].filter(Boolean),
    main: drawn ? drawn.el : h('p', { class: 'plan-note' }, storyMapNote()),
    rest: () => [story.text ? h('span', { class: 'pc-story' }, story.text) : null, ...legend()],
    says: storySays,
    ask: asks(fx, 'story'),
    show: (one) => drawn?.show(one && one.spots.length > 0 ? one.spots : null),
  });
  held.hit = (id) => go(id ? `place:${id}` : null);
  return el;
}

export function stageOf(session, fx, part) {
  const headless = { ...fx, headless: true };
  if (part === 'interview') {
    return interviewStage(session, fx);
  }
  if (part === 'code') {
    return codeStage(session, headless);
  }
  if (part === 'story') {
    return storyStage(session, headless);
  }
  if (part === 'ui') {
    return uiStage(session, headless);
  }
  return lensView(session, headless, part);
}
