import { h } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';
import { extrasFor, seatHash, seatOf } from '../../shell/seat.mjs';
import { STATES, contractBox, signOf } from '../contract/contract-box.mjs';
import { revealSection } from './ui-parts.mjs';
import { keepPlace, notePlace, scrollHome, watchPlace } from './ui-place.mjs';

const TONES = { respected: 'green', missing: 'red', off: 'amber', extra: 'amber' };
const SCREEN = ['data-screen="', 'data-section="', 'data-item="row:'];
const PLACES = { component: ['components', 'data-component'], token: ['colour', 'data-token'] };

export const featurePart = (id) => `feature-${id}`;

const BOX = featurePart('contract');

export function uiSeat() {
  const seat = seatOf();
  const host = seat.view === 'ui' ? seat.host : null;
  return {
    arg: seat.arg,
    id: host ? `${host.view}/${host.id}` : null,
    extras: host ? extrasFor('ui') : null,
    hrefOf: host ? (part) => seatHash(host, 'ui', part, seat.query) : (part) => (part ? `#ui/${part}` : '#ui'),
  };
}

export function seatRoot(attrs, id) {
  const root = h('div', { ...attrs, 'data-seat': id });
  if (id) {
    watchPlace(root);
    root.addEventListener('click', ({ target }) => {
      const link = target.closest?.('.ui-rail a');
      if (link && link.getAttribute('href') === globalThis.location.hash) {
        root.querySelector(`[id="ui-${link.dataset.part}"]`)?.scrollIntoView?.({ block: 'start' });
      }
    });
  }
  return root;
}

export const isSeatOf = (root, id) => (root?.getAttribute('data-seat') ?? null) === id;

const boxOf = ({ items = [], top, foot }) => ({
  items,
  top: (top?.() ?? []).filter(Boolean),
  foot: (foot?.() ?? []).filter(Boolean),
});

const isFull = ({ items, top, foot }) => items.length + top.length + foot.length > 0;

export function featureGroups(extras) {
  if (!extras) {
    return [];
  }
  const links = (extras.sections ?? []).map(({ id, name }) => [featurePart(id), name]);
  const agreed = isFull(boxOf(extras)) ? [[BOX, 'What was agreed']] : [];
  const all = extras.sectionsFirst ? [...links, ...agreed] : [...agreed, ...links];
  return all.length > 0 ? [['This feature', all]] : [];
}

function sectionEl({ id, name, el }) {
  const own = `ui-${featurePart(id)}`;
  return h(
    'section',
    { class: 'ui-section', id: own, 'aria-labelledby': `${own}-title`, 'data-section': id },
    h('h2', { id: `${own}-title` }, name),
    el(),
  );
}

function featureEl(extras, pick) {
  const box = boxOf(extras);
  const { title, lead, held } = extras;
  const agreed = isFull(box)
    ? h('div', { class: 'ui-section', id: `ui-${BOX}` }, contractBox({ title, lead, held, pick, ...box }).el)
    : null;
  const sections = (extras.sections ?? []).map(sectionEl);
  return h('div', { class: 'ui-feature' }, ...(extras.sectionsFirst ? [...sections, agreed] : [agreed, ...sections]));
}

const plain = (name) =>
  String(name ?? '')
    .toLowerCase()
    .replaceAll(/[^a-z\d]/gu, '')
    .replace(/s$/u, '');

export const sameName = (a, b) => plain(a) === plain(b);

const isNew = ({ change }) => change === 'new' || change === 'add';

const saysOf = ({ bad, why, state }) => bad ?? why ?? STATES[state]?.[1] ?? null;

function toneOf({ bad, state }, own) {
  if (bad) {
    return 'red';
  }
  return state ? (TONES[state] ?? null) : own;
}

export function agreedChip(item) {
  const [own, word] = item.change === 'use' ? [null, 'Used'] : signOf(item.change).slice(1);
  return h(
    'span',
    {
      class: 'chip ui-agreed',
      'data-tone': toneOf(item, own),
      title: [saysOf(item), item.note].filter(Boolean).join('\n') || null,
    },
    item.state ? stateMark(...STATES[item.state]) : null,
    word,
  );
}

const ghost = (item) =>
  h(
    'li',
    { 'data-agreed': item.key },
    h('span', {}, h('b', {}, item.name), ' ', agreedChip(item)),
    item.note ? h('p', {}, item.note) : null,
    h('small', {}, saysOf(item) ?? 'Not built yet'),
  );

