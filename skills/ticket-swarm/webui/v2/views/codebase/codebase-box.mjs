import { reliesOf } from './codebase-calm.mjs';
import { hashOf, interfaceSentence } from './codebase-focus.mjs';
import { NO_PANEL, hashWith, plural, sizeLine } from './codebase-head.mjs';
import { filesIn, healthShares, modularSentence, qualityBar, securitySentence } from './codebase-lens.mjs';
import { numbersList, offerRow, panelOf, sectionRow } from './codebase-panel.mjs';
import { reviewSection } from './codebase-review.mjs';
import { slug } from '../health/docs.mjs';
import { boxHead, foldOf } from '../../shell/canvas-kit.mjs';
import { h } from '../../shell/dom.mjs';
import { parseHash } from '../../shell/router.mjs';

const FILES = 40;
const WHOLE = 'Whole repo (Esc)';

const say = (...text) => h('p', { class: 'cb-say' }, ...text);

export function healthBar(snapshot, place) {
  const shares = healthShares(filesIn(snapshot, place));
  const states = [
    ['green', 'Healthy'],
    ['amber', 'Some debt'],
    ['red', 'Needs work'],
  ];
  const label = states
    .map(([tint, word]) => `${word} ${Math.round((100 * shares[tint]) / (shares.lines || 1))}%`)
    .join(', ');
  return h(
    'div',
    { class: 'cb-health', role: 'img', 'aria-label': label, title: label },
    ...states.map(([tint]) => h('i', { 'data-state': tint, style: `flex:${shares[tint]} 0 0` })),
  );
}

export function wholeItems({ snapshot, world, lens, quality, measured, list }) {
  const debt = lens === 'quality' ? qualityBar(snapshot, null) : null;
  const sentence = lens === 'security' ? securitySentence(snapshot) : modularSentence(snapshot);
  return [
    boxHead('To look at', { mark: 'need', href: hashWith({ look: null }), off: 'Close' }),
    ...(debt
      ? [quality, healthBar(snapshot, null), say(measured ? debt.work : `${debt.issues} ${debt.work}`)]
      : [say(sentence)]),
    list,
    h('p', { class: 'cb-size' }, sizeLine(world)),
  ].filter(Boolean);
}

const toPart = (name) => hashOf({ part: name }, { ...parseHash(location.hash).query, ...NO_PANEL });

const linkRow = (href, name, note, title = null) =>
  h('li', {}, h('a', { href, title }, name), note ? h('small', {}, note) : null);

const tieRow = ({ name, uses, around }) =>
  linkRow(toPart(name), name, around > 0 ? `${plural(uses, 'use')}, ${around} around` : plural(uses, 'use'));

const fileRow = (file) =>
  linkRow(
    hashWith({ ...NO_PANEL, file: file.path }),
    file.path.split('/').at(-1),
    plural(file.lines, 'line'),
    file.path,
  );

export function rowsOf(rows, more = 0) {
  if (rows.length === 0) {
    return [];
  }
  return [h('ul', { class: 'cb-ties-of' }, ...rows, more > 0 ? h('li', {}, h('small', {}, `and ${more} more`)) : null)];
}

function termRows(snapshot, names) {
  const meaning = new Map((snapshot.terms ?? []).map((one) => [one.term, one.meaning]));
  return (names ?? []).map((term) =>
    h(
      'li',
      { class: 'cb-term' },
      h('a', { href: `#health/docs/glossary/${slug(term)}` }, term),
      ` ${meaning.get(term) ?? ''}`,
    ),
  );
}

function partFolds(state, { snapshot, place, panel }) {
  const ties = reliesOf(snapshot, place.part);
  const areas = (snapshot.areas ?? []).filter((one) => one.part === place.part && one.name !== place.part);
  return [
    foldOf(
      state,
      { id: 'offers', mark: 'leave', title: 'Offers to other parts', count: panel.offers.length },
      ...rowsOf(panel.offers.map(offerRow)),
    ),
    foldOf(
      state,
      { id: 'by', mark: 'enter', title: 'Who relies on it', count: ties.by.length },
      ...rowsOf(ties.by.map(tieRow)),
    ),
    foldOf(
      state,
      { id: 'on', mark: 'stories', title: 'What it relies on', count: ties.on.length },
      ...rowsOf(ties.on.map(tieRow)),
    ),
    foldOf(
      state,
      { id: 'areas', mark: 'folder', title: 'Areas', count: areas.length },
      ...rowsOf(
        areas.map((area) =>
          linkRow(hashOf({ part: area.part, area: area.name }, parseHash(location.hash).query), area.name),
        ),
      ),
    ),
  ];
}

export function placeItems(state, { snapshot, place, lens, count, list }) {
  const debt = lens === 'quality' ? qualityBar(snapshot, place) : null;
  const panel = panelOf(snapshot, { part: place.part });
  const facts = place.area
    ? (snapshot.areas ?? []).find((one) => one.part === place.part && one.name === place.area)
    : (snapshot.parts ?? []).find((one) => one.name === place.part);
  const files = filesIn(snapshot, place);
  const { query } = parseHash(location.hash);
  const terms = termRows(snapshot, facts?.terms);
  const sections = panel?.sections ?? null;
  const issues = (panel?.issues ?? []).filter((issue) => files.some((file) => issue.startsWith(`${file.path}: `)));
  return [
    boxHead(place.area ?? place.part, {
      tag: place.area ? 'area' : 'part',
      href: hashOf(null, { ...query, ...NO_PANEL }),
      off: WHOLE,
    }),
    place.area
      ? h('a', { class: 'cb-up', href: hashOf({ part: place.part }, { ...query, ...NO_PANEL }) }, `‹ ${place.part}`)
      : null,
    say(facts?.purpose ?? panel?.text ?? ''),
    debt || !place.area
      ? say(h('strong', {}, debt ? `${debt.issues} ${debt.work}` : interfaceSentence(snapshot, place.part)))
      : null,
    debt ? healthBar(snapshot, place) : null,
    foldOf(state, { id: 'look', mark: 'need', title: 'To look at', ...count }, list),
    panel && !place.area
      ? foldOf(
          state,
          { id: 'numbers', mark: 'gauge', title: 'Numbers', count: panel.numbers.length },
          numbersList(panel),
        )
      : null,
    ...(place.area || !panel || sections ? [] : partFolds(state, { snapshot, place, panel })),
    ...(sections ?? []).map((one, at) =>
      foldOf(
        state,
        { id: `section-${at}`, mark: 'folder', title: one.title, count: one.rows.length },
        ...rowsOf(one.rows.map(sectionRow)),
      ),
    ),
    foldOf(
      state,
      { id: 'files', mark: 'file', title: 'Files', count: files.length },
      ...rowsOf(files.slice(0, FILES).map(fileRow), files.length - FILES),
    ),
    issues.length > 0
      ? foldOf(
          state,
          { id: 'issues', mark: 'quality', title: 'Issues', count: issues.length },
          ...rowsOf(
            issues.slice(0, FILES).map((issue) => h('li', {}, issue)),
            issues.length - FILES,
          ),
        )
      : null,
    foldOf(state, { id: 'terms', mark: 'question', title: 'Glossary', count: terms.length }, ...rowsOf(terms)),
    sections
      ? null
      : foldOf(
          state,
          { id: 'review', mark: 'eye', title: 'Agent review' },
          reviewSection({ ...place, branch: snapshot.branch ?? null }),
        ),
    panel?.plan
      ? h('p', { class: 'cb-plan' }, h('a', { class: 'button cb-fix', href: panel.plan }, 'Plan a fix'))
      : null,
  ].filter(Boolean);
}
