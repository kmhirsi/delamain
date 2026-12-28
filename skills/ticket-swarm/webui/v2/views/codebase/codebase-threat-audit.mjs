import { act, placeButton, refusalOf, wordsForm } from './codebase-threat-kit.mjs';
import { baseName, holesOf } from './codebase-threats.mjs';
import { plural } from './codebase-head.mjs';
import { holeSeed } from './codebase-threat-prompt.mjs';
import { foldOf } from '../../shell/canvas-kit.mjs';
import { h } from '../../shell/dom.mjs';

const TONES = { high: 'red', medium: 'amber', low: null };
const STATES = { accepted: 'Accepted', dismissed: 'Dismissed' };

const chip = (words, tone) => h('span', { class: 'chip', 'data-tone': tone }, words);
const line = (title, text) => h('p', {}, h('b', {}, `${title} `), text);

function holeActs(threat, hole, opts) {
  const { onFinding, ask, asking, pending } = opts;
  const settle = (what, words) =>
    act(words, () => onFinding(what, threat.id, hole.id), { disabled: pending, 'data-act': `${what}-finding` });
  if (hole.state !== 'open') {
    return h('div', { class: 'th-acts' }, settle('reopen', 'Reopen'));
  }
  if (asking?.id === hole.id) {
    return wordsForm(
      { asks: 'Why can you live with it? One sentence.', sends: 'Accept it', data: 'accept-finding' },
      opts,
      (reason) => onFinding('accept', threat.id, hole.id, reason),
    );
  }
  return h(
    'div',
    { class: 'th-acts' },
    h(
      'a',
      {
        class: 'button primary',
        href: `#plan?${new URLSearchParams(holeSeed(threat, hole))}`,
        'data-act': 'plan-finding',
      },
      'Plan a fix',
    ),
    act('Accept', () => ask(hole.id), { 'data-act': 'ask-finding' }),
    settle('dismiss', 'Dismiss'),
  );
}

function holeRow(threat, hole, opts) {
  const { open, opened, unfold } = opts;
  const on = opened === hole.id;
  const row = act(h('span', {}, hole.title), () => unfold(on ? null : hole.id), {
    class: 'th-row',
    'aria-expanded': String(on),
    'data-finding': hole.id,
    'data-keep': `finding-${hole.id}`,
  });
  row.append(hole.state === 'open' ? chip(hole.severity, TONES[hole.severity]) : chip(STATES[hole.state], null));
  return h(
    'li',
    {},
    row,
    on
      ? h(
          'div',
          { class: 'th-hole' },
          hole.problem ? h('p', { class: 'th-problem' }, hole.problem) : h('p', {}, placeButton(hole, open)),
          line('Attack.', hole.attack),
          line('Guard.', hole.guard),
          hole.reason ? line('Why it stays.', hole.reason) : null,
          hole.before ? h('p', { class: 'th-dropped' }, `You had ${hole.before} one on this line before.`) : null,
          holeActs(threat, hole, opts),
          refusalOf(hole.id, opts),
        )
      : null,
  );
}

export const holeList = (threat, holes, opts) =>
  h('ul', { class: 'th-holes' }, ...holes.map((one) => holeRow(threat, one, opts)));

function staleLine({ changed }) {
  if (changed.length === 0) {
    return null;
  }
  const [first, ...rest] = changed;
  const more = rest.length > 0 ? ` and ${plural(rest.length, 'more file')}` : '';
  return h('p', { class: 'th-dropped' }, `Out of date: ${baseName(first)}${more} changed since. Audit again.`);
}

const wordRows = (words) => h('ul', { class: 'th-said' }, ...words.map((one) => h('li', {}, one)));

function auditFolds(threat, { folds, ...opts }) {
  const { read, held, dropped, findings } = threat.audit;
  const settled = findings.filter((one) => one.state !== 'open');
  const gone = findings.filter((one) => one.state === 'open' && one.problem);
  const part = (id, mark, title, count, rows) =>
    count > 0 ? foldOf(folds, { id: `${id}-${threat.id}`, mark, title, count }, rows) : null;
  return [
    part('gone', 'need', 'Their line changed', gone.length, holeList(threat, gone, opts)),
    part('settled', 'check', 'You decided', settled.length, holeList(threat, settled, opts)),
    part('held', 'security', 'It says these guards hold', held.length, wordRows(held)),
    part(
      'left-out',
      'skip',
      'Left out: not in the code',
      dropped.length,
      wordRows(dropped.map((one) => `${one.title}: ${one.why}`)),
    ),
    part(
      'read',
      'file',
      'Files it says it read',
      read.length,
      h('ul', { class: 'th-said' }, ...read.map((file) => h('li', {}, placeButton({ file, line: null }, opts.open)))),
    ),
  ];
}

const isAttack = (one) => one.from === 'attack';

export function auditItems(threat, opts) {
  const { audit, attack = null } = threat;
  if (!audit) {
    return [];
  }
  const holes = holesOf(threat).filter((one) => !(attack?.state === 'broken' && isAttack(one)));
  const folds = auditFolds(threat, opts).filter(Boolean);
  const own = audit.at !== null || holes.length > 0;
  if (!own) {
    return folds;
  }
  const by = audit.at !== null ? 'An audit' : 'An attack';
  const words =
    holes.length > 0
      ? `${by} found ${plural(holes.length, 'hole')}`
      : audit.found === 0
        ? 'Nothing found'
        : 'Nothing left to decide';
  return [
    h(
      'div',
      { class: 'th-audit', 'data-found': String(holes.length) },
      h('h4', {}, words, audit.at ? h('small', {}, `${audit.at}, ${plural(audit.read.length, 'file')} read`) : null),
      holes.length === 0
        ? h('p', { class: 'cb-say' }, 'That is no proof that it is safe.')
        : holes.every(isAttack)
          ? null
          : h('p', { class: 'cb-say' }, 'From an agent. Nobody checked it yet.'),
      staleLine(audit),
      holes.length > 0 ? holeList(threat, holes, opts) : null,
      ...folds,
    ),
  ];
}
