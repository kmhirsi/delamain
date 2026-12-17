import { h, s } from '../../shell/dom.mjs';
import { section } from './ui-parts.mjs';

export const DRAWN = {
  id: 'drawn',
  title: 'Contrast as drawn',
  lead: 'Every steady line of text on each place the UX walk reached, measured on the pixels behind it, in each of the four looks.',
};

const WORDS = { 'web-pc': 'PC', 'web-mobile': 'Phone', dark: 'dark', light: 'light' };

export const lookOf = (key) =>
  key
    .replace(/^(web-pc|web-mobile)-/u, (_all, target) => `${WORDS[target]} `)
    .replace(/(dark|light)$/u, (scheme) => WORDS[scheme]);

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function drawnOf(found) {
  const maps = found?.maps ?? {};
  const looks = Object.entries(maps).map(([key, map]) => {
    const places = (map.places ?? []).filter((place) => !place.absent && place.drawn);
    const groups = new Map();
    for (const place of places) {
      for (const one of place.drawn.low) {
        const id = `${one.fg}|${one.bg}|${one.need}`;
        const group = groups.get(id) ?? { ...one, count: 0, places: [] };
        group.count += one.count;
        group.worst = Math.min(group.worst, one.worst);
        group.places.push(place.id);
        groups.set(id, group);
      }
    }
    const low = places.map((place) => place.drawn.low.reduce((sum, one) => sum + one.count, 0));
    return {
      key,
      look: lookOf(key),
      places,
      checked: places.reduce((sum, place) => sum + place.drawn.checked, 0),
      low: low.reduce((sum, n) => sum + n, 0),
      groups: [...groups.values()].toSorted((p, q) => p.ratio - q.ratio || q.count - p.count),
      worst: places.map((place, i) => ({ place, low: low[i] })).toSorted((p, q) => q.low - p.low)[0]?.place ?? null,
      overflow: places.filter((place) => place.drawn.overflow).map((place) => place.name),
      canvases: Math.max(0, ...places.map((place) => place.drawn.canvases ?? 0)),
    };
  });
  const measured = looks.filter((one) => one.places.length > 0);
  let state = 'gap';
  if (measured.length > 0) {
    state = measured.some((one) => one.low > 0 || one.overflow.length > 0) ? 'fail' : 'pass';
  }
  return { walked: looks.length > 0, looks: measured, state };
}

export function withDrawn(sections, walk) {
  const at = sections.findIndex((one) => one.id === 'colour');
  if (at === -1) {
    return sections;
  }
  const drawn = { ...DRAWN, group: sections[at].group, state: drawnOf(walk).state };
  return [...sections.slice(0, at + 1), drawn, ...sections.slice(at + 1)];
}

function emptyOf(found) {
  const words = found.walked
    ? 'The last walk is older than this check, so no text was measured. Walk the app again to measure it.'
    : 'No walk of the app yet. Walk it from the Design view, or run delamain journeys --repo <dir>, then read again.';
  return [h('p', { class: 'ui-note', 'data-empty': found.walked ? 'old' : 'none' }, words)];
}

function swatch(group) {
  return s(
    'svg',
    { class: 'ui-drawn-swatch', viewBox: '0 0 40 24', 'aria-hidden': 'true' },
    s('rect', { width: 40, height: 24, rx: 4, fill: group.bg }),
    s('text', { x: 20, y: 17, 'text-anchor': 'middle', fill: group.fg }, 'Aa'),
  );
}

function frameOf(place, at) {
  const boxes = place.drawn.low.flatMap((group, n) =>
    group.boxes.map((box) =>
      s('rect', { class: 'ui-drawn-box', x: box.x, y: box.y, width: box.w, height: box.h, 'data-group': n + 1 }),
    ),
  );
  return h(
    'figure',
    { class: 'ui-drawn-frame' },
    h('img', { src: `/journeys/${place.shot}?at=${encodeURIComponent(at ?? '')}`, alt: `${place.name} as walked` }),
    s('svg', { viewBox: '0 0 1 1', preserveAspectRatio: 'none', 'aria-hidden': 'true' }, ...boxes),
    h('figcaption', {}, place.name),
  );
}

function rowsOf(groups) {
  return h(
    'ol',
    { class: 'ui-drawn-rows' },
    ...groups
      .slice(0, 12)
      .map((group) =>
        h(
          'li',
          {},
          swatch(group),
          h('code', {}, `${group.fg} on ${group.bg}`),
          h('b', {}, `${group.ratio}:1`),
          h('span', {}, ` needs ${group.need}:1, ${plural(group.count, 'text')}`),
          group.samples.length > 0 ? h('q', {}, group.samples.join(', ')) : null,
        ),
      ),
  );
}

function lookBody(look, place, at, onPlace) {
  const parts = [
    h(
      'p',
      { class: 'ui-note' },
      `${plural(look.checked, 'text')} checked on ${plural(look.places.length, 'place')}: `,
      h('b', {}, look.low === 0 ? 'none too faint' : `${look.low} too faint`),
      '.',
    ),
  ];
  const lowPlaces = look.places.filter((one) => one.drawn.low.length > 0);
  if (lowPlaces.length > 1) {
    parts.push(
      h(
        'div',
        { class: 'seg ui-drawn-places', 'data-size': 'small', role: 'group', 'aria-label': 'Places with faint text' },
        ...lowPlaces.map((one) => {
          const chip = h('button', { type: 'button', 'aria-pressed': String(one === place) }, one.name);
          chip.addEventListener('click', () => onPlace(one.id));
          return chip;
        }),
      ),
    );
  }
  if (place && place.drawn.low.length > 0) {
    parts.push(frameOf(place, at), rowsOf(place.drawn.low));
  }
  if (look.overflow.length > 0) {
    parts.push(h('p', { class: 'ui-note', 'data-tone': 'red' }, `Wider than the screen: ${look.overflow.join(', ')}.`));
  }
  if (look.canvases > 0) {
    parts.push(
      h(
        'p',
        { class: 'ui-note' },
        `Text drawn on ${look.canvases === 1 ? 'a canvas' : `${look.canvases} canvases`} is not checked.`,
      ),
    );
  }
  return parts;
}

function lookTabs(looks, current, onLook) {
  const tabs = looks.map((one) => {
    const tab = h(
      'button',
      { type: 'button', 'aria-pressed': String(one === current), 'data-low': String(one.low > 0) },
      `${one.look} · ${one.low}`,
    );
    tab.addEventListener('click', () => onLook(one.key));
    return tab;
  });
  return h('div', { class: 'seg ui-drawn-looks', 'data-size': 'small', role: 'group', 'aria-label': 'Looks' }, ...tabs);
}

export function drawnSection(map, pick = {}) {
  const found = drawnOf(map);
  const body = h('div', { class: 'ui-drawn' });
  const onPlace = (id) => {
    pick.place = id;
    paint();
  };
  const paint = () => {
    if (found.looks.length === 0) {
      body.replaceChildren(...emptyOf(found));
      return;
    }
    const look = found.looks.find((one) => one.key === pick.look) ?? found.looks[0];
    const place = look.places.find((one) => one.id === pick.place) ?? look.worst;
    const tabs = lookTabs(found.looks, look, (key) => {
      pick.look = key;
      pick.place = null;
      paint();
    });
    body.replaceChildren(tabs, ...lookBody(look, place, map?.at, onPlace));
  };
  paint();
  const el = section(DRAWN.id, DRAWN.title, DRAWN.lead, body);
  el.dataset.state = found.state;
  return el;
}
