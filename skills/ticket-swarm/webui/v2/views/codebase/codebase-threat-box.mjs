import {
  STATES,
  THREAT_DOC,
  baseName,
  countIn,
  countWords,
  isDraft,
  isDrawn,
  keptThreats,
  outOf,
  threatModelOf,
  threatsOf,
  waysFor,
} from './codebase-threats.mjs';
import { goWith, hashWith, plural } from './codebase-head.mjs';
import { askDelamain, draftAsk, updateAsk } from './codebase-threat-prompt.mjs';
import { agentButton } from '../../shell/agent-button.mjs';
import { boxHead, foldOf, segOf } from '../../shell/canvas-kit.mjs';
import { h } from '../../shell/dom.mjs';

const PROOFS = ['Tested', 'Attacked', 'Verified by a person', 'Proven'];
const ROWS = 12;
const MARKS = { new: ['New', 'green'], changed: ['Changed', 'amber'] };

const say = (...text) => h('p', { class: 'cb-say' }, ...text);
const dot = (state) => h('i', { class: 'th-dot', 'data-state': state, 'aria-hidden': 'true' });

function act(words, press, props = {}) {
  const el = h('button', { type: 'button', ...props }, words);
  el.addEventListener('click', press);
  return el;
}

const placeButton = ({ file, line }, open) =>
  act(line ? `${baseName(file)}:${line}` : baseName(file), () => open(file, line), { class: 'th-place', title: file });

function proofMark(name, own, open) {
  if (own?.file) {
    return act(`✓ ${name}`, () => open(own.file, null), { class: 'th-proof', 'data-on': true, title: own.file });
  }
  return h('span', { class: 'th-proof', 'data-on': own ? true : null }, own ? `✓ ${name}` : name);
}

function proofRow(threat, open) {
  if (!threat.guard && threat.proof.length === 0) {
    return null;
  }
  return h(
    'p',
    { class: 'th-proofs' },
    ...PROOFS.map((name) =>
      proofMark(
        name,
        threat.proof.find((one) => one.name === name && !one.problem),
        open,
      ),
    ),
  );
}

const labelled = (name, ...content) => h('div', { class: 'th-line' }, h('small', {}, name), h('span', {}, ...content));

const nameOf = (list, id) => {
  const found = list.find((one) => one.id === id);
  return found?.name ?? found?.title;
};

const chip = ([words, tone]) => h('span', { class: 'chip', 'data-tone': tone }, words);

function leaveOut(threat, { model, dropped, drop }) {
  if (!isDraft(model)) {
    return null;
  }
  const id = outOf(threat);
  const out = dropped.has(id);
  return act(out ? 'Put it back' : 'Leave it out', () => drop(id, !out), { 'data-act': 'leave-out' });
}

function threatMore(threat, opts) {
  const { model, open } = opts;
  const ways = threat.in.filter((one) => !one.problem);
  return h(
    'div',
    { class: 'th-more-of' },
    h('p', {}, threat.why),
    threat.accepted ? h('p', { class: 'cb-say' }, `Accepted: ${threat.accepted}`) : null,
    ...threat.problems.map((text) => h('p', { class: 'th-problem' }, text)),
    labelled('Who', `${nameOf(model.actors, threat.from)} → ${nameOf(model.assets, threat.to)}`),
    ways.length > 0 ? labelled('Way in', ...ways.map((one) => placeButton(one, open))) : null,
    labelled('Guard', threat.guard && !threat.guard.problem ? placeButton(threat.guard, open) : 'None found'),
    proofRow(threat, open),
    leaveOut(threat, opts),
  );
}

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
  row.addEventListener('pointerenter', () => point(threat.id));
  row.addEventListener('pointerleave', () => point(null));
  return h('li', {}, row, on ? threatMore(threat, opts) : null);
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

const wayRows = (group, open) =>
  group.rows
    .slice(0, ROWS)
    .map((one) =>
      h(
        'li',
        {},
        act(baseName(one.file), () => open(one.file, one.lines[0]), { class: 'th-place', title: one.file }),
        h('small', {}, one.lines.length > 1 ? `lines ${one.lines.join(', ')}` : `line ${one.lines[0]}`),
      ),
    )
    .concat(group.rows.length > ROWS ? [h('li', {}, h('small', {}, `and ${group.rows.length - ROWS} more`))] : []);

const wayGroups = (groups, open) =>
  groups.map((group) => groupOf([dot(group.side), group.name], group.rows.length, wayRows(group, open), 'th-ways'));

function unreadLine(unread) {
  if (unread.length === 0) {
    return null;
  }
  const files = unread.map(({ ext, files: count }) => `${ext} (${plural(count, 'file')})`).join(', ');
  return h('p', { class: 'th-unread' }, `Not read for ways in: ${files}.`);
}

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
  ];
}

function unnamedFold(snapshot, { folds, open, draft, branch }) {
  const { unnamed, dev, unread } = waysFor(snapshot);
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
          pick.who
            ? act(`${pick.who.name} ×`, () => goWith({ who: null }), { class: 'th-only', title: 'Show every threat' })
            : null,
          threats.length === 0 ? say('No threat names it.') : null,
          ...threatGroups(threats, shown),
          goneThreats(opts.draft),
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
      : [model.state === 'none' ? firstItems(snapshot, opts) : null, ...foundItems(snapshot, opts)]),
    other,
  ].filter(Boolean);
}
