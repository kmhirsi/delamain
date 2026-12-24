import { demonstratorOn } from '../../runner/interface-files.mjs';

const ENDED = new Set(['done', 'closed', 'Done']);
const STATES = { PASS: 'pass', GAPS: 'gaps', BLOCKED: 'blocked' };

export const isHuman = (t) => String(t.planned).toLowerCase() === 'human';

const took = ({ startedAt, endedAt }) => Date.parse(endedAt) - Date.parse(startedAt) || 0;

function comes({ on, live, ticket, siblings, latest }) {
  const behind = (ticket.blockedBy ?? []).some((n) => siblings.has(n));
  return on && live && behind && (!latest || latest.verdict === 'GAPS');
}

export function demoOf({ ticket, latest = null, ended, siblings, on, live }) {
  if (latest?.running) {
    return { state: 'run', since: latest.startedAt, attempt: latest.attempt };
  }
  const fixes = (latest?.tickets ?? []).filter((n) => !ended.has(n));
  const free = !(ticket.openBlockers?.length > 0);
  const proven = latest?.accepted === true || latest?.verdict === 'PASS';
  if (free && !proven && comes({ on, live, ticket, siblings, latest })) {
    return { state: 'soon' };
  }
  if (!latest) {
    return null;
  }
  return {
    state: latest.accepted ? 'pass' : STATES[latest.verdict],
    since: latest.startedAt,
    at: latest.endedAt,
    ms: took(latest),
    attempt: latest.attempt,
    scenarios: latest.scenarios,
    gaps: latest.gaps,
    ...(fixes.length > 0 && { fixes }),
    ...(latest.reason && { note: latest.reason }),
  };
}

export function markDemos(features, { cfg, proofs, runs, closed }) {
  const on = demonstratorOn(cfg);
  for (const feature of features) {
    const tickets = feature.tickets ?? [];
    const siblings = new Set(tickets.map((t) => t.n));
    const ended = new Set(tickets.filter((t) => ENDED.has(t.state) || closed.has(t.n)).map((t) => t.n));
    const live = runs.some((r) => r.key === `p${feature.n}` && r.live);
    for (const ticket of tickets.filter((t) => isHuman(t) && !ended.has(t.n))) {
      const [latest] = proofs[feature.n]?.[`human-${ticket.n}`] ?? [];
      const demo = demoOf({ ticket, latest, ended, siblings, on, live });
      if (demo) {
        ticket.demo = demo;
      }
      ticket.turn = turnOf(ticket, { feature, on, live, siblings });
    }
  }
}

function turnOf({ demo, openBlockers, blockedBy }, { feature, on, live, siblings }) {
  if (openBlockers?.length > 0) {
    return false;
  }
  if (demo) {
    return demo.state === 'pass';
  }
  const shown = on && (blockedBy ?? []).some((n) => siblings.has(n));
  return !shown && (live || feature.done > 0);
}
