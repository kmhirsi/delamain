import { h } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';

const MARKS = {
  running: ['progress', null],
  respected: ['done', 'green'],
  loose: ['needs', 'amber'],
  broken: ['failed', 'red'],
};

const IN_PART = ['skipped', null];

const looks = ({ state, counts }) => (state === 'respected' && counts?.unknown > 0 ? IN_PART : MARKS[state]);

export const verdictMark = (verdict) =>
  verdict && looks(verdict) ? stateMark(looks(verdict)[0], verdict.words) : null;

export function verdictEl(verdict) {
  const mark = verdictMark(verdict);
  return mark
    ? h('p', { class: 'ct-verdict', 'data-tone': looks(verdict)[1], role: 'status' }, mark, verdict.words)
    : null;
}

const PARTS = ['code', 'story', 'ui'];

export const worstPart = (items) => {
  const bad = (part) => items[part].filter(({ state }) => ['missing', 'off', 'extra'].includes(state)).length;
  return PARTS.toSorted((a, b) => bad(b) - bad(a))[0];
};
