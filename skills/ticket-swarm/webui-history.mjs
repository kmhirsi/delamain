// The round history of a ticket, for the Web UI view model. `history.mjs` records it.

/**
 * @typedef {{ round: number, tier: { model: string, effort: string },
 *   verdict: 'pass' | 'fail' | 'soft' | 'running', stage: 'build' | 'merge' | 'gates' | 'review' | null,
 *   startedAt: string, endedAt: string | null,
 *   agents: { role: string, model: string, effort: string, ms: number, costUsd: number }[],
 *   gates: { cmd: string, ok: boolean, ms: number }[],
 *   findings: { role: string, severity: string | null, text: string }[] }} Round
 */

/**
 * The rounds of a ticket, oldest first. A state of an older run has none.
 * @returns {Round[]}
 */
export function roundHistory(ticketState) {
  return Array.isArray(ticketState?.history) ? ticketState.history : [];
}
