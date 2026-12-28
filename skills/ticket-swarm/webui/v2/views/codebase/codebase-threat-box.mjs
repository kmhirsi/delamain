import {
  STATES,
  THREAT_DOC,
  baseName,
  countIn,
  countWords,
  isDraft,
  holesOf,
  isDrawn,
  keptThreats,
  openAt,
  threatModelOf,
  threatsOf,
  waysFor,
} from './codebase-threats.mjs';
import { goWith, hashWith, plural } from './codebase-head.mjs';
import { threatDetail } from './codebase-threat-detail.mjs';
import { act, nameOf } from './codebase-threat-kit.mjs';
import { scanItems } from './codebase-scan-items.mjs';
import { askDelamain, draftAsk, updateAsk } from './codebase-threat-prompt.mjs';
import { agentButton } from '../../shell/agent-button.mjs';
import { boxHead, foldOf, segOf } from '../../shell/canvas-kit.mjs';
import { h, icon } from '../../shell/dom.mjs';

const ROWS = 12;
const LINES = 4;
const WAY_MARKS = {
  port: 'plug',
  route: 'globe',
  message: 'feed',
  call: 'enter',
  args: 'terminal',
  file: 'file',
  env: 'control',
  out: 'external',
  login: 'lock',
  shell: 'slash',
  command: 'play',
  eval: 'spark',
  load: 'package',
  sql: 'search',
  html: 'browser',
  path: 'compass',
  unpack: 'folder',
  tls: 'security',
  memory: 'chip',
  format: 'pencil',
};
const MARKS = { new: ['New', 'green'], changed: ['Changed', 'amber'] };

const say = (...text) => h('p', { class: 'cb-say' }, ...text);
const dot = (state) => h('i', { class: 'th-dot', 'data-state': state, 'aria-hidden': 'true' });

const chip = ([words, tone]) => h('span', { class: 'chip', 'data-tone': tone }, words);

function threatRow(threat, opts) {
  const { picked, point, marks, dropped, model } = opts;
  const on = picked === threat.id;
  const kept = keptThreats(model, dropped).includes(threat);
  const row = act(h('span', {}, threat.title), () => goWith({ threat: on ? null : threat.id, who: null }), {
    class: 'th-row',
    'aria-expanded': String(on),
    'data-threat': threat.id,
    'data-out': kept ? null : '',
    'data-keep': `threat-${threat.id}`,
  });
  row.prepend(dot(threat.state));
  if (MARKS[marks[threat.id]]) {
    row.append(chip(MARKS[marks[threat.id]]));
  }
  const holes = holesOf(threat).length;
  if (holes > 0) {
    row.append(chip([`${holes} found`, 'red']));
  }
  row.addEventListener('pointerenter', () => point(threat.id));
  row.addEventListener('pointerleave', () => point(null));
  return h('li', {}, row, on ? threatDetail(threat, opts) : null);
}

const groupOf = (title, count, rows, cls = null) =>
  h(
    'section',
    { class: 'th-group' },
    h('h3', {}, ...title, h('span', {}, String(count))),
    h('ul', { class: cls }, ...rows),
  );

function threatGroups(threats, opts) {
  return STATES.map(([state, name]) => [name, threats.filter((one) => one.state === state)])
    .filter(([, rows]) => rows.length > 0)
    .map(([name, rows]) =>
      groupOf(
        [name],
        rows.length,
        rows.map((one) => threatRow(one, opts)),
      ),
    );
}

function linesSaid(lines) {
  if (lines.length > LINES) {
    return `${plural(lines.length, 'place')}, first line ${lines[0]}`;
  }
  return lines.length > 1 ? `lines ${lines.join(', ')}` : `line ${lines[0]}`;
}

const wayRows = (group, open) =>
  group.rows
    .slice(0, ROWS)
    .map((one) =>
      h(
        'li',
        {},
        act(baseName(one.file), () => open(one.file, one.lines[0]), { class: 'th-place', title: one.file }),
        h('small', {}, linesSaid(one.lines)),
      ),
    )
    .concat(group.rows.length > ROWS ? [h('li', {}, h('small', {}, `and ${group.rows.length - ROWS} more`))] : []);

const wayMark = ({ id, side }) =>
  h('span', { class: 'th-mark', 'data-side': side, 'data-way': id }, icon(WAY_MARKS[id] ?? 'need'));

const wayGroups = (groups, open) =>
  groups.map((group) => groupOf([wayMark(group), group.name], group.rows.length, wayRows(group, open), 'th-ways'));

