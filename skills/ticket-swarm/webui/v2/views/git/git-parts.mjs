import { emptyBox, h, icon } from '../../shell/dom.mjs';
import { logoIn } from './git-logos.mjs';

const MINUTE = 60e3;
const HOUR = 60;
const DAY = 24 * HOUR;
const GB = 1000;

export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
export const base = (path) => path.split('/').at(-1) || path;
export const dir = (path) => path.split('/').slice(0, -1).join('/');
export const short = (sha) => String(sha ?? '').slice(0, 7);
export const daysAgo = (ms) => (Date.now() - ms) / MINUTE / DAY;

export function ago(ms) {
  const t = Math.max(0, (Date.now() - ms) / MINUTE);
  if (t < 1) {
    return 'now';
  }
  if (t < HOUR) {
    return `${Math.floor(t)} min`;
  }
  return t < DAY ? `${Math.round(t / HOUR)} h` : `${Math.round(t / DAY)} d`;
}

export const agoWords = (ms) => (ago(ms) === 'now' ? 'just now' : `${ago(ms)} ago`);

export function sizeWords(mb) {
  if (mb >= GB) {
    return `${(mb / GB).toFixed(1)} GB`;
  }
  return mb > 0 && mb < 1 ? 'under 1 MB' : `${Math.round(mb)} MB`;
}

export function btn(
  act,
  arg,
  label,
  { cls = '', mark = null, title = null, off = false, why = '', props = {}, end = null } = {},
) {
  return h(
    'button',
    {
      type: 'button',
      class: cls || null,
      'data-act': act,
      'data-arg': arg ?? '',
      title: (off ? why : title) || null,
      'aria-disabled': off ? 'true' : null,
      ...props,
    },
    mark ? icon(mark) : null,
    ...[label].flat(),
    end,
  );
}

export const small = (act, arg, mark, title, more = {}) =>
  btn(act, arg, [], {
    ...more,
    cls: `ghost g-small ${more.cls ?? ''}`.trim(),
    mark,
    title,
    props: { 'aria-label': title, ...more.props },
  });

export const toned = (tone, mark, ...words) => h('span', { class: `c-${tone}` }, mark ? icon(mark) : null, ...words);

const LOSS = {
  safe: ['green', 'Loses nothing', 'pass'],
  kept: ['amber', 'A copy is kept for 30 days', 'clock'],
  lost: ['red', 'Cannot be undone', 'need'],
};
export const lossTone = (level) => LOSS[level][0];
export const loss = (level, words) =>
  h('span', { class: 'chip', 'data-tone': LOSS[level][0] }, icon(LOSS[level][2]), words ?? LOSS[level][1]);

export const STATE = {
  staged: { word: 'Staged', mark: 'staged', paint: 'staged' },
  part: { word: 'Part staged', mark: 'half', paint: 'staged' },
  changed: { word: 'Changed', mark: 'pencil', paint: '' },
  added: { word: 'New', mark: 'plus', paint: 'new' },
  gone: { word: 'Deleted', mark: 'less', paint: 'gone' },
  renamed: { word: 'Renamed', mark: 'enter', paint: '' },
  clash: { word: 'Conflict', mark: 'clash', paint: 'clash' },
  moved: { word: 'Submodule moved', mark: 'package', paint: 'b' },
  a: { word: 'Only on the first', mark: 'sideA', paint: 'staged' },
  b: { word: 'Only on the second', mark: 'sideB', paint: 'b' },
  both: { word: 'On both sides', mark: 'both', paint: 'clash' },
};

const PLAIN = { M: 'changed', U: 'added', A: 'added', D: 'gone', S: 'moved', R: 'renamed', C: 'clash' };
export const plainState = (x) => PLAIN[x.s] ?? 'changed';

export function stateOf(x) {
  if (x.s === 'C' || !x.staged) {
    return plainState(x);
  }
  return x.work ? 'part' : 'staged';
}

export const stateIcon = (state) => h('i', { class: 'g-st', 'data-st': state }, icon(STATE[state].mark));

const LETTERS = {
  M: 'Changed',
  D: 'Deleted',
  A: 'Added',
  U: 'New: git does not know this file yet',
  C: 'Conflict',
  S: 'Submodule moved',
  R: 'Renamed',
};
export const letter = (s) =>
  h(
    'span',
    { class: 'g-st', 'data-st': PLAIN[s] ?? 'changed', title: LETTERS[s], role: 'img', 'aria-label': LETTERS[s] },
    icon(STATE[PLAIN[s] ?? 'changed'].mark),
  );

export const nums = ({ add, del }) =>
  h(
    'span',
    { class: 'g-nums' },
    add ? h('i', { class: 'c-green' }, `+${add}`) : null,
    del ? h('i', { class: 'c-red' }, `−${del}`) : null,
  );

export function logoFor(path) {
  const found = logoIn(path);
  return found
    ? h('img', { class: 'g-ft', src: found.src, alt: found.name })
    : icon(path.endsWith('/') ? 'folder' : 'file');
}

export const seg = (label, act, now, ...choices) =>
  h(
    'span',
    { class: 'g-seg', role: 'group', 'aria-label': label },
    ...choices.map(([arg, words, mark]) =>
      btn(act, arg, words, { mark, props: { 'aria-pressed': String(now === arg) } }),
    ),
  );

export const empty = (...said) => emptyBox('g-empty', ...said);

export const fileList = (files) =>
  h(
    'ul',
    { class: 'g-dfiles' },
    ...files.slice(0, 6).map((x) => h('li', {}, letter(x.s), h('span', {}, base(x.path)), h('small', {}, dir(x.path)))),
    files.length > 6 ? h('li', {}, h('small', {}, `and ${files.length - 6} more`)) : null,
  );

export const commitList = (commits) =>
  h(
    'ul',
    { class: 'g-dfiles' },
    ...commits.slice(0, 5).map((c) => h('li', {}, h('code', {}, short(c.sha)), h('span', {}, c.msg))),
    commits.length > 5 ? h('li', {}, h('small', {}, `and ${commits.length - 5} more`)) : null,
  );
