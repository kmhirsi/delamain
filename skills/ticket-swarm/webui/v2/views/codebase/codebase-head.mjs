import { foundIn, partGroups } from './codebase-calm.mjs';
import { isHint } from './codebase-findings.mjs';
import { findingsOf, storyListOf } from './codebase-lens.mjs';
import { hashOf, placeOf } from './codebase-focus.mjs';
import { filesOf, languageShares, logoOf, shareText } from './codebase-language.mjs';
import { legendOf } from './codebase-legend.mjs';
import { MARKS } from './codebase-marks.mjs';
import { agreedNow, routeNow } from './codebase-seat.mjs';
import { threatLook } from './codebase-threats.mjs';
import { switchRow } from '../feature/delegate.mjs';
import { foldEl, kitRow, segOf } from '../../shell/canvas-kit.mjs';
import { h, icon, menuOf, s } from '../../shell/dom.mjs';

const FOUND = 8;
const LENSES = [
  ['structure', 'Structure'],
  ['stories', 'Stories'],
  ['quality', 'Code quality'],
  ['security', 'Security'],
  ['changes', 'Changes'],
];
const CONTRACT = ['contract', 'Contract'];
const LENS_MARKS = { contract: 'pass' };

export const NO_PANEL = { file: null, panel: null, out: null, data: null };

export const hashWith = (change, place = placeOf(routeNow().arg)) => hashOf(place, { ...routeNow().query, ...change });

export function goWith(change, place) {
  location.hash = hashWith(change, place);
}

export const plural = (value, word, many = `${word}s`) =>
  `${value.toLocaleString('en-US')} ${value === 1 ? word : many}`;

const TIERS = {
  front: ['browser', 'Front'],
  plumbing: ['terminal', 'Plumbing'],
  middle: ['layers', 'Middle'],
  back: ['server', 'Back'],
  outside: ['external', 'Outside'],
};

export function tierSeg(world, picked, pick) {
  const item = (id, mark, name) => ({
    mark,
    words: id === picked ? h('span', {}, name) : null,
    name,
    title: id ? `${name}: this column alone` : 'The whole map',
    on: id === picked,
    act: () => pick(id),
    data: { tier: id ?? 'all' },
  });
  return segOf(
    'Column',
    [
      item(null, 'fit', 'All'),
      ...world.tiers.filter(({ name }) => TIERS[name]).map(({ name }) => item(name, ...TIERS[name])),
    ],
    { class: 'seg cb-tiers' },
  );
}

export function lookOf(snapshot, lens, place) {
  if (['changes', 'contract'].includes(lens)) {
    return { n: 0, tone: null, words: 'files changed', none: 'Nothing changed' };
  }
  if (lens === 'stories') {
    const { length } = storyListOf(snapshot).filter((story) => !story.clear || !story.hasPath);
    return { n: length, tone: length > 0 ? 'amber' : null, words: 'with a problem', none: 'No story with a problem' };
  }
  if (lens === 'security' && !place) {
    return threatLook(snapshot);
  }
  const found = findingsOf(snapshot, lens, place);
  const worst = ['error', 'warning'].find((severity) => found.some((one) => one.severity === severity));
  const tone = { error: 'red', warning: 'amber' }[worst] ?? null;
  const hints = found.filter(isHint).length;
  const none = hints > 0 ? plural(hints, 'hint') : 'Nothing to look at';
  return { n: found.length - hints, hints, tone, words: 'to look at', none };
}

export function sizeLine(world) {
  const files = filesOf(world);
  const lines = files.reduce((sum, file) => sum + file.lines, 0);
  return [
    plural(new Set(world.parts.filter((one) => !one.stray).map((one) => one.of ?? one.name)).size, 'part'),
    plural(files.length, 'file'),
    plural(lines, 'line'),
    plural(world.stories.length, 'story', 'stories'),
  ].join(' · ');
}

function legendSample(one) {
  if (one.mark) {
    const { path, tone } = MARKS[one.mark];
    return s(
      'svg',
      { class: 'cb-key', 'data-tone': tone, viewBox: '0 0 16 16', 'aria-hidden': 'true' },
      s('path', { d: path }),
    );
  }
  return h('i', { class: 'cb-key', 'data-key': one.key, 'aria-hidden': 'true' });
}

const legendItems = (lens) =>
  legendOf(lens === 'structure' ? null : lens).map((section) =>
    h(
      'section',
      {},
      h('h3', {}, section.title),
      h('ul', {}, ...section.rows.map((one) => h('li', {}, legendSample(one), h('span', {}, one.says)))),
    ),
  );

