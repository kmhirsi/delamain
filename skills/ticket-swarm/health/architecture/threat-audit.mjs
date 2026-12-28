import { createHash } from 'node:crypto';
import { hashOf, placed } from './threat-model.mjs';

export const SEVERITIES = ['high', 'medium', 'low'];
export const FINDINGS_MAX = 40;
const READ_MAX = 60;
const HELD_MAX = 40;
const TITLE_MAX = 140;
const TEXT_MAX = 2000;
const QUOTE_MIN = 4;
const REASON_MAX = 300;

const listOf = (value) => (Array.isArray(value) ? value : []);
const oneLine = (value, max) => (typeof value === 'string' ? value.replaceAll(/\s+/gu, ' ').trim().slice(0, max) : '');
const prose = (value) => (typeof value === 'string' ? value.trim().slice(0, TEXT_MAX) : '');
const idOf = (...parts) => createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 12);

function faultOf(given, tree) {
  const lacks = ['title', 'attack', 'guard', 'path', 'quote'].filter((key) => !oneLine(given?.[key], TEXT_MAX));
  if (lacks.length > 0) {
    return `it has no ${lacks.join(', ')}`;
  }
  if (!SEVERITIES.includes(given.severity)) {
    return `its severity is none of ${SEVERITIES.join(', ')}`;
  }
  if (!tree.has(given.path)) {
    return `the repo has no file ${given.path}`;
  }
  if (oneLine(given.quote, TEXT_MAX).length < QUOTE_MIN) {
    return 'its quote is too short to find the line by';
  }
  return placed({ file: given.path, line: lineOf(given), text: given.quote }, tree).line === null
    ? `${given.path} has no line with that quote`
    : null;
}

const lineOf = ({ line }) => (Number.isInteger(line) && line > 0 ? line : 1);

function findingOf(given, tree) {
  const quote = oneLine(given.quote, TEXT_MAX);
  const title = oneLine(given.title, TITLE_MAX);
  return {
    id: idOf(given.path, quote, title),
    title,
    attack: prose(given.attack),
    guard: prose(given.guard),
    file: given.path,
    line: placed({ file: given.path, line: lineOf(given), text: given.quote }, tree).line,
    quote,
    severity: given.severity,
    sure: Number.isFinite(given.sure) ? Math.min(100, Math.max(0, Math.round(given.sure))) : null,
    state: 'open',
  };
}

const fail = (error) => ({ ok: false, error });

export function checkAudit(input, { model, tree }) {
  const threat = model.threats.find((one) => one.id === input?.threat);
  if (!threat) {
    return fail('Give "threat" as the id of a threat in the threat model.');
  }
  if (!Array.isArray(input.findings) || input.findings.length > FINDINGS_MAX) {
    return fail(`Give "findings" as a list of at most ${FINDINGS_MAX}. An empty list is a good answer.`);
  }
  const named = [...new Set(listOf(input.read).filter((file) => typeof file === 'string' && tree.has(file)))];
  const unread = [...new Set(threat.in.map((one) => one.file))].filter(
    (file) => tree.has(file) && !named.includes(file),
  );
  if (named.length === 0 || unread.length > 0) {
    const rest = unread.length > 0 ? ` Not in it: ${unread.join(', ')}. Read them first.` : '';
    return fail(`Give "read" as the files of the repo that you read.${rest}`);
  }
  const faults = input.findings.map((one) => [one, faultOf(one, tree)]);
  return {
    ok: true,
    threat: threat.id,
    title: threat.title,
    findings: faults.filter(([, fault]) => fault === null).map(([one]) => findingOf(one, tree)),
    dropped: faults
      .filter(([, fault]) => fault !== null)
      .map(([one, fault]) => ({ title: oneLine(one?.title, TITLE_MAX) || 'A finding with no title', why: fault })),
    held: listOf(input.held)
      .map((one) => oneLine(one, TITLE_MAX))
      .filter(Boolean)
      .slice(0, HELD_MAX),
    read: named.slice(0, READ_MAX),
  };
}

