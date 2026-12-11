// The card of a question of an orchestrator, in its feed and on its lane: the answers and the time until it decides
// alone. An answered one folds to one line.
import { h } from '../../shell/dom.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';
import { countdown } from './orch-feed.mjs';

let ticking = false;

const waitText = (deadline, fallback) => `Decides "${fallback}" alone in ${countdown(deadline)}`;

/** Counts down every card of the page, once a second. */
function tick() {
  if (ticking) {
    return;
  }
  ticking = true;
  setInterval(() => {
    for (const el of document.querySelectorAll('.q [data-deadline]')) {
      el.textContent = waitText(el.dataset.deadline, el.dataset.fallback);
    }
  }, 1000);
}

function waitLine({ deadline, fallback }) {
  if (!deadline) {
    return h('p', { class: 'q-wait' }, 'Waits for your answer.');
  }
  tick();
  const props = { class: 'q-wait', 'data-deadline': deadline, 'data-fallback': fallback };
  return h('p', props, waitText(deadline, fallback));
}

/**
 * The card of `question` `{ id, text, answers, deadline, fallback, answer? }`; `post` sends the answer, once.
 * @param {(path: string, body: object) => unknown} post
 */
export function questionCard(question, post) {
  const { id, text, answers, answer = null } = question;
  if (answer !== null) {
    const line = [h('span', { class: 'q-text', title: text }, `✓ ${text}`), h('b', {}, answer)];
    return h('div', { class: 'q', 'data-id': id, 'data-state': 'answered' }, ...line);
  }
  const buttons = answers.map(({ label, action }) => {
    const button = h(
      'button',
      { type: 'button', class: label === question.fallback ? 'q-answer primary' : 'q-answer' },
      label,
    );
    button.addEventListener('click', () => {
      for (const other of buttons) {
        other.disabled = true;
      }
      void post('/action', action);
    });
    return button;
  });
  return h(
    'div',
    { class: 'q', 'data-id': id, 'data-state': 'open' },
    h('div', { class: 'q-text orch-md', tabindex: 0 }, ...renderMarkdown(String(text ?? ''))),
    waitLine(question),
    h('div', { class: 'q-answers' }, ...buttons),
  );
}
