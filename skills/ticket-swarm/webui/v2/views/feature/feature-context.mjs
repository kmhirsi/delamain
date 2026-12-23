import { STATES, ticketState } from '../map/lanes.mjs';

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const LISTED = 16;
const FILES = 30;

function ticketLine(ticket, siblings) {
  const state = STATES[ticketState(ticket, siblings)].word;
  const held = (ticket.blockedBy ?? []).filter((n) => siblings.some((o) => o.n === n && o.state !== 'Done'));
  return `Ticket #${ticket.n} ${ticket.title ?? ''}: ${state}${held.length > 0 ? `, waits for ${held.map((n) => `#${n}`).join(', ')}` : ''}.`;
}

export function featureContext({ n, feature, info, selected }) {
  if (!feature) {
    return {
      title: n ? `Feature #${n}` : 'Feature',
      items: [
        {
          id: 'feature',
          icon: 'branch',
          label: 'The feature',
          detail: 'Not open',
          lines: [n ? `There is no open feature #${n}.` : 'There is no open feature.'],
        },
      ],
    };
  }
  const tickets = feature.tickets ?? [];
  const ticket = tickets.find((t) => t.n === selected) ?? null;
  const waiting = tickets
    .filter((t) => ['need', 'stopped'].includes(ticketState(t, tickets)))
    .map(
      (t) =>
        `Ticket #${t.n} ${t.title ?? ''} ${ticketState(t, tickets) === 'stopped' ? 'stopped and waits for the owner' : 'asks the owner'}.`,
    );
  const places = ticket?.places ?? [];
  const files = [...new Set(places.flatMap((p) => p.files ?? []))].slice(0, FILES);
  const pr = feature.pr?.n
    ? `Pull request #${feature.pr.n} is ${String(feature.pr.state ?? 'open').toLowerCase()}.`
    : null;
  return {
    title: `Feature #${feature.n}: ${feature.title ?? ''}`,
    items: [
      {
        id: 'feature',
        icon: 'branch',
        label: 'The feature',
        detail: `${feature.done} of ${feature.total} done`,
        lines: [
          `Feature #${feature.n}: ${feature.title ?? ''}`,
          `${feature.done} of ${plural(feature.total, 'ticket', 'tickets')} are done. The base branch is ${feature.base}.`,
          info?.chip?.text ? `Its state: ${info.chip.text}.` : null,
          info?.needs > 0 ? `Waiting for the owner: ${info.needs}.` : null,
          pr,
        ].filter(Boolean),
      },
      {
        id: 'tickets',
        icon: 'stories',
        label: 'The tickets',
        detail: plural(tickets.length, 'ticket', 'tickets'),
        lines: [
          ...tickets.slice(0, LISTED).map((t) => ticketLine(t, tickets)),
          tickets.length > LISTED ? `${tickets.length - LISTED} more tickets.` : null,
        ].filter(Boolean),
      },
      {
        id: 'waits',
        icon: 'need',
        label: 'What waits for you',
        detail: waiting.length === 0 ? 'Nothing' : plural(waiting.length, 'ticket', 'tickets'),
        lines: waiting,
      },
      {
        id: 'ticket',
        icon: 'eye',
        label: 'The selected ticket',
        detail: ticket ? `#${ticket.n} ${ticket.title ?? ''}` : 'No ticket selected',
        lines: ticket
          ? [
              `The owner has the ticket #${ticket.n} ${ticket.title ?? ''} open in the panel.`,
              ticketLine(ticket, tickets),
            ]
          : [],
      },
      {
        id: 'ticket-files',
        icon: 'file',
        label: 'Files the ticket changed',
        detail: ticket ? plural(files.length, 'file', 'files') : 'No ticket selected',
        files,
      },
    ],
  };
}
