import { h, icon } from '../../shell/dom.mjs';
import { bigNote, choicesLeft, conflictBody, hunkActs, hunkBox, splitButtons } from './git-diff.mjs';
import { base, btn, dir, logoFor, many, nums, small, stateIcon } from './git-parts.mjs';
import { S, locked, place } from './git-state.mjs';

const SHOWN = 40;

function stepper(all, one) {
  return all.length > 1
    ? h(
        'span',
        { class: 'g-fb-step' },
        small('stepFile', '-1', 'back', 'Previous file (P)'),
        h('span', {}, `${all.indexOf(one) + 1} of ${all.length}`),
        small('stepFile', '1', 'next', 'Next file (N)'),
      )
    : null;
}

function headOf(model, one, acts) {
  const words =
    one.state === 'clash' && !one.x.whole
      ? `, ${choicesLeft(one.x) || 'no'} ${choicesLeft(one.x) === 1 ? 'choice' : 'choices'} left`
      : '';
  return h(
    'header',
    { class: 'g-fb-head' },
    h(
      'div',
      { class: 'g-fb-name' },
      stateIcon(one.state),
      logoFor(one.path),
      h('strong', {}, base(one.path)),
      one.state === 'clash' ? null : nums(one),
      stepper(model.files, one),
      small('closeBox', '', 'close', 'Close (Esc)'),
    ),
    h(
      'span',
      { class: 'g-fb-dir', title: one.path },
      `${one.x.from ? `was ${one.x.from}` : dir(one.path) || 'Top folder'}${words}`,
    ),
    acts.length > 0 ? h('div', { class: 'g-fb-acts' }, ...acts) : null,
  );
}

function workActs({ x }) {
  const fresh = x.s === 'U';
  return [
    x.work ? btn('stage', x.path, x.staged ? 'Stage the rest' : 'Stage file', { cls: 'primary', mark: 'plus' }) : null,
    x.staged ? btn('unstage', x.path, 'Unstage file', { mark: 'less' }) : null,
    x.work && x.s !== 'S'
      ? btn('discard', x.path, fresh ? 'Delete file' : 'Discard', {
          cls: 'ghost',
          mark: fresh ? 'trash' : 'undo',
          title: 'Asks first, and keeps a copy',
        })
      : null,
  ];
}

const hunksOf = (x, acts = () => []) =>
  x.hunks.length === 0
    ? [bigNote(x)]
    : [
        ...x.hunks.slice(0, SHOWN).map((hunk) => hunkBox(hunk, x.path, acts(hunk))),
        x.hunks.length > SHOWN ? h('p', { class: 'g-dim' }, `and ${many(x.hunks.length - SHOWN, 'more block')}`) : null,
      ];

const sideOf = (name, x, tone) =>
  x
    ? [
        h('p', { class: 'g-fb-side', 'data-tone': tone }, icon(tone === 'a' ? 'sideA' : 'sideB'), h('b', {}, name)),
        ...hunksOf(x),
      ]
    : [];

export function fileBox(model) {
  const one = model.files.find((x) => x.path === S.box);
  if (!one) {
    return null;
  }
  const off = locked(place());
  let acts = [];
  let body = [];
  if (one.state === 'clash' && model.mode === 'changes') {
    const left = choicesLeft(one.x);
    acts =
      off || one.x.whole
        ? []
        : [
            btn('settle', one.path, 'Mark as settled', {
              cls: 'primary',
              off: left > 0,
              why: 'Choose every block first',
            }),
          ];
    body = [conflictBody(one.x)];
  } else if (model.mode === 'compare') {
    body = [
      one.state === 'both'
        ? h(
            'p',
            { class: 'g-fb-note' },
            icon('both'),
            model.one.clash.includes(one.path)
              ? 'Both branches changed the same lines since they parted. A merge will ask you.'
              : 'Both branches changed this file since they parted, on different lines.',
          )
        : null,
      ...sideOf(S.cmp.a, one.left, 'a'),
      ...sideOf(S.cmp.b, one.right, 'b'),
    ];
  } else if (model.mode === 'changes') {
    acts = off ? [] : workActs(one);
    body = hunksOf(one.x, (hunk) => hunkActs(one.x, hunk, off || one.x.hunks.length < 2));
  } else {
    body = hunksOf(one.x);
  }
  const all = [...acts, one.state === 'clash' ? null : splitButtons()].filter(Boolean);
  return h(
    'section',
    { class: 'g-fb', 'aria-label': `Changes of ${base(one.path)}` },
    headOf(model, one, all),
    h('div', { class: 'g-diff', 'data-scroll': `box:${one.path}`, tabindex: '0' }, ...body),
  );
}
