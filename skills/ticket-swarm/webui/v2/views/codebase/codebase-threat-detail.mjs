import { baseName, isDraft, outOf } from './codebase-threats.mjs';
import { askDelamain, auditAsk, fixSeed } from './codebase-threat-prompt.mjs';
import { agentButton } from '../../shell/agent-button.mjs';
import { h, icon } from '../../shell/dom.mjs';

const PROOFS = ['Tested', 'Attacked', 'Verified by a person', 'Proven'];
const REASON_MAX = 300;

export function act(words, press, props = {}) {
  const el = h('button', { type: 'button', ...props }, ...[words].flat());
  el.addEventListener('click', press);
  return el;
}

export const nameOf = (list, id) => {
  const found = list.find((one) => one.id === id);
  return found?.name ?? found?.title;
};

const placeButton = ({ file, line }, open) =>
  act(line ? `${baseName(file)}:${line}` : baseName(file), () => open(file, line), { class: 'th-place', title: file });

const checkOf = (threat) => threat.proof.find((one) => one.kind === 'verified') ?? null;
const holds = (proof) => !proof.problem && !proof.dropped;

function proofMark(name, own, open) {
  if (!own) {
    return h('span', { class: 'th-proof' }, name);
  }
  return act(`✓ ${name}`, () => open(own.file, own.line), {
    class: 'th-proof',
    'data-on': true,
    title: own.at ? `${own.file}, checked ${own.at}` : own.file,
  });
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
        threat.proof.find((one) => one.name === name && holds(one)),
        open,
      ),
    ),
  );
}

function droppedLine(threat) {
  const check = checkOf(threat);
  return check?.dropped
    ? h('p', { class: 'th-dropped' }, `Your check of ${check.at} no longer counts: ${baseName(check.file)} changed.`)
    : null;
}

const step = (kind, mark, name, ...content) =>
  h('li', { 'data-step': kind }, icon(mark), h('span', { class: 'sr-only' }, `${name}: `), ...content);

export function pathOfThreat(threat, { model, open }) {
  const guard = threat.guard && !threat.guard.problem ? threat.guard : null;
  return h(
    'ol',
    { class: 'th-path', 'data-state': threat.state },
    step('who', 'user', 'From', h('b', {}, nameOf(model.actors, threat.from))),
    ...threat.in.filter((one) => !one.problem).map((one) => step('in', 'file', 'Way in', placeButton(one, open))),
    guard
      ? step('guard', 'security', 'Guard', placeButton(guard, open))
      : step('bare', 'need', 'Guard', h('span', {}, 'No guard found')),
    step('what', 'lock', 'To', h('b', {}, nameOf(model.assets, threat.to))),
  );
}

function leaveOut(threat, { dropped, drop }) {
  const id = outOf(threat);
  const out = dropped.has(id);
  return act(out ? 'Put it back' : 'Leave it out', () => drop(id, !out), { 'data-act': 'leave-out' });
}

function reasonForm(threat, { asking, onThreat, ask, pending }) {
  const field = h('input', {
    name: 'reason',
    maxlength: String(REASON_MAX),
    required: true,
    autocomplete: 'off',
    'data-keep': 'threat-reason',
  });
  field.value = asking.reason;
  field.addEventListener('input', () => {
    asking.reason = field.value;
  });
  const form = h(
    'form',
    { class: 'th-reason' },
    h('label', { class: 'field' }, 'Why can you live with it? One sentence.', field),
    h(
      'div',
      { class: 'th-acts' },
      h(
        'button',
        { type: 'submit', class: 'primary', disabled: pending, 'data-act': 'accept-risk' },
        'Accept the risk',
      ),
      act('Cancel', () => ask(null)),
    ),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    onThreat('accept', threat.id, field.value);
  });
  return form;
}

function checkButton(threat, { onThreat, pending }) {
  const check = checkOf(threat);
  return check && holds(check)
    ? act('Take my check back', () => onThreat('uncheck', threat.id), { disabled: pending, 'data-act': 'uncheck' })
    : act('I checked it', () => onThreat('check', threat.id), {
        disabled: pending,
        title: `Counts until ${threat.guard?.file} changes`,
        'data-act': 'check',
      });
}

function threatActs(threat, opts) {
  const { model, onThreat, ask, asking, pending } = opts;
  if (threat.state === 'accepted') {
    return [act('Reopen', () => onThreat('reopen', threat.id), { disabled: pending, 'data-act': 'reopen' })];
  }
  const audit = agentButton('Audit this', auditAsk(threat, model), askDelamain, { props: { 'data-act': 'audit' } });
  if (threat.state === 'guarded') {
    return [audit, checkButton(threat, opts)];
  }
  const plan = h(
    'a',
    {
      class: asking?.id === threat.id ? 'button' : 'button primary',
      href: `#plan?${new URLSearchParams(fixSeed(threat, model))}`,
      'data-act': 'plan-fix',
    },
    'Plan a fix',
  );
  return asking?.id === threat.id
    ? [plan, audit]
    : [plan, audit, act('Accept the risk', () => ask(threat.id), { 'data-act': 'ask-reason' })];
}

function actRows(threat, opts) {
  const { draft, branch, asking, refused, model } = opts;
  if (draft || branch !== null) {
    return [isDraft(model) ? leaveOut(threat, opts) : null];
  }
  return [
    h('div', { class: 'th-acts' }, ...threatActs(threat, opts)),
    asking?.id === threat.id ? reasonForm(threat, opts) : null,
    refused?.id === threat.id ? h('p', { class: 'th-problem', role: 'alert' }, refused.words) : null,
    isDraft(model) ? leaveOut(threat, opts) : null,
  ];
}

export function threatDetail(threat, opts) {
  return h(
    'div',
    { class: 'th-more-of' },
    h('p', {}, threat.why),
    threat.accepted
      ? h('p', { class: 'cb-say' }, `Accepted${threat.acceptedAt ? ` ${threat.acceptedAt}` : ''}: ${threat.accepted}`)
      : null,
    ...threat.problems.map((text) => h('p', { class: 'th-problem' }, text)),
    pathOfThreat(threat, opts),
    proofRow(threat, opts.open),
    droppedLine(threat),
    ...actRows(threat, opts),
  );
}
