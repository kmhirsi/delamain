import { diffRows, rowEl } from '../../shell/code-block.mjs';
import { h, icon } from '../../shell/dom.mjs';
import { langOfFile, lines } from '../../shell/hl.mjs';
import { base, btn, seg, small } from './git-parts.mjs';
import { S, UI, phone, place, work } from './git-state.mjs';

const AROUND = 3;
const FOLD = AROUND * 2 + 2;
const spansOf = (text, lang) => lines(text, lang)[0] ?? [];

const figure = (head, ...rows) => h('figure', { class: 'kb' }, head, ...rows);
const cellOf = (row, lang) => {
  if (!row) {
    return h('div', { class: 'cl g-none' });
  }
  const el = rowEl(spansOf(row.text, lang), { n: row.n });
  if (row.sign !== ' ') {
    el.dataset.d = row.sign;
  }
  return el;
};

function sidesOf(hunk) {
  const pairs = [];
  let [o, n] = [hunk.o, hunk.n];
  let gone = [];
  let made = [];
  const flush = () => {
    for (let at = 0; at < Math.max(gone.length, made.length); at += 1) {
      pairs.push([gone[at], made[at]]);
    }
    [gone, made] = [[], []];
  };
  for (const line of hunk.lines) {
    const [sign, text] = [line[0], line.slice(1)];
    if (sign === '-') {
      gone.push({ sign, text, n: o });
      o += 1;
    } else if (sign === '+') {
      made.push({ sign, text, n });
      n += 1;
    } else if (sign === ' ') {
      flush();
      pairs.push([
        { sign, text, n: o },
        { sign, text, n },
      ]);
      o += 1;
      n += 1;
    }
  }
  flush();
  return pairs;
}

export function hunkBox(hunk, path, acts = []) {
  const lang = langOfFile(path);
  const last = hunk.n + hunk.lines.filter((line) => !['-', '\\'].includes(line[0])).length - 1;
  const words = hunk.n ? `Lines ${hunk.n} to ${Math.max(hunk.n, last)}` : 'Whole file deleted';
  const head = h('figcaption', { class: 'kb-head g-hunk-head' }, h('span', { class: 'kb-lang' }, words), ...acts);
  return UI.split && !phone()
    ? figure(
        head,
        h('div', { class: 'g-split' }, ...sidesOf(hunk).flatMap(([a, b]) => [cellOf(a, lang), cellOf(b, lang)])),
      )
    : figure(head, h('div', { class: 'kb-rows' }, ...diffRows([{ new: hunk.n, lines: hunk.lines }], lang)));
}

export const bigNote = (x) =>
  h(
    'p',
    { class: 'g-dim' },
    x.s === 'S'
      ? 'The commit that this submodule stands on changed.'
      : 'This file is too big to show here, or it is not text.',
  );

export const splitButtons = () =>
  phone() ? null : seg('Show the diff', 'split', UI.split ? '1' : '', ['', 'One column'], ['1', 'Side by side']);

const rowsOf = (list, lang, side = null) =>
  list.map((text) => {
    const el = rowEl(spansOf(text, lang));
    if (side) {
      el.dataset.side = side;
    }
    return el;
  });

function sameRows(list, lang) {
  if (list.length <= FOLD) {
    return rowsOf(list, lang);
  }
  const n = list.length - 2 * AROUND;
  return [
    ...rowsOf(list.slice(0, AROUND), lang),
    h('div', { class: 'cl cl-gap' }, h('span', { class: 'cl-t' }, `⋯ ${n} lines that are the same`)),
    ...rowsOf(list.slice(-AROUND), lang),
  ];
}

const picksOf = (x) => S.settled[`${S.place}:${x.path}:${x.hash}`] ?? [];
export const choicesLeft = (x) =>
  (x.parts ?? []).filter((part) => part.mine).length - picksOf(x).filter(Boolean).length;
export const chosen = (x) => picksOf(x);
export function pickSide(x, at, how) {
  const key = `${S.place}:${x.path}:${x.hash}`;
  const all = [...(S.settled[key] ?? [])];
  all[at] = how || null;
  S.settled[key] = all;
}

const DONE = { mine: 'Yours stays', theirs: 'Theirs stays', both: 'Both stay' };

function choice(part, at, x, lang) {
  const now = picksOf(x)[at];
  const rows = (list, side) => h('div', { class: 'kb-rows g-pick-rows' }, ...rowsOf(list, lang, side));
  if (now) {
    const got = { mine: part.mine, theirs: part.theirs, both: [...part.mine, ...part.theirs] }[now];
    return h(
      'div',
      { class: 'g-pick' },
      h('header', {}, h('b', { class: 'c-green' }, DONE[now]), btn('pick', `${at}|`, 'Choose again', { cls: 'ghost' })),
      rows(got, 'done'),
    );
  }
  return h(
    'div',
    { class: 'g-pick' },
    h('header', {}, h('b', {}, `Yours, ${place()?.branch ?? 'this commit'}`), btn('pick', `${at}|mine`, 'Keep yours')),
    rows(part.mine, 'mine'),
    h(
      'header',
      {},
      h('b', {}, `Theirs, ${work().merge?.from ?? 'the other side'}`),
      btn('pick', `${at}|theirs`, 'Keep theirs'),
    ),
    rows(part.theirs, 'theirs'),
    h('footer', {}, btn('pick', `${at}|both`, 'Keep both, yours first', { cls: 'ghost' })),
  );
}

export function conflictBody(x) {
  if (x.whole) {
    return h(
      'div',
      { class: 'g-whole' },
      h('p', {}, icon('clash'), `Choose the whole file: ${x.whole}.`),
      h(
        'div',
        { class: 'g-fb-acts' },
        btn('settleWhole', `mine|${x.path}`, 'Take yours', { mark: 'sideA' }),
        btn('settleWhole', `theirs|${x.path}`, 'Take theirs', { mark: 'sideB' }),
      ),
    );
  }
  const lang = langOfFile(x.path);
  let at = -1;
  return h(
    'figure',
    { class: 'kb' },
    ...x.parts.flatMap((part) => {
      if (part.same) {
        return [h('div', { class: 'kb-rows' }, ...sameRows(part.same, lang))];
      }
      at += 1;
      return [choice(part, at, x, lang)];
    }),
  );
}

export function hunkActs(x, hunk, off) {
  const mark = hunk.st ? [h('span', { class: 'g-fb-st c-blue' }, icon('staged'), 'Staged')] : [];
  if (off || hunk.whole || x.s === 'R') {
    return mark;
  }
  const arg = `${hunk.id}|${x.path}`;
  return hunk.st
    ? [...mark, small('unstageHunk', arg, 'less', 'Unstage this block')]
    : [
        small('discardHunk', arg, 'undo', `Discard this block of ${base(x.path)}. A copy is kept`),
        btn('stageHunk', arg, 'Stage block', { mark: 'plus' }),
      ];
}
