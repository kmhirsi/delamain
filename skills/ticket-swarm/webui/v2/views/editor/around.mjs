import { h, icon } from '../../shell/dom.mjs';
import { mapFacts } from '../../shell/editor-seat.mjs';
import { panelOf } from '../codebase/codebase-panel.mjs';

const SHOWN = 60;
const baseOf = (file) => file.split('/').at(-1);
const dirOf = (file) => file.split('/').slice(0, -1).join('/');

const linked = (rows, end, start) => {
  const found = new Map();
  for (const row of rows) {
    found.set(row[end], [...new Set([...(found.get(row[end]) ?? []), ...(row.names ?? [])])]);
  }
  found.delete(start);
  return [...found].map(([file, names]) => ({ file, names }));
};

export function usesAround(snapshot, path) {
  const links = snapshot?.links ?? [];
  return {
    usedBy: linked(
      links.filter((one) => one.target === path),
      'file',
      path,
    ),
    uses: linked(
      links.filter((one) => one.file === path),
      'target',
      path,
    ),
  };
}

export const knownFile = (path) => (mapFacts().snapshot?.files ?? []).some((one) => one.path === path);

const button = (name, words, run) => {
  const el = h('button', { type: 'button', class: 'ghost', title: words, 'aria-label': words }, icon(name));
  el.addEventListener('click', run);
  return el;
};

export function aroundPanel(path, { open, close, show }) {
  const { snapshot } = mapFacts();
  const { usedBy, uses } = usesAround(snapshot, path);
  const facts = snapshot && knownFile(path) ? panelOf(snapshot, { file: path }) : null;
  const row = ({ file, names }) => {
    const el = h(
      'button',
      { type: 'button', class: 'ed-row ghost', title: `Open ${file}` },
      h('span', {}, h('b', {}, baseOf(file)), h('small', {}, dirOf(file))),
      names.length > 0 ? h('code', {}, names.slice(0, 4).join(', ')) : null,
    );
    el.addEventListener('click', () => open(file, names[0]));
    return el;
  };
  const list = (title, rows, none) =>
    h(
      'section',
      {},
      h('h3', {}, title, h('span', { class: 'kit-count' }, String(rows.length))),
      ...(rows.length > 0 ? rows.slice(0, SHOWN).map(row) : [h('p', {}, none)]),
    );
  const el = h(
    'aside',
    { class: 'ed-around', 'aria-label': `Around ${baseOf(path)}` },
    h('header', {}, h('b', {}, 'Around this file'), button('close', 'Close', close)),
    facts
      ? h(
          'section',
          {},
          h('button', { type: 'button', class: 'ed-place', 'data-act': 'show' }, icon('structure'), facts.place),
          h('button', { type: 'button', 'data-size': 'small', 'data-act': 'about' }, icon('eye'), 'About the file'),
          facts.flags.length > 0
            ? h('p', { class: 'ed-flags' }, ...facts.flags.map((flag) => h('span', { class: 'chip' }, flag)))
            : null,
        )
      : h('p', {}, snapshot ? 'This file is not on the map yet.' : 'The map has not been read yet.'),
    facts && facts.findings.length > 0
      ? h(
          'section',
          {},
          h('h3', {}, 'Findings of the map', h('span', { class: 'kit-count' }, String(facts.findings.length))),
          ...facts.findings.slice(0, SHOWN).map((text) => h('p', { class: 'ed-finding', title: text }, text)),
        )
      : null,
    list('Used by', usedBy, 'No other file uses it.'),
    list('Uses', uses, 'It uses no other file of the repo.'),
  );
  el.querySelector('[data-act="show"]')?.addEventListener('click', show);
  el.querySelector('[data-act="about"]')?.addEventListener('click', () => mapFacts().about(path));
  return el;
}
