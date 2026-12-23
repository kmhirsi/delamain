import { asking, label, titleOf } from './plan-session.mjs';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const list = (value) => (Array.isArray(value) ? value : []);
const LISTED = 12;

function standing(s) {
  if (s.error) {
    return 'stopped';
  }
  if (s.published) {
    return 'on the board';
  }
  if (s.state === 'thinking') {
    return 'the planner writes';
  }
  const waiting = asking(s)[0];
  if (waiting) {
    return `${label(s, waiting)} asks the owner`;
  }
  return s.draft ? 'in review' : 'draft to write';
}

export function planIndexContext(sessions) {
  const shown = list(sessions);
  return {
    title: 'Planning',
    items: [
      {
        id: 'plans',
        icon: 'planned',
        label: 'The plans',
        detail: plural(shown.length, 'plan', 'plans'),
        lines:
          shown.length === 0
            ? ['The owner has no plan yet.']
            : [
                ...shown.slice(0, LISTED).map((s) => `Plan ${titleOf(s)}: ${standing(s)}.`),
                shown.length > LISTED ? `${shown.length - LISTED} more plans.` : null,
              ].filter(Boolean),
      },
    ],
  };
}

export function planSessionContext({ session, part }) {
  if (!session) {
    return {
      title: 'Planning',
      items: [{ id: 'plan', icon: 'planned', label: 'The plan', detail: 'Loading', lines: [] }],
    };
  }
  const decisions = list(session.decisions).filter((d) => !d.lookup);
  const open = asking(session);
  const tickets = list(session.draft?.tickets);
  const signed = Object.entries(session.signoff ?? {})
    .filter(([, value]) => value === true)
    .map(([lens]) => lens);
  return {
    title: `Planning: ${titleOf(session)}`,
    items: [
      {
        id: 'plan',
        icon: 'planned',
        label: 'The plan',
        detail: standing(session),
        lines: [
          `The plan is ${titleOf(session)}.`,
          `Its state: ${standing(session)}.`,
          session.error ? `It stopped: ${typeof session.error === 'string' ? session.error : 'an error'}` : null,
          part ? `The owner looks at the part ${part}.` : null,
        ].filter(Boolean),
      },
      {
        id: 'questions',
        icon: 'question',
        label: 'The questions of the planner',
        detail: `${open.length} open of ${decisions.length}`,
        lines: open.map(
          (d) =>
            `${label(session, d)}: ${d.question}${d.recommended ? ` The planner recommends: ${d.recommended}.` : ''}`,
        ),
      },
      {
        id: 'tickets',
        icon: 'stories',
        label: 'The tickets of the draft',
        detail: tickets.length === 0 ? 'No draft yet' : plural(tickets.length, 'ticket', 'tickets'),
        lines: [
          ...tickets
            .slice(0, LISTED)
            .map(
              (t) =>
                `Ticket ${t.title ?? t.id}${list(t.warnings).length > 0 ? `, ${plural(list(t.warnings).length, 'warning', 'warnings')}` : ''}.`,
            ),
          tickets.length > LISTED ? `${tickets.length - LISTED} more tickets.` : null,
        ].filter(Boolean),
      },
      {
        id: 'signoff',
        icon: 'check',
        label: 'The sign off',
        detail: signed.length === 0 ? 'Nothing signed' : `${signed.join(', ')} signed`,
        lines:
          signed.length === 0
            ? ['The owner has signed off no part yet.']
            : [`The owner signed off: ${signed.join(', ')}.`],
      },
    ],
  };
}