function wipeMarks(root) {
  for (const name of ['.ui-agreed', '.ui-ghosts']) {
    for (const el of root.querySelectorAll(name)) {
      el.remove();
    }
  }
  for (const el of root.querySelectorAll('[data-agreed]')) {
    el.removeAttribute('data-agreed');
    el.removeAttribute('data-lit');
  }
}

function paintMarks(root, items) {
  wipeMarks(root);
  for (const [kind, [part, name]] of Object.entries(PLACES)) {
    const section = root.querySelector(`[id="ui-${part}"]`);
    const cards = section ? [...section.querySelectorAll(`[${name}]`)] : [];
    const ghosts = [];
    for (const item of items.filter((one) => one.kind === kind)) {
      const card = cards.find((one) => sameName(one.getAttribute(name), item.name));
      if (card) {
        card.setAttribute('data-agreed', item.key);
        (card.querySelector('[data-name]') ?? card).append(' ', agreedChip(item));
      } else if (isNew(item)) {
        ghosts.push(ghost(item));
      }
    }
    if (section && ghosts.length > 0) {
      const list = h('ul', { class: 'ui-ghosts', 'aria-label': 'New with this feature' }, ...ghosts);
      section.insertBefore(list, section.children[2] ?? null);
    }
  }
}

function light(root, key) {
  let found = null;
  for (const card of root.querySelectorAll('[data-agreed]')) {
    const on = card.getAttribute('data-agreed') === key;
    card.toggleAttribute('data-lit', on);
    found = on ? card : found;
  }
  return found;
}

function showScreen(root, { at }) {
  const box = root.querySelector('.ui-feature');
  const found = SCREEN.map((name) => box?.querySelector(`[${name}${at[0]}"]`)).find(Boolean);
  if (found?.tagName === 'BUTTON' && found.getAttribute('aria-pressed') !== 'true') {
    found.click();
  }
  (found?.closest('.ui-section') ?? found)?.scrollIntoView?.({ block: 'start' });
}

const seats = new WeakMap();

function pickOf(root) {
  return (item) => {
    const { extras, moves } = seats.get(root);
    extras.onPick?.(item);
    const card = light(root, item?.key ?? null);
    if (item?.kind === 'screen') {
      showScreen(root, item);
    }
    if (card && moves) {
      const [part] = PLACES[item.kind];
      root.dataset.section = part;
      globalThis.location.hash = seats.get(root).hrefOf(part);
    }
    card?.scrollIntoView?.({ block: 'center' });
    notePlace(root);
  };
}

function drawRail(root, { extras, hrefOf }) {
  const rail = root.querySelector('.ui-rail');
  for (const el of rail.querySelectorAll('[data-feature]')) {
    el.remove();
  }
  const [first = null] = rail.children;
  for (const [group, links] of featureGroups(extras)) {
    rail.insertBefore(h('h2', { class: 'ui-label', 'data-feature': '' }, group), first);
    for (const [id, name] of links) {
      rail.insertBefore(h('a', { href: hrefOf(id), 'data-part': id, 'data-feature': '' }, name), first);
    }
  }
}

export function seatFeature(root, seat, { was = root.querySelector('.ui-feature'), moves = true } = {}) {
  if (!seat.id) {
    return;
  }
  seats.set(root, { ...seat, moves });
  const settle = keepPlace(root, was);
  const drawn = root.querySelector('.ui-feature');
  const key = String(seat.extras?.key ?? '');
  if (drawn && root.dataset.key === key) {
    settle(drawn);
    return;
  }
  const { extras } = seat;
  const next = extras ? featureEl(extras, pickOf(root)) : h('div', { class: 'ui-feature' });
  const main = root.querySelector('.ui-main');
  main.insertBefore(next, drawn ?? main.children[0] ?? null);
  drawn?.remove();
  root.dataset.key = key;
  drawRail(root, seat);
  paintMarks(root, extras?.items ?? []);
  light(root, extras?.held?.at ?? null);
  settle(next);
}

export function revealSeat(root, { arg, extras, hrefOf }, groups) {
  const all = [...featureGroups(extras), ...groups];
  const known = all.some(([, links]) => links.some(([id]) => id === arg));
  for (const link of root.querySelector('.ui-rail').querySelectorAll('a')) {
    link.setAttribute('href', hrefOf(link.getAttribute('data-part')));
  }
  if (!arg && root.dataset.section) {
    scrollHome(root);
    root.dataset.section = '';
  }
  revealSection(root, 'ui', all, known ? arg : root.dataset.section || null);
  notePlace(root);
}