function unreadLine(unread) {
  if (unread.length === 0) {
    return null;
  }
  const files = unread.map(({ ext, files: count }) => `${ext} (${plural(count, 'file')})`).join(', ');
  return h('p', { class: 'th-unread' }, `Not read for ways in: ${files}.`);
}

const quietFold = ({ quiet }, { folds, open }) =>
  foldOf(
    folds,
    { id: 'quiet-ways', mark: 'control', title: 'Settings it reads', count: countIn(quiet) },
    ...wayGroups(quiet, open),
  );

function foundItems(snapshot, { folds, open }) {
  const ways = waysFor(snapshot);
  const none = countIn(ways.product) === 0;
  return [
    h('h3', { class: 'th-title' }, 'Found in the code'),
    none ? say('No way in and no dangerous call was found. That is no proof that there is none.') : null,
    ...wayGroups(ways.product, open),
    unreadLine(ways.unread),
    foldOf(
      folds,
      { id: 'dev-ways', mark: 'terminal', title: 'In developer tools', count: countIn(ways.dev) },
      ...wayGroups(ways.dev, open),
    ),
    quietFold(ways, { folds, open }),
  ];
}

function unnamedFold(snapshot, { folds, open, draft, branch }) {
  const { unnamed, dev, quiet, unread } = waysFor(snapshot);
  return [
    unreadLine(unread),
    foldOf(
      folds,
      { id: 'unnamed', mark: 'eye', title: 'Found, in no threat', count: countIn(unnamed), tone: 'amber' },
      ...wayGroups(unnamed, open),
      draft || branch !== null || unnamed.length === 0
        ? null
        : agentButton('Add them to the model', updateAsk(snapshot), askDelamain, {
            props: { 'data-act': 'update-threats' },
          }),
    ),
    foldOf(
      folds,
      { id: 'dev-ways', mark: 'terminal', title: 'In developer tools', count: countIn(dev) },
      ...wayGroups(dev, open),
    ),
    quietFold({ quiet }, { folds, open }),
  ];
}

function tickList(title, list, { dropped, drop }) {
  return [
    h('h3', { class: 'th-title' }, title),
    h(
      'div',
      { class: 'th-ticks' },
      ...list.map((one) => {
        const box = h('input', { type: 'checkbox', 'data-tick': one.id, 'data-keep': `tick-${one.id}` });
        box.checked = !dropped.has(one.id);
        box.addEventListener('change', () => drop(one.id, !box.checked));
        return h('label', {}, box, h('span', {}, one.name), one.does ? h('small', {}, one.does) : null);
      }),
    ),
  ];
}

function draftActs({ draft, branch, pending, confirm, discard, open }) {
  const sure = act(pending ? 'Confirming…' : 'Confirm', confirm, {
    class: 'primary',
    disabled: pending,
    'data-act': 'confirm-threats',
  });
  return draft
    ? [sure, act('Discard', discard, { disabled: pending, 'data-act': 'discard-threats' })]
    : [branch === null ? sure : null, act('Open the file', () => open(THREAT_DOC, null))];
}

function draftItems(model, opts) {
  const { dropped, error, branch } = opts;
  const gone = model.threats.length - keptThreats(model, dropped).length;
  return [
    ...tickList('What do we protect?', model.assets, opts),
    ...tickList('From whom?', model.actors, opts),
    gone > 0 ? say(`Confirm also takes out ${plural(gone, 'threat')} of what is unticked.`) : null,
    h('div', { class: 'th-acts' }, ...draftActs(opts)),
    branch === null ? null : say(`Check out ${branch} to confirm it.`),
    error ? h('p', { class: 'th-problem', role: 'alert' }, error) : null,
  ];
}

const banner = (tone, title, ...rows) =>
  h('div', { class: 'banner th-banner', 'data-tone': tone, role: 'alert' }, h('div', {}, h('b', {}, title), ...rows));

const problemRows = ({ problems, threats }) =>
  problems.map((one) => {
    const name = nameOf(threats, one.threat);
    return h('p', {}, name ? `${name}: ${one.text}` : one.text);
  });

function whyBroken(snapshot, model, { open, draft, branch }) {
  if (model.problems.length === 0) {
    return null;
  }
  const title =
    model.state === 'broken' ? 'The threat model cannot be read' : 'The threat model no longer fits the code';
  return banner(
    'red',
    title,
    ...problemRows(model),
    draft
      ? null
      : h(
          'div',
          { class: 'th-acts' },
          branch === null
            ? agentButton('Mend it', updateAsk(snapshot), askDelamain, { props: { 'data-act': 'mend-threats' } })
            : null,
          act('Open the file', () => open(THREAT_DOC, null)),
        ),
  );
}

