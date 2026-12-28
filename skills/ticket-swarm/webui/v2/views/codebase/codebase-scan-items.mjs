import { act, refusalOf } from './codebase-threat-kit.mjs';
import { baseName } from './codebase-threats.mjs';
import { plural } from './codebase-head.mjs';
import { leakSeed, packageKey, packageSeed } from './codebase-scans.mjs';
import { copyButton } from '../../shell/code-block.mjs';
import { h } from '../../shell/dom.mjs';

const TONES = { critical: 'red', high: 'red', medium: 'amber' };
const NO_PROOF = 'That is no proof that it is safe.';

const say = (...text) => h('p', { class: 'cb-say' }, ...text);
const late = (...text) => h('p', { class: 'th-dropped' }, ...text);
const chip = (words, tone) => h('span', { class: 'chip', 'data-tone': tone }, words);

const planLink = (seed) =>
  h(
    'div',
    { class: 'th-acts' },
    h(
      'a',
      { class: 'button primary', href: `#plan?${new URLSearchParams(seed)}`, 'data-act': 'plan-scan' },
      'Plan a fix',
    ),
  );

function foundRow({ id, title, mark, tone }, { opened, unfold }, ...more) {
  const on = opened === id;
  const row = act(h('span', {}, title), () => unfold(on ? null : id), {
    class: 'th-row',
    'aria-expanded': String(on),
    'data-found': id,
    'data-keep': `scan-${id}`,
  });
  row.append(chip(mark, tone));
  return h('li', {}, row, on ? h('div', { class: 'th-hole' }, ...more) : null);
}

const holeLine = ({ id, cve, severity, summary, fixed }) =>
  h(
    'p',
    {},
    h(
      'a',
      { href: `https://osv.dev/vulnerability/${encodeURIComponent(id)}`, target: '_blank', rel: 'noreferrer' },
      cve ?? id,
    ),
    ` ${severity === 'unknown' ? 'not rated' : severity}. ${summary}. ${fixed ? `Fixed in ${fixed}.` : 'No fix yet.'}`,
  );

const packageRow = (one, opts) =>
  foundRow(
    {
      id: packageKey(one),
      title: `${one.name} ${one.version}`,
      mark: plural(one.holes.length, 'hole'),
      tone: TONES[one.holes[0].severity] ?? null,
    },
    opts,
    say(
      `In ${one.file}${one.dev ? ', for development only' : ''}. ${one.fixed ? `${one.fixed} fixes all.` : 'No version fixes all.'}`,
    ),
    ...one.holes.map(holeLine),
    planLink(packageSeed(one)),
  );

const leakId = ({ rule, file, line, commit }) => `leak:${rule}:${file}:${line}:${commit}`;

const leakRow = (one, opts) =>
  foundRow(
    {
      id: leakId(one),
      title: `${one.rule} in ${baseName(one.file)}:${one.line}`,
      mark: one.now ? 'in the code' : 'in an old commit',
      tone: one.now ? 'red' : 'amber',
    },
    opts,
    h('p', {}, `${one.file}:${one.line}${one.commit ? `, commit ${one.commit.slice(0, 8)}` : ''}`),
    say('Everyone with a copy of the repo has it. Make it useless first, then take it out. It may be a false alarm.'),
    planLink(leakSeed(one)),
  );

const KINDS = {
  packages: {
    title: 'Known holes in packages',
    press: 'Check the packages',
    list: ({ packages }) => packages,
    row: packageRow,
    found: ({ packages, more }) => `${plural(packages.length + more, 'package')} with known holes.`,
    none: ({ files }) => `Nothing found in ${plural(files.length, 'file')}. ${NO_PROOF}`,
    note: ({ isPrivate }) =>
      isPrivate
        ? 'Private mode: looks only in the offline database on this PC. Nothing is sent.'
        : 'Sends the names and versions of the packages to osv.dev.',
    stale: ({ changed }) => `Out of date: ${changed.map(baseName).join(', ')} changed since.`,
    gaps: ({ skipped, loose = [] }) => [
      skipped > 0 ? `Not read: ${plural(skipped, 'more lock file')}.` : null,
      loose.length > 0 ? `${baseName(loose[0])} is no lock file: the version in use can be another one.` : null,
    ],
  },
  secrets: {
    title: 'Leaked passwords and keys',
    press: 'Look for leaks',
    list: ({ leaks }) => leaks,
    row: leakRow,
    found: ({ leaks, more }) =>
      `${plural(leaks.length + more, 'place')} that ${leaks.length + more === 1 ? 'looks' : 'look'} like a password or a key.`,
    none: () => `Nothing found in the commits. ${NO_PROOF}`,
    note: () => 'Reads every commit, on this PC. The values are never shown or kept.',
    stale: () => 'Out of date: there are new commits.',
    gaps: ({ shallow }) => [shallow ? 'This copy has only the newest commits: older ones were not read.' : null],
  },
};

const installLine = (command) => h('p', { class: 'th-install' }, h('code', {}, command), copyButton(command));

function stateRows(kind, one, count) {
  if (one.at === null && !one.problem) {
    return [say('Not checked.')];
  }
  if (one.problem) {
    return [
      h('p', { class: 'th-problem' }, `${count > 0 ? 'Not fully checked' : 'Not checked'}. ${one.problem}`),
      one.install ? installLine(one.install) : null,
      count > 0 ? h('p', {}, kind.found(one)) : null,
    ];
  }
  return [count > 0 ? h('p', {}, kind.found(one)) : say(kind.none(one))];
}

function scanBox(id, one, opts) {
  const kind = KINDS[id];
  const list = kind.list(one);
  const busy = opts.scanning.has(id) || one.running;
  const words = one.at === null ? kind.press : 'Check again';
  return h(
    'div',
    { class: 'th-group th-audit', 'data-scan': id, 'data-found': String(list.length) },
    h('h4', {}, kind.title, one.at ? h('small', {}, `${one.name}, ${one.at}`) : null),
    ...stateRows(kind, one, list.length),
    one.changed.length > 0 ? late(kind.stale(one)) : null,
    ...kind
      .gaps(one)
      .filter(Boolean)
      .map((text) => late(text)),
    (one.settings ?? []).length > 0 ? late(`${baseName(one.settings[0])} of this repo can hide some.`) : null,
    list.length > 0 ? h('ul', { class: 'th-holes' }, ...list.map((row) => kind.row(row, opts))) : null,
    h(
      'div',
      { class: 'th-acts' },
      act(busy ? 'Checking…' : words, () => opts.scan(id), { disabled: busy, 'data-act': `scan-${id}` }),
    ),
    say(kind.note(one)),
    refusalOf(id, opts),
  );
}

export const scanItems = ({ scans }, opts) =>
  scans && !opts.draft ? Object.keys(KINDS).map((id) => scanBox(id, scans[id], opts)) : [];
