import { h } from '../../shell/dom.mjs';
import { render as renderCodebase } from '../codebase/codebase.mjs';
import { codeError, codeMap, journeysError, storyMap } from '../plan/plan-lenses.mjs';
import { heldOf } from '../plan/plan-pane.mjs';
import { codeItems, contractFor, storyItems } from './contract.mjs';
import { agreedRow, emptyLens, listEl, loadingLens, sidesOf } from './lens-parts.mjs';

const sessionOf = ({ feature }, impact) => ({ id: `p${feature.n}`, impact });

function mapEl(map, error) {
  if (map) {
    queueMicrotask(() => {
      if (map.fresh !== false) {
        map.show(null);
        map.fresh = false;
      }
      map.paint();
    });
  }
  const words = error ? `The map could not be read: ${error}` : 'Loading the map';
  return h('div', { class: 'ex-map' }, map?.el ?? loadingLens(words));
}

function boundsOf(rects) {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  const width = Math.max(...rects.map((r) => r.x + r.width)) - x;
  const height = Math.max(...rects.map((r) => r.y + r.height)) - y;
  const room = Math.max(width, height, 1) * 0.7;
  return { x: x - room, y: y - room, width: width + 2 * room, height: height + 2 * room };
}

const showPlaces = (map, at) => map?.show(at);

function showCode(map, at) {
  const rects = (at ?? []).map((key) => map?.spots.get(key)).filter(Boolean);
  map?.show(rects.length > 0 ? boundsOf(rects) : null, rects.length === 1 ? rects[0] : null);
}

function agreedEl({ title, lead = null, items, extra = [], held, show }) {
  const n = items.filter((item) => item.built).length;
  const count = n === items.length ? 'All built' : `${n} of ${items.length} built`;
  const rows = [];
  let on = null;
  const pick = (i) => {
    on = i === on ? null : i;
    for (const [j, row] of rows.entries()) {
      row.firstElementChild.setAttribute('aria-pressed', String(j === on));
    }
    show(on === null ? null : items[on].at);
  };
  rows.push(...items.map((item, i) => agreedRow(item, () => pick(i))));
  held.hit = (key) => {
    const i = items.findIndex(({ at }) => at.includes(key));
    if (i !== on && (i >= 0 || on !== null)) {
      pick(i < 0 ? on : i);
      rows[i]?.scrollIntoView({ block: 'nearest' });
    }
  };
  return listEl({ title, count: items.length > 0 ? count : '', lead, extra }, rows);
}

function lensOf(context, { redraw }, draw) {
  const { contract, error, loading, version } = contractFor(context, redraw);
  if (loading) {
    return { seen: 'loading', draw: () => [loadingLens()] };
  }
  if (!contract) {
    return { seen: error, draw: () => [emptyLens('live', 'The contract could not be read', error)] };
  }
  const { seen, ...more } = draw(contract);
  return { seen: [version, seen], ...more };
}

const noContract = (mark, extra = null) => [
  emptyLens(mark, 'No contract', 'This feature was not planned here, so nothing was agreed before the tickets.'),
  extra,
];

export function storyLens(context, tools) {
  return lensOf(context, tools, (contract) => {
    const { impact } = contract;
    if (!impact) {
      return { seen: 'none', draw: () => noContract('stories') };
    }
    const session = sessionOf(context, impact);
    const map = storyMap(session, { refresh: tools.redraw });
    const items = storyItems(contract, context);
    return {
      seen: [map?.key, journeysError(), items.map((item) => item.built)],
      draw: () => [
        mapEl(map, journeysError()),
        agreedEl({
          title: 'Story',
          lead: impact.story?.text?.split(/, so that /u)[0],
          items,
          held: heldOf(session, 'story'),
          show: (at) => showPlaces(map, at),
        }),
      ],
    };
  });
}

function sidesEl(link, built) {
  return sidesOf('Agreed or built', [
    { words: 'Agreed', href: link({ as: 'agreed' }), on: !built },
    { words: 'Built', href: link({ as: 'built' }), on: built },
  ]);
}

function builtLens(contract, { model, redraw, link }) {
  const host = h('div', { class: 'ex-host' });
  return {
    seen: ['built', contract.branch],
    draw: () => [host, contract.impact ? h('div', { class: 'ex-corner' }, sidesEl(link, true)) : null],
    after: (el) => renderCodebase(el.querySelector(':scope > .ex-host'), model, { redraw }),
  };
}

export function codeLens(context, tools) {
  const { link, query } = tools;
  return lensOf(context, tools, (contract) => {
    const { impact, branch, touched } = contract;
    const has = Boolean(branch) && touched?.length > 0;
    const asked = query.as ?? (context.phase || !impact ? 'built' : 'agreed');
    if (has && asked === 'built') {
      return { ...builtLens(contract, { ...tools, model: context.model }), seen: ['built', branch] };
    }
    if (!impact) {
      return { seen: 'none', draw: () => noContract('structure') };
    }
    const session = sessionOf(context, impact);
    const map = codeMap(session, { refresh: tools.redraw });
    const items = codeItems(contract, context);
    return {
      seen: [map?.key, codeError(), items.map((item) => [item.built, item.say]), has],
      draw: () => [
        mapEl(map, codeError()),
        agreedEl({
          title: 'Architecture',
          items,
          extra: [has ? sidesEl(link, false) : null],
          held: heldOf(session, 'code'),
          show: (at) => showCode(map, at),
        }),
      ],
    };
  });
}