function headWords(model, threats, draft) {
  if (draft) {
    return `${draft.title}. Nothing is written until you confirm. Reply in the chat to change it.`;
  }
  if (model.state === 'confirmed') {
    return `${countWords(threats)}. Confirmed ${model.confirmedAt}.`;
  }
  return model.state === 'changed'
    ? `Changed since you confirmed it on ${model.confirmedAt}. Check it, then confirm.`
    : 'A draft from the code. Only you know what matters: correct it, then confirm.';
}

function goneThreats(draft) {
  const gone = draft?.changes.removed ?? [];
  return gone.length === 0
    ? null
    : groupOf(
        ['Taken out'],
        gone.length,
        gone.map((one) => h('li', { class: 'th-gone' }, one.title)),
      );
}

function marksOf(draft) {
  const marks = draft?.changes.threats ?? {};
  return Object.values(marks).every((one) => one === 'new') ? {} : marks;
}

function firstItems(snapshot, { branch }) {
  return banner(
    'amber',
    'No threat model yet',
    h('p', {}, 'Nobody has said what to protect here, or from whom. So this page cannot call the repo safe.'),
    branch === null
      ? agentButton('Draft the threat model', draftAsk(snapshot), askDelamain, {
          primary: true,
          big: true,
          props: { 'data-act': 'draft-threats' },
        })
      : h('p', {}, `Check out ${branch} to draft one.`),
  );
}

function sideRow(title, list, threats) {
  return h(
    'div',
    { class: 'th-side' },
    h('h3', { class: 'th-title' }, title),
    ...list.map((one) => {
      const open = openAt(threats, one.id);
      return act(
        h('span', {}, one.name, open > 0 ? h('b', { title: plural(open, 'open threat') }, String(open)) : null),
        () => goWith({ who: one.id, threat: null }),
        { 'data-side': one.id },
      );
    }),
  );
}

const sideRows = (model, threats) => [
  sideRow('What we protect', model.assets, threats),
  sideRow('From whom', model.actors, threats),
];

const alone = (threat, shown) => [
  act([icon('back'), 'All threats'], () => goWith({ threat: null }), { class: 'th-back', 'data-act': 'all-threats' }),
  h('h3', { class: 'th-alone' }, dot(threat.state), threat.title),
  threatDetail(threat, shown),
];

function drawnItems(snapshot, model, opts) {
  const { pick, tab, setTab } = opts;
  const draft = isDraft(model);
  const threats = threatsOf(model.threats, { who: pick.who, threat: null });
  const item = (id, name) => ({
    words: name,
    name,
    on: tab === id,
    act: () => setTab(id),
    data: { tab: id, keep: `tab-${id}` },
  });
  const shown = { ...opts, model, marks: marksOf(opts.draft), picked: pick.threat?.id ?? null };
  if (opts.narrow && pick.threat) {
    return alone(pick.threat, shown);
  }
  return [
    say(headWords(model, model.threats, opts.draft)),
    draft
      ? segOf('Threat model', [item('model', 'Model'), item('threats', `Threats ${model.threats.length}`)], {
          class: 'seg th-tabs',
        })
      : null,
    ...(draft && tab === 'model'
      ? draftItems(model, opts)
      : [
          ...(opts.narrow && !pick.who ? sideRows(model, keptThreats(model, opts.dropped)) : []),
          pick.who
            ? act(`${pick.who.name} ×`, () => goWith({ who: null }), { class: 'th-only', title: 'Show every threat' })
            : null,
          threats.length === 0 ? say('No threat names it.') : null,
          ...threatGroups(threats, shown),
          goneThreats(opts.draft),
          ...scanItems(snapshot, opts),
          ...unnamedFold(snapshot, opts),
        ]),
  ];
}

export function threatItems(snapshot, opts) {
  const model = threatModelOf(snapshot);
  const other = foldOf(
    opts.folds,
    { id: 'other', mark: 'need', title: 'Other findings', count: opts.others },
    opts.list,
  );
  return [
    boxHead('Threat model', { mark: 'security', href: hashWith({ look: 'off' }), off: 'Close' }),
    opts.done,
    whyBroken(snapshot, model, opts),
    ...(isDrawn(model)
      ? drawnItems(snapshot, model, opts)
      : [
          model.state === 'none' ? firstItems(snapshot, opts) : null,
          ...scanItems(snapshot, opts),
          ...foundItems(snapshot, opts),
        ]),
    other,
  ].filter(Boolean);
}
