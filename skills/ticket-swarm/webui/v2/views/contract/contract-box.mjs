import { h } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';

const SIGNS = { new: ['+', 'green', 'New'], add: ['+', 'green', 'New'], extend: ['+', 'blue', 'Extended'] };
const USED = ['=', 'blue', 'Used as it is'];
const GONE = ['−', 'red', 'Removed'];
const EDITED = ['~', 'amber', 'Changed'];

export const STATES = {
  waiting: ['todo', 'Not built yet'],
  respected: ['done', 'As agreed'],
  missing: ['failed', 'Agreed, but not there'],
  off: ['needs', 'Built, but not as agreed'],
  extra: ['needs', 'Changed without being agreed'],
  unknown: ['skipped', 'Not checked by code'],
};

export function signOf(change) {
  if (change === 'remove') {
    return GONE;
  }
  return ['use', 'reused'].includes(change) ? USED : (SIGNS[change] ?? EDITED);
}

const markOf = ({ state, bad }) => {
  if (bad) {
    return stateMark('failed', bad);
  }
  return state ? stateMark(...STATES[state]) : stateMark('todo', 'Planned');
};

const groupsOf = (items) => [...Map.groupBy(items, ({ state, group }) => (state === 'extra' ? 'Not agreed' : group))];

export function countOf(items) {
  const n = (...states) => items.filter(({ state }) => states.includes(state)).length;
  const agreed = items.filter(({ state }) => state !== 'extra');
  if (agreed.every(({ state }) => !state)) {
    return { tone: null, words: agreed.length === 1 ? '1 change' : `${agreed.length} changes` };
  }
  const wrong = [
    [n('missing'), 'missing'],
    [n('off'), 'off'],
    [n('extra'), 'not agreed'],
  ].filter(([many]) => many > 0);
  if (wrong.length > 0) {
    const tone = n('missing', 'off') > 0 ? 'red' : 'amber';
    return { tone, words: wrong.map(([many, word]) => `${many} ${word}`).join(' · ') };
  }
  if (n('waiting') > 0) {
    return { tone: null, words: `${n('respected')} of ${agreed.length} built` };
  }
  return n('unknown') > 0
    ? { tone: null, words: `${n('unknown')} not checked` }
    : { tone: 'green', words: 'As agreed' };
}

const plain = (text) => (text ?? '').trim().replace(/\.$/u, '').toLowerCase();
const sameWords = (a, b) => plain(a) === plain(b);

function rowOf(one, held, pick) {
  const [sign, tone, word] = signOf(one.change);
  const says = one.bad ?? one.why ?? one.say;
  const more = [one.title, one.note].filter(
    (text) => text && ![one.name, says].some((shown) => sameWords(text, shown)),
  );
  const row = h(
    'button',
    {
      type: 'button',
      title: [one.title ?? one.name, one.note].filter(Boolean).join('\n'),
      'data-key': one.key,
      'data-state': one.bad ? 'bad' : one.state,
      'aria-pressed': String(held.at === one.key),
    },
    markOf(one),
    h(
      'span',
      {},
      h('b', {}, one.name),
      says ? h('small', {}, says) : null,
      ...more.map((text) => h('small', { class: 'ct-more' }, text)),
    ),
    h('i', { 'data-tone': tone, title: word }, sign),
  );
  row.addEventListener('click', () => pick(held.at === one.key ? null : one));
  return h('li', {}, row);
}

export function contractBox({ title, lead = null, items, held, pick, top = [], foot = [], empty = null }) {
  const { tone, words } = countOf(items);
  const list = h('div', { class: 'ct-list' });
  const choose = (one) => {
    held.at = one?.key ?? null;
    for (const row of list.querySelectorAll('[data-key]')) {
      row.setAttribute('aria-pressed', String(row.dataset.key === held.at));
    }
    list.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' });
    pick(one);
  };
  list.append(
    ...groupsOf(items).map(([name, own]) =>
      h(
        'section',
        { 'aria-label': name },
        h('h3', {}, name),
        h('ul', {}, ...own.map((one) => rowOf(one, held, choose))),
      ),
    ),
  );
  const el = h(
    'aside',
    { class: 'ct-box kit-float', 'aria-label': 'What was agreed' },
    h('header', {}, h('b', {}, title), items.length > 0 ? h('small', { 'data-tone': tone }, words) : null),
    ...top.filter(Boolean),
    lead ? h('p', {}, lead) : null,
    items.length > 0 ? list : h('p', {}, empty ?? 'The contract names nothing here.'),
    ...foot.filter(Boolean),
  );
  const hit = (at) => {
    const found = items.find((one) => one.key === at || one.at.includes(at)) ?? null;
    choose(found?.key === held.at ? null : found);
    return found;
  };
  return { el, choose, hit };
}
