import { EFFORTS } from '../../../../runner/interface-ladder.mjs';
import { STATES, ticketState } from '../map/lanes.mjs';
import { modelName, tierLabel } from '../../shell/marks.mjs';

function tierWords({ tier, planned }, models) {
  const { model, bars } = tierLabel(tier, planned);
  return model ? [modelName(model, models), EFFORTS[bars - 1]].filter(Boolean).join(' ') : '';
}

export function nodeLabel(ticket, siblings = [], models = undefined) {
  const { n, title, round } = ticket;
  const { word } = STATES[ticketState(ticket, siblings)];
  const parts = [`#${n}`, title, word, round ? `round ${round}` : '', tierWords(ticket, models)];
  return parts.filter(Boolean).join(', ');
}

export function layout(tickets) {
  const byNumber = new Map(tickets.map((t) => [t.n, t]));
  const blockers = (t) => [...new Set(t.blockedBy)].filter((n) => n !== t.n && byNumber.has(n));
  const cols = new Map();
  const column = (t) => {
    if (!cols.has(t.n)) {
      cols.set(t.n, 0);
      cols.set(t.n, Math.max(0, ...blockers(t).map((n) => column(byNumber.get(n)) + 1)));
    }
    return cols.get(t.n);
  };
  for (const t of tickets) {
    column(t);
  }
  const rows = new Map();
  const nodes = tickets.map(({ n }) => {
    const col = cols.get(n);
    const row = rows.get(col) ?? 0;
    rows.set(col, row + 1);
    return { n, col, row };
  });
  const edges = tickets.flatMap((t) =>
    blockers(t).map((from) => ({ from, to: t.n, skips: cols.get(t.n) - cols.get(from) > 1 })),
  );
  return { nodes, edges };
}
