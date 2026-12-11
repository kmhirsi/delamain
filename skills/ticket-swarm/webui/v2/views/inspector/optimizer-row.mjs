// One answer of the optimizer, as the orchestrator feed and the ticket timeline show it. No chat.
import { h } from '../../shell/dom.mjs';

/**
 * A row of `runner/optimizer/optimizer-events.mjs` (`optimizerRows`): `undo` is the `POST /action` request, or null.
 * @typedef {{ type: 'optimizer', t: string | null, id: string, ticket: number, trigger: string | null,
 *   reason: string | null, answer: 'split' | 'replan' | 'keep', reasons: string, children: number[],
 *   model: string | null, costUsd: number, applied: boolean, undone: boolean,
 *   undo: { key: string, action: 'undo', args: { ticket: number, id: string } } | null }} OptimizerRow
 */

/** What the answer did, in words. */
export function answerText({ answer, children = [], model }) {
  if (answer === 'split') {
    return `split into ${children.map((n) => `#${n}`).join(' ') || 'sub-tickets'}`;
  }
  return answer === 'replan' ? `replan to ${model}` : 'keep';
}

function undoButton(undo, post) {
  const button = h('button', { type: 'button', 'data-act': 'undo' }, 'Undo');
  button.addEventListener('click', () => {
    button.disabled = true; // the runner takes it on its next queue scan
    void post('/action', undo);
  });
  return button;
}

/**
 * @param {OptimizerRow} row
 * @param {(path: string, body: object) => unknown} [post]
 */
export function optimizerRow(row, post) {
  const state = row.applied ? (row.undone ? ' · undone' : '') : ' · not applied';
  const trigger = [row.trigger, row.reason].filter(Boolean).join(': ');
  return h(
    'div',
    { class: 'opt-row', 'data-answer': row.answer },
    h('p', {}, h('b', {}, `Optimizer · #${row.ticket}: ${answerText(row)}`), state),
    h('p', { class: 'muted' }, `Trigger ${trigger} · $${(row.costUsd ?? 0).toFixed(2)}`),
    h('p', {}, row.reasons),
    row.undo && post ? undoButton(row.undo, post) : null,
  );
}
