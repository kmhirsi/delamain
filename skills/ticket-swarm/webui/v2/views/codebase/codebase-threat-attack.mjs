import { holeList } from './codebase-threat-audit.mjs';
import { act, placeButton, refusalOf } from './codebase-threat-kit.mjs';
import { baseName, holesOf } from './codebase-threats.mjs';
import { plural } from './codebase-head.mjs';
import { foldOf } from '../../shell/canvas-kit.mjs';
import { h } from '../../shell/dom.mjs';

const say = (...words) => h('p', { class: 'cb-say' }, ...words);
const line = (title, words) => h('p', {}, h('b', {}, `${title} `), words);
const number = (value) => value.toLocaleString('en-US');
const triedWords = ({ tries, seconds }) =>
  `${number(tries)} ${tries === 1 ? 'try' : 'tries'} in ${plural(seconds, 'second')}`;

const PHASES = {
  waiting: 'Waiting for another attack to end.',
  real: 'Trying it on a copy of your code.',
  reading: 'It did not hold. An agent reads why.',
  sabotage: 'It held. An agent now breaks the guard, on a copy.',
  removed: 'Trying it with no guard, on a copy.',
  weakened: 'Trying it with a weaker guard, on a copy.',
};

const runButton = (threat, words, { onAttack, pending }, kind = 'run') =>
  act(words, () => onAttack(kind, threat.id, kind === 'allow' ? threat.attack.hash : null), {
    disabled: pending,
    class: kind === 'allow' ? 'primary' : null,
    title: kind === 'run' ? 'Runs the kept attack. It needs an agent only when the guard changed too much.' : null,
    'data-act': `${kind}-attack`,
  });

const STATES = {
  running: ({ phase }) => ({
    title: 'Attacking the guard',
    rows: [say(h('span', { class: 'spinner' }), ` ${PHASES[phase]}`)],
  }),
  held: (attack) => ({
    title: `Attacked: ${triedWords(attack)}, nothing broke`,
    rows: [say('It did get through on a copy with no guard, and on one with a weaker guard.')],
    again: 'Run it again',
  }),
  broken: ({ input, plain }) => ({
    title: 'The attack got through',
    tone: 'red',
    rows: [h('p', {}, 'The smallest input: ', plain ?? h('code', {}, input))],
    again: 'Run it again',
  }),
  weak: ({ without, missed }) => ({
    title: 'The attack is too weak',
    tone: 'amber',
    rows: [
      say(
        without === 'removed'
          ? 'It did not notice that the guard was gone. So it says nothing about the guard.'
          : 'It did not notice a weaker guard. So it says little about the guard.',
      ),
      missed ? line('What was changed.', missed) : null,
    ],
  }),
  unchecked: ({ note }) => ({
    title: 'The attack does not count',
    tone: 'amber',
    rows: [say('Nothing broke, but nobody could show that it would notice a missing guard.'), h('p', {}, note)],
    again: 'Try once more',
  }),
  failed: ({ note }) => ({ title: 'The attack did not run', tone: 'amber', rows: [h('p', {}, note)] }),
  stopped: () => ({
    title: 'The attack was cut off',
    tone: 'amber',
    rows: [say('Delamain closed before it was done.')],
    again: 'Run it',
  }),
  asks: ({ lock, programs, attack }) => ({
    title: programs ? 'The attack wants to start other programs' : 'The attack is ready',
    tone: 'amber',
    rows: [say('An agent wrote it. Nothing has run yet.'), say(lock)],
    program: attack,
    allow: programs ? 'Allow it and run' : 'Run it',
  }),
};

const NAMED = 3;

function changedWords({ changed, at }) {
  const names = changed.map(baseName);
  const more = names.length - NAMED;
  const listed = more > 0 ? [names.slice(0, NAMED).join(', '), `${more} more`] : names;
  return `${listed.join(' and ')} changed since ${at}.`;
}

function staleOf(attack) {
  return {
    title: 'The attack is out of date',
    tone: 'amber',
    rows: [
      h('p', { class: 'th-dropped' }, changedWords(attack)),
      say(
        attack.state === 'held' ? `Before that: ${triedWords(attack)}, nothing broke.` : 'Before that, it got through.',
      ),
    ],
    again: 'Run it again',
  };
}

const COUNTS = new Set(['held', 'broken']);

const toldRows = ({ rule, varies, misses, lock, mends, input, plain, told, file }, open) => [
  plain ? line('The input, exactly.', h('code', {}, input)) : null,
  line('The rule.', rule),
  line('It varies.', varies),
  line('It cannot show.', misses),
  line('The lock.', lock),
  ...mends.map(({ what, broke }) =>
    line(broke ? 'It broke first, and an agent called that a fault of the attack.' : 'Mended.', what),
  ),
  told ? h('pre', { class: 'th-told' }, told) : null,
  file ? h('p', {}, placeButton({ file, line: null }, open)) : null,
];

export function attackItems(threat, opts) {
  const { attack } = threat;
  if (!attack) {
    return [];
  }
  const holes = holesOf(threat).filter((one) => attack.state === 'broken' && one.from === 'attack');
  const isStale = COUNTS.has(attack.state) && attack.changed.length > 0;
  const {
    title,
    tone = null,
    rows,
    again = null,
    allow = null,
    program = null,
  } = isStale ? staleOf(attack) : STATES[attack.state](attack);
  return [
    h(
      'div',
      { class: 'th-audit', 'data-attack': isStale ? 'stale' : attack.state, 'data-tone': tone },
      h('h4', {}, title, h('small', {}, attack.at)),
      ...rows,
      program
        ? foldOf(
            opts.folds,
            { id: `program-${threat.id}`, mark: 'security', title: 'Read the program' },
            h('pre', { class: 'th-told' }, program),
          )
        : null,
      holes.length > 0 ? holeList(threat, holes, opts) : null,
      again || allow
        ? h(
            'div',
            { class: 'th-acts' },
            allow ? runButton(threat, allow, opts, 'allow') : runButton(threat, again, opts),
          )
        : null,
      refusalOf(`attack ${threat.id}`, opts),
      foldOf(
        opts.folds,
        { id: `attack-${threat.id}`, mark: 'security', title: 'Its tries and its limits' },
        toldRows(attack, opts.open),
      ),
    ),
  ];
}
