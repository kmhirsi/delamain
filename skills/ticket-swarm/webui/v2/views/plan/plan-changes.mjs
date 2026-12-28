import { h } from '../../shell/dom.mjs';
import { checkComponents } from './plan-lenses.mjs';
import { openPart } from './plan-compare.mjs';
import { actOf, button, leadMark, nameEl, pairOf, signChip, statusOf } from './plan-part-view.mjs';
import { planItems } from './plan-seat.mjs';
import { sameName } from '../ui/ui-seat.mjs';
import { marksKnown, partsIn, whereWords } from './plan-parts.mjs';
import { checksNote, unlikeBar } from './plan-ui.mjs';

const list = (value) => (Array.isArray(value) ? value : []);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const andList = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

export function whereEl(fx, part, known) {
  const where = whereWords(part, known);
  if (!where) {
    return null;
  }
  return h(
    'span',
    { class: 'uc-on' },
    where.lead,
    ...part.on.flatMap(({ id, title }, i) => [
      i > 0 ? ' · ' : ' ',
      button(`on:${part.name}:${id}`, () => fx.rowTo?.('screens', id), { class: 'uc-link' }, title),
    ]),
    where.older ? h('span', { class: 'uc-older' }, ` ${where.older}`) : null,
  );
}

const wrongWords = (session, name) =>
  checkComponents(list(session.impact?.components).filter((one) => one.name === name)).find(({ ok }) => !ok)?.why ??
  null;

const sinceWords = (session, name) =>
  planItems(session, 'ui').find((one) => one.kind === 'component' && sameName(one.name, name))?.why ?? null;

function rowEl(session, fx, part, known) {
  const st = statusOf(session, fx, part);
  const { screen, mockup, v } = st;
  const since = sinceWords(session, part.name);
  const wrong = [part.odd, wrongWords(session, part.name)].filter(Boolean);
  const open = () => openPart(session, fx, part);
  const pair = pairOf(session, fx, part, st);
  if (v > 0) {
    pair.dataset.open = '';
    pair.addEventListener('click', open);
  }
  return h(
    'li',
    { class: 'uc', 'data-item': `part:${part.name}`, 'data-screen': screen?.id ?? null, 'data-state': st.kind },
    h(
      'header',
      {},
      leadMark(st),
      h('h3', {}, nameEl(part.name)),
      signChip(part),
      h(
        'div',
        { class: 'uc-acts' },
        v > 0 ? button(`compare:${part.name}`, open, { class: 'ghost' }, 'Compare') : null,
        actOf(session, fx, part, st),
      ),
    ),
    h('div', { class: 'uc-say' }, part.say ? h('p', {}, part.say) : null, whereEl(fx, part, known)),
    since ? h('p', { class: 'uc-since' }, `${since}.`) : null,
    ...wrong.map((why) => h('p', { class: 'uc-wrong', role: 'alert' }, why)),
    v > 0 ? unlikeBar(session, fx, screen, mockup, v) : null,
    screen ? checksNote(fx, screen, mockup) : null,
    pair,
  );
}

const silentWords = ({ drawn, marked }) =>
  drawn > 0 && marked === 0
    ? h(
        'p',
        { class: 'uc-silent' },
        'The drawings of the screens do not say which components they use. A screen drawn again says it.',
      )
    : null;

function sameEl(fx, parts, known) {
  if (parts.length === 0) {
    return null;
  }
  const names = parts.map(({ name }) => name);
  return h(
    'details',
    { class: 'uc-same' },
    h(
      'summary',
      {},
      `The plan uses ${plural(parts.length, 'more component')} as ${parts.length === 1 ? 'it is' : 'they are'}: ${andList(names)}`,
    ),
    h(
      'ul',
      {},
      ...parts.map((part) =>
        h('li', {}, nameEl(part.name), h('span', {}, part.say, part.say ? ' ' : '', whereEl(fx, part, known))),
      ),
    ),
  );
}

export function hasParts(session) {
  const { changed, same } = partsIn(session);
  return changed.length + same.length > 0;
}

let wide = false;

export function changesEl(session, fx) {
  const { changed, same } = partsIn(session);
  const known = marksKnown(session);
  const fold = sameEl(fx, same, known);
  if (fold) {
    fold.open = wide;
    fold.addEventListener('toggle', () => {
      wide = fold.open;
    });
  }
  return h(
    'div',
    { class: 'uc-changes' },
    silentWords(known),
    changed.length > 0
      ? h('ol', { class: 'uc-list' }, ...changed.map((part) => rowEl(session, fx, part, known)))
      : h('p', { class: 'uc-none' }, 'No component is new or changed.'),
    fold,
  );
}
