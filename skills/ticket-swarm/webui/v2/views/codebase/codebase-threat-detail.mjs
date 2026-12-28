import { baseName, canAttack, isDraft, outOf } from './codebase-threats.mjs';
import { attackItems } from './codebase-threat-attack.mjs';
import { auditItems } from './codebase-threat-audit.mjs';
import { act, nameOf, placeButton, refusalOf, wordsForm } from './codebase-threat-kit.mjs';
import { fixSeed } from './codebase-threat-prompt.mjs';
import { agentButton } from '../../shell/agent-button.mjs';
import { h, icon } from '../../shell/dom.mjs';

const PROOFS = ['Tested', 'Attacked', 'Verified by a person', 'Proven'];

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

function attackProof({ attack }) {
  const counts = attack?.state === 'held' && attack.changed.length === 0;
  return counts ? { file: attack.file, line: null } : null;
}

function proofOf(threat, name) {
  return name === 'Attacked'
    ? attackProof(threat)
    : (threat.proof.find((one) => one.name === name && holds(one)) ?? null);
}

function proofRow(threat, open) {
  if (!threat.guard && threat.proof.length === 0) {
    return null;
  }
  return h('p', { class: 'th-proofs' }, ...PROOFS.map((name) => proofMark(name, proofOf(threat, name), open)));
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

function auditButton(threat, { audit, auditing }) {
  const busy = auditing === threat.id;
  const words = busy ? 'Getting the checklist…' : threat.audit?.at ? 'Audit again' : 'Audit this';
  return agentButton(words, threat.id, audit, { props: { 'data-act': 'audit', disabled: busy } });
}

function attackButton(threat, { attackGuard, attacking }) {
  if (!canAttack(threat)) {
    return null;
  }
  const busy = attacking === threat.id || threat.attack?.state === 'running';
  return agentButton(threat.attack ? 'Attack it again' : 'Attack this guard', threat.id, attackGuard, {
    props: { 'data-act': 'attack', disabled: busy },
  });
}

function questionFor(threat, opts) {
  const { asking, model, onThreat } = opts;
  if (asking?.id === threat.id) {
    return wordsForm(
      { asks: 'Why can you live with it? One sentence.', sends: 'Accept the risk', data: 'accept-risk' },
      opts,
      (reason) => onThreat('accept', threat.id, reason),
    );
  }
  return asking?.id === `holds ${threat.id}`
    ? wordsForm(
        {
          asks: `${nameOf(model.actors, threat.from)}: what do they already have? For example: only a browser, or a login of their own.`,
          sends: 'Save and audit',
          data: 'say-holds',
        },
        opts,
        (said) => onThreat('holds', threat.id, said),
      )
    : null;
}

function threatActs(threat, opts) {
  const { model, onThreat, ask, asking, pending } = opts;
  if (threat.state === 'accepted') {
    return [act('Reopen', () => onThreat('reopen', threat.id), { disabled: pending, 'data-act': 'reopen' })];
  }
  const audit = auditButton(threat, opts);
  if (threat.doubted) {
    return [audit, attackButton(threat, opts)];
  }
  if (threat.state === 'guarded') {
    return [audit, attackButton(threat, opts), checkButton(threat, opts)];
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
  const { draft, branch, model } = opts;
  if (draft || branch !== null) {
    return [isDraft(model) ? leaveOut(threat, opts) : null];
  }
  return [
    h('div', { class: 'th-acts' }, ...threatActs(threat, opts)),
    questionFor(threat, opts),
    refusalOf(threat.id, opts),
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
    ...(opts.branch === null && !opts.draft ? [...attackItems(threat, opts), ...auditItems(threat, opts)] : []),
  );
}
