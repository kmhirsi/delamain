import { STOPPED, tierKey } from '../ladder/ladder.mjs';

const SWARM = 'node .claude/skills/ticket-swarm/swarm.mjs';
const BOARD = 'node .claude/skills/update-gh-board/board.mjs';

export function logLines(text) {
  return text.split(/\r?\n/u).flatMap((line) => {
    const g = /^(?<t>\d\d:\d\d) (?:#(?<n>\d+):? )?(?<text>.*)$/u.exec(line)?.groups;
    return g ? [{ t: g.t, ticket: g.n ? Number(g.n) : null, text: g.text }] : [];
  });
}

const lastStart = (lines) => lines.findLastIndex((l) => /^(?:START |catch-up: merge .* into )/u.test(l.text));

export const startedAt = (lines) => lines[lastStart(lines)]?.t ?? null;

export function unfinished(lines) {
  const start = lastStart(lines);
  return !lines.slice(start + 1).some((l) => /^(?:FINISHED|catch-up (?:DONE|FAILED))/u.test(l.text));
}

const KINDS = [
  ['need', /^NEED /u],
  ['fail', /^(?:STOP |reviewer FAIL|check failed|catch-up FAILED)|^\S+ attempt \d+ failed/u],
  ['pass', /^(?:reviewer PASS|check ok|DONE |squashed |catch-up DONE)/u],
];

const kindOf = (text) => KINDS.find(([, re]) => re.test(text))?.[0] ?? 'info';

export const events = (lines) =>
  lines.slice(-50).map(({ t, ticket, text }) => ({ t, ticket, text, kind: kindOf(text) }));

const FAILURES = [
  ['FAIL', /^reviewer FAIL/u],
  ['GATE', /^check failed \(/u],
  ['NEED', /^NEED /u],
  ['STOP', /^STOP /u],
];

function findingOf(f) {
  const at = f.line ? `:${f.line}` : '';
  return { role: f.role ?? null, size: f.size ?? null, text: `${f.file ?? ''}${at} ${f.problem ?? ''}`.trim() };
}

export function failures(lines, tickets) {
  const used = new Set();
  const found = [];
  for (const l of lines.toReversed()) {
    const kind = FAILURES.find(([, re]) => re.test(l.text))?.[0];
    if (!kind) {
      continue;
    }
    let findings = [];
    if ((kind === 'FAIL' || kind === 'GATE') && !used.has(l.ticket)) {
      used.add(l.ticket);
      const list = tickets[l.ticket]?.findings;
      findings = Array.isArray(list) ? list.filter(Boolean).map((f) => findingOf(f)) : [];
    }
    found.push({ t: l.t, ticket: l.ticket, kind, text: l.text, findings });
    if (found.length === 20) {
      break;
    }
  }
  return found;
}

export function rerunArgv(key, base, lines) {
  const start = lines.findLast((l) => l.text.startsWith('START '))?.text ?? '';
  const target = base ?? / base (?<base>\S+)/u.exec(start)?.groups.base;
  const tickets = /^START tickets (?<list>(?:#\d+ )+)/u.exec(start)?.groups.list;
  const only = tickets?.match(/\d+/gu).join(',') ?? /^t(?<list>\d+(?:-\d+)*)$/u.exec(key)?.groups.list;
  if (only) {
    return ['ticket', only.replaceAll('-', ','), ...(target ? ['--base', target] : [])];
  }
  const p = /^p(?<n>\d+)(?<catchup>-catchup)?$/u.exec(key)?.groups;
  if (!p) {
    return null;
  }
  if (p.catchup) {
    const from = lines.map((l) => /^catch-up: merge (?<ref>\S+) into /u.exec(l.text)?.groups.ref).findLast(Boolean);
    return ['catchup', p.n, ...(from ? ['--from', from] : [])];
  }
  const other = target && target !== `parent/${p.n}`;
  return ['run', p.n, ...(other ? ['--base', target] : [])];
}

export function rerunCommand(key, base, lines) {
  const argv = rerunArgv(key, base, lines);
  return argv && [SWARM, ...argv].join(' ');
}

const CLEARS = /^(?:round \d+|resuming |retry taken|DONE |passed review|closed outside)/u;

function alertKind(text) {
  if (text.startsWith('NEED ')) {
    return 'need';
  }
  return /^STOP (?<kind>blocked|exhausted|critical)\b/u.exec(text)?.groups.kind ?? null;
}

function alertCommand(kind, text, { key, ticket, rerun }) {
  if (text.startsWith('NEED planned model')) {
    return `${BOARD} planned ${ticket} <tier1|tier2|tier3>`;
  }
  const retries = kind === 'blocked' || kind === 'exhausted' || text.startsWith('NEED blocked ');
  return retries ? `${SWARM} retry ${key} ${ticket}` : rerun;
}

function openLines(lines) {
  const open = new Map();
  for (const l of lines.filter((x) => x.ticket !== null)) {
    const kind = alertKind(l.text);
    if (kind) {
      open.set(l.ticket, { kind, text: l.text, t: l.t });
    } else if (CLEARS.test(l.text)) {
      open.delete(l.ticket);
    }
  }
  return open;
}

export function holdId(key, lines, { kind, ticket }) {
  const turns = lines.filter((l) => l.ticket === ticket && (l.text.startsWith('STOP ') || CLEARS.test(l.text)));
  return `${key}-${ticket}-${kind}-hold-${turns.length}`;
}

export const alertId = (key, { t, kind, ticket }) => `${key}|${t ?? ''}|${kind}|${ticket ?? ''}`;

export function ticketAlerts({ key, lines, tickets, rerun }) {
  const open = openLines(lines);
  for (const [n, T] of Object.entries(tickets)) {
    if (T.phase === 'done' || T.phase === 'closed') {
      open.delete(Number(n));
    } else if (STOPPED.has(T.phase) && !open.has(Number(n))) {
      const kind = T.phase === 'permission' ? 'need' : T.phase;
      const head = kind === 'need' ? 'NEED permission' : `STOP ${kind}`;
      open.set(Number(n), { kind, text: `${head}: ${T.reason ?? ''}` });
    }
  }
  return [...open].map(([ticket, { kind, text, t }]) => ({
    id: alertId(key, { t, kind, ticket }),
    kind,
    ticket,
    text,
    command: alertCommand(kind, text, { key, ticket, rerun }),
  }));
}

export function slotCount(lines) {
  let slots = 2;
  for (const { text } of lines) {
    const named = /^(?:START parent .* slots|slots now) (?<k>\d+)$/u.exec(text)?.groups.k;
    if (named) {
      slots = Number(named);
    } else if (text.startsWith('START tickets ')) {
      slots = Math.max(2, text.split(' base ')[0].match(/#\d+/gu)?.length ?? 0);
    }
  }
  return slots;
}

export function loggedTier(lines, n) {
  for (const l of lines.toReversed()) {
    const g =
      l.ticket === n ? /^round \d+ (?<model>tier[123]|haiku|sonnet|opus) (?<effort>\w+):/u.exec(l.text)?.groups : null;
    if (g) {
      return { model: tierKey(g.model), effort: g.effort };
    }
  }
  return null;
}
