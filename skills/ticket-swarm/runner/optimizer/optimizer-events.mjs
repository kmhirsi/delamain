// The optimizer's events of a run, `<key>.optimizer.jsonl`, and the rows the Web UI draws from them. The runner
// writes them; the runner and the Web UI read them.
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { readLines } from '../files.mjs';

/**
 * `start`: the optimizer began for `ticket` on `trigger` (`reason`). `answer` (same `id`): what it said, with its
 * `reasons`, the new `children` or `model`, its `costUsd` and `before` (what an undo restores). `answer` is
 * `failed` when its agent gave none. `undo` (same `id`): the owner took the answer back.
 * @typedef {{ t: string, event: 'start' | 'answer' | 'undo', id: string, ticket: number, trigger?: string,
 *   reason?: string, answer?: 'split' | 'replan' | 'keep' | 'failed', reasons?: string, children?: number[],
 *   model?: string | null, costUsd?: number, applied?: boolean,
 *   before?: { planned: string | null, restart: { model: string, at: number } | null } }} OptimizerEvent
 */

export const eventsFile = (dir, key) => path.join(dir, `${key}.optimizer.jsonl`);

/** @returns {OptimizerEvent[]} */
export const readEvents = (dir, key) => readLines(eventsFile(dir, key));

export function writeEvent(dir, key, event) {
  mkdirSync(dir, { recursive: true });
  appendFileSync(eventsFile(dir, key), `${JSON.stringify({ t: new Date().toISOString(), ...event })}\n`);
}

/** The start events with no answer yet. */
export function openStarts(events) {
  const answered = new Set(events.filter((e) => e.event === 'answer').map((e) => e.id));
  return events.filter((e) => e.event === 'start' && !answered.has(e.id));
}

/** True when the runner started work on a ticket with state `T`. */
export const started = (T) => Boolean(T && ((T.phase && T.phase !== 'new') || T.rounds));

/** True when `row` changed its ticket and was not taken back. */
const changes = (r) => r.applied && (r.answer === 'split' || r.answer === 'replan') && !r.undone;

/**
 * True while the answer of `row` can be taken back: a split while no new child has started, a replan while its
 * ticket is not finished. A later applied answer for the same ticket comes first.
 */
function undoable(row, rows, tickets) {
  if (!changes(row) || rows.slice(rows.indexOf(row) + 1).some((r) => r.ticket === row.ticket && changes(r))) {
    return false;
  }
  if (row.answer === 'split') {
    return row.children.every((n) => !started(tickets[n]));
  }
  return !['done', 'closed'].includes(tickets[row.ticket]?.phase);
}

/**
 * One row per answer, oldest first. `tickets` are those of the run state. `undo` is the `POST /action` request
 * that takes the answer back, null when that is not possible.
 * @param {OptimizerEvent[]} events
 * @param {{ key: string, tickets?: Record<string, { phase?: string, rounds?: number }> }} run
 */
export function optimizerRows(events, { key, tickets = {} }) {
  const undone = new Set(events.filter((e) => e.event === 'undo').map((e) => e.id));
  const rows = events
    .filter((e) => e.event === 'answer' && e.answer !== 'failed')
    .map((e) => {
      const start = events.find((s) => s.event === 'start' && s.id === e.id);
      return {
        type: 'optimizer',
        t: e.t ?? null,
        id: e.id,
        key,
        ticket: e.ticket,
        trigger: e.trigger ?? start?.trigger ?? null,
        reason: e.reason ?? start?.reason ?? null,
        answer: e.answer,
        reasons: e.reasons ?? '',
        children: e.children ?? [],
        model: e.model ?? null,
        costUsd: e.costUsd ?? 0,
        applied: e.applied !== false,
        undone: undone.has(e.id),
      };
    });
  return rows.map((row) => {
    const args = { ticket: row.ticket, id: row.id };
    return Object.assign({}, row, { undo: undoable(row, rows, tickets) ? { key, action: 'undo', args } : null });
  });
}
