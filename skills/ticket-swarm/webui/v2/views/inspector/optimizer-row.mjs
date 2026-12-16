import { h } from '../../shell/dom.mjs';

export function answerText({ answer, children = [], model }) {
  if (answer === 'split') {
    return `split into ${children.map((n) => `#${n}`).join(' ') || 'sub-tickets'}`;
  }
  return answer === 'replan' ? `replan to ${model}` : 'keep';
}

function undoButton(undo, post) {
  const button = h('button', { type: 'button', 'data-act': 'undo' }, 'Undo');
  button.addEventListener('click', () => {
    button.disabled = true;
    void post('/action', undo);
  });
  return button;
}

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