function lensSeg(snapshot, lens) {
  return segOf(
    'Lens',
    (agreedNow() ? [CONTRACT, ...LENSES] : LENSES).map(([id, name]) => {
      const { n, words, none, hints = 0 } = lookOf(snapshot, id, null);
      const said = [
        n > 0 ? `${n} ${words}` : id === 'security' ? none : null,
        hints > 0 ? plural(hints, 'hint') : null,
      ].filter(Boolean);
      return {
        mark: LENS_MARKS[id] ?? id,
        words: id === lens ? h('span', {}, name) : null,
        name,
        title: said.length > 0 ? `${name}: ${said.join(', ')}` : name,
        on: id === lens,
        act: () => goWith({ lens: id === 'structure' ? null : id, story: null, threat: null, who: null }),
        data: { lens: id },
      };
    }),
  );
}

function linkTo(href, words, { on = false, count = null, flag = false, close }) {
  const el = h(
    'a',
    { class: 'cb-pick', href, 'aria-current': String(on), 'data-flag': flag },
    h('span', {}, words),
    count === null ? null : h('small', { class: 'kit-count' }, String(count)),
  );
  el.addEventListener('click', close);
  return el;
}

const groupItem = ({ id, mark, name, flag = false, open, all }, rows) =>
  foldEl(
    { name: all ? null : 'cb-group-of', open: open || all, 'data-group': id, 'data-flag': flag },
    { mark, title: name, count: rows.length },
    ...rows,
  );

function storyRows({ snapshot, story, hover, close }, query) {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const kept = storyListOf(snapshot).filter((one) =>
    words.every((word) => `${one.name} ${one.text}`.toLowerCase().includes(word)),
  );
  return [...Map.groupBy(kept, (one) => one.surface ?? 'Everywhere')].map(([surface, stories]) => {
    const rows = stories.map((one) => {
      const bad = !one.clear || !one.hasPath;
      const el = linkTo(hashOf(null, { ...routeNow().query, ...NO_PANEL, lens: 'stories', story: one.id }), one.name, {
        on: one.id === story,
        count: one.steps.length,
        flag: bad,
        close,
      });
      el.addEventListener('pointerenter', () => hover(one.id));
      el.addEventListener('pointerleave', () => hover(null));
      return el;
    });
    const flag = stories.some((one) => !one.clear || !one.hasPath);
    const open = stories.some((one) => one.id === story);
    return groupItem({ id: surface, mark: 'stories', name: surface, flag, open, all: words.length > 0 }, rows);
  });
}

const to = (target) => hashOf(target, { ...routeNow().query, ...NO_PANEL });

function partRows({ snapshot, place, lens, close }, query) {
  const all = query.trim() !== '';
  const found = Map.groupBy(findingsOf(snapshot, lens), (one) => one.at?.part);
  const parts = partGroups(snapshot, query).map((group) =>
    groupItem(
      { ...group, open: group.parts.some((part) => part.name === place?.part), all },
      group.parts.map((part) =>
        linkTo(to({ part: part.name }), part.name, {
          on: part.name === place?.part && !place.area,
          count: found.get(part.name)?.length ?? null,
          close,
        }),
      ),
    ),
  );
  const more = foundIn(snapshot, query, FOUND);
  const areas = more.areas.map((area) =>
    linkTo(to({ part: area.part, area: area.name }), `${area.part} › ${area.name}`, { close }),
  );
  const files = more.files.map((file) => linkTo(hashWith({ ...NO_PANEL, file: file.path }), file.path, { close }));
  const outside = (snapshot.outside ?? [])
    .filter((one) => one.name.toLowerCase().includes(query.trim().toLowerCase()))
    .map((one) => linkTo(hashWith({ ...NO_PANEL, out: one.name }, null), one.name, { close }));
  return [
    ...parts,
    areas.length > 0 ? groupItem({ id: 'areas', mark: 'folder', name: 'Areas', all }, areas) : null,
    files.length > 0 ? groupItem({ id: 'files', mark: 'file', name: 'Files', all }, files) : null,
    outside.length > 0 ? groupItem({ id: 'outside', mark: 'external', name: 'Outside the repo', all }, outside) : null,
  ].filter(Boolean);
}

const logo = (id) => h('img', { class: 'cb-logo', src: logoOf(id), alt: '', width: 16, height: 16 });

function languageRow(world, lang) {
  const found = languageShares(filesOf(world));
  const item = (id, name, words) => ({
    name,
    words,
    on: (lang ?? null) === id,
    act: () => goWith({ lang: id }),
    data: { lang: id ?? 'all' },
  });
  return found.length < 2
    ? null
    : kitRow(
        'file',
        'Language',
        segOf(
          'Language',
          [
            item(null, 'All languages', 'All'),
            ...found.map((one) => item(one.id, `${one.name}, ${shareText(one.share)}`, logo(one.id))),
          ],
          { class: 'seg cb-langs' },
        ),
      );
}

