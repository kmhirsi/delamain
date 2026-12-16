// The places of the tickets of a graph: columns by dependency depth, and the label of a node. No DOM.
import { EFFORTS } from '../../../../runner/interface-ladder.mjs';
import { STATES, ticketState } from '../map/lanes.mjs';
import { modelName, tierLabel } from '../../shell/marks.mjs';

/** The tier in words: `Tier 1 high`, `Human`, or empty. */
function tierWords({ tier, planned }, models) {
  const { model, bars } = tierLabel(tier, planned);
  return model ? [modelName(model, models), EFFORTS[bars - 1]].filter(Boolean).join(' ') : '';
}

/**
 * The full label of a node: `#316, Feature graph, in review, round 3, Tier 1 high`.
 * @param {object} ticket a ticket of the view model
 * @param {object[]} [siblings] the tickets of its graph: an open one among its blockers makes it blocked
 * @param {{ tier: string, label: string }[]} [models] those of the Provider of its run
 * @returns {string}
 */
export function nodeLabel(ticket, siblings = [], models = undefined) {
  const { n, title, round } = ticket;
  const { word } = STATES[ticketState(ticket, siblings)];
  const parts = [`#${n}`, title, word, round ? `round ${round}` : '', tierWords(ticket, models)];
  return parts.filter(Boolean).join(', ');
}

/** @typedef {{ n: number, blockedBy?: number[] }} GraphTicket */

/**
 * A ticket goes one column after its last blocker; the rows of a column keep the order of the list. A blocker
 * that is not in the list counts for nothing. An edge goes from the blocker to the blocked ticket; it `skips`
 * when a column lies between them.
 * @param {GraphTicket[]} tickets
 * @returns {{ nodes: { n: number, col: number, row: number }[],
 *   edges: { from: number, to: number, skips: boolean }[] }}
 */
export function layout(tickets) {
  const byNumber = new Map(tickets.map((t) => [t.n, t]));
  const blockers = (t) => [...new Set(t.blockedBy)].filter((n) => n !== t.n && byNumber.has(n));
  const cols = new Map();
  const column = (t) => {
    if (!cols.has(t.n)) {
      // The mark ends a cycle of blocked-by links.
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