const spotOf = ({ file, quote }) => `${file}\n${quote}`;

export function auditedBy(record, { findings, dropped, held, read }, { tree, at }) {
  const old = listOf(record?.findings);
  const now = new Set(findings.map(spotOf));
  const before = new Map(old.filter((one) => one.state !== 'open').map((one) => [spotOf(one), one.state]));
  return {
    last: {
      at,
      found: findings.length,
      dropped,
      held,
      read: read.map((file) => ({ file, hash: hashOf(tree.textOf(file) ?? '') })),
    },
    findings: [
      ...findings.map((one) => {
        const was = before.get(spotOf(one));
        return { ...one, at, ...(was ? { before: was } : {}) };
      }),
      ...old.filter((one) => !now.has(spotOf(one))),
    ],
  };
}

const spokenHole = ({ input, hole }) => [
  hole?.input ? `The attacker sends: ${hole.input}` : null,
  hole?.leads ?? null,
  `The input that broke it: ${input}`,
];

export function brokenBy(record, { input, hole = null, guard, file, at, tree }) {
  const spot = { path: guard.file, line: guard.line, quote: guard.text ?? '' };
  const given = {
    title: hole?.title || 'The attack got past the guard',
    attack: spokenHole({ input, hole }).filter(Boolean).join('\n'),
    guard: hole?.why || 'An attack that Delamain ran got past it. No agent has read why yet.',
    severity: 'high',
  };
  const own = { ...given, path: hole?.path, quote: hole?.quote };
  const named = faultOf(own, tree) === null ? own : { ...given, ...spot };
  const line = named === own ? null : placed(guard, tree).line;
  const text = named.quote || (tree.textOf(guard.file) ?? '').split(/\r?\n/u)[(line ?? 1) - 1]?.trim() || guard.file;
  const found = { ...findingOf({ ...named, quote: text }, tree), from: 'attack', file: named.path, proof: file, at };
  const rest = listOf(record?.findings).filter((one) => !(one.from === 'attack' && one.state === 'open'));
  return { last: record?.last ?? null, findings: [found, ...rest.filter((one) => one.id !== found.id)] };
}

export const mendedBy = (record) => ({
  ...record,
  findings: listOf(record.findings).filter((one) => !(one.from === 'attack' && one.state === 'open')),
});

export class AuditError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SETTLED = {
  accept: (one, reason, at) => {
    const said = oneLine(reason, REASON_MAX + 1);
    if (!said || said.length > REASON_MAX) {
      throw new AuditError(400, `Say in one sentence, of at most ${REASON_MAX} characters, why you accept it.`);
    }
    return { ...one, state: 'accepted', reason: said, settledAt: at };
  },
  dismiss: ({ reason: _reason, ...one }, _said, at) => ({ ...one, state: 'dismissed', settledAt: at }),
  reopen: ({ reason: _reason, settledAt: _at, ...one }) => ({ ...one, state: 'open' }),
};

export const isSettling = (act) => Object.hasOwn(SETTLED, act);

export function settledBy(record, { act, id, reason, at }) {
  if (!listOf(record?.findings).some((one) => one.id === id)) {
    throw new AuditError(404, 'There is no such finding.');
  }
  return {
    ...record,
    findings: record.findings.map((one) => (one.id === id ? SETTLED[act](one, reason, at) : one)),
  };
}

export function auditAt({ last, findings }, tree) {
  const { at = null, found = null, dropped = [], held = [], read = [] } = last ?? {};
  return {
    at,
    found,
    dropped,
    held,
    read: read.map((one) => one.file),
    changed: read
      .filter(({ file, hash }) => !tree.has(file) || hashOf(tree.textOf(file) ?? '') !== hash)
      .map((one) => one.file),
    findings: findings.map((one) => {
      const { line, problem = null } = placed({ file: one.file, line: one.line, text: one.quote }, tree);
      return { ...one, line, problem };
    }),
  };
}