const LAYERS = [
  {
    id: 'wires',
    value: 'all',
    mark: 'structure',
    words: 'Every wire',
    title: 'All the uses between the parts, each kind with its number',
  },
  {
    id: 'layer',
    value: 'interfaces',
    mark: 'control',
    words: 'Interfaces only',
    title: 'Only what each part offers to the others',
  },
  {
    id: 'dev',
    value: 'on',
    mark: 'folder',
    words: 'Tests and data',
    title: 'The tests of each part, and the files that are read and not run',
  },
];

function layerRow({ id, value, mark, words, title }) {
  const row = switchRow(words, false, (on) => goWith({ [id]: on ? value : null }), title);
  Object.assign(row.querySelector('input').dataset, { layer: id, item: `layer-${id}` });
  row.classList.add('kit-row');
  row.prepend(icon(mark));
  return row;
}

function layerItems({ world, lens, lang, runs }) {
  const legend = h(
    'details',
    { class: 'cb-legend' },
    h('summary', { class: 'kit-row' }, icon('question'), 'Legend'),
    ...legendItems(lens),
  );
  return [...LAYERS.map(layerRow), languageRow(world, lang), legend, runs].filter(Boolean);
}

function showLayers(menu, now, seen) {
  const { snapshot, lens, lang, runs, query } = now;
  const key = JSON.stringify([snapshot.sha, lens, lang, runs !== null]);
  if (seen.layers !== key) {
    seen.layers = key;
    const open = menu.querySelector('.cb-legend')?.open ?? false;
    menu.lastElementChild.replaceChildren(...layerItems(now));
    menu.querySelector('.cb-legend').open = open;
  }
  for (const { id, value } of LAYERS) {
    menu.querySelector(`[data-layer="${id}"]`).checked = query[id] === value;
  }
  menu.toggleAttribute('data-on', Boolean(query.wires || query.layer || query.dev || query.lang));
}

export function makeHead() {
  const find = h('input', { type: 'search', class: 'kit-find' });
  const list = h('div', { class: 'kit-list' });
  const picked = h('span', { class: 'kit-picked' });
  const pick = menuOf(
    { kind: 'kit-pick', name: 'cb-menu', title: 'Pick a part or a story' },
    [icon('structure'), picked],
    find,
    list,
  );
  pick.dataset.align = 'start';
  const lenses = h('span', {});
  const look = h('button', { type: 'button', class: 'cb-look' });
  const layers = menuOf({ kind: 'kit-icon', name: 'cb-menu', title: 'What the map shows' }, [icon('layers')]);
  const el = h('header', { class: 'cb-head' }, h('h1', {}, 'Architecture'));
  const seen = { key: null, now: null };
  const close = () => {
    pick.open = false;
  };
  const drawList = () => {
    const { lens, place, story } = seen.now;
    const whole = linkTo(
      hashOf(null, { ...routeNow().query, ...NO_PANEL, story: null }),
      lens === 'stories' ? 'Every story' : 'Whole repo',
      {
        on: !place && !story,
        close,
      },
    );
    whole.className = 'kit-whole';
    whole.prepend(icon('structure'));
    const rows = (lens === 'stories' ? storyRows : partRows)({ ...seen.now, close }, find.value);
    list.replaceChildren(
      ...(find.value.trim() === '' ? [whole] : []),
      ...(rows.length > 0 ? rows : [h('p', { class: 'cb-where' }, 'Nothing has these words.')]),
    );
  };
  find.addEventListener('input', drawList);
  look.addEventListener('click', () => seen.now.toggle());
  const show = (now) => {
    seen.now = now;
    const { snapshot, lens, place, story, query } = now;
    if (!pick.isConnected) {
      el.append(pick, lenses, h('span', { class: 'cb-fill' }), look, layers);
    }
    const count = now.look ?? lookOf(snapshot, lens, place);
    look.dataset.tone = count.tone ?? '';
    look.setAttribute('aria-expanded', String(now.open));
    look.replaceChildren(
      icon(count.mark ?? (count.n > 0 ? 'need' : 'pass')),
      h(
        'span',
        {},
        ...(count.n > 0
          ? [h('b', {}, count.n.toLocaleString('en-US')), h('span', { class: 'cb-words' }, ` ${count.words}`)]
          : [count.none]),
      ),
    );
    showLayers(layers, now, seen);
    const key = JSON.stringify([snapshot.sha, lens, place, story, query, agreedNow() !== null]);
    if (seen.key === key && seen.snapshot === snapshot) {
      return;
    }
    Object.assign(seen, { key, snapshot });
    const name = lens === 'stories' ? 'a story' : 'a part, an area or a file';
    find.placeholder = `Find ${name}`;
    find.setAttribute('aria-label', `Find ${name}`);
    picked.textContent =
      storyListOf(snapshot).find((one) => one.id === story)?.name ??
      place?.area ??
      place?.part ??
      (lens === 'stories' ? 'Every story' : 'Whole repo');
    lenses.replaceChildren(lensSeg(snapshot, lens));
    drawList();
  };
  return { el, show };
}
