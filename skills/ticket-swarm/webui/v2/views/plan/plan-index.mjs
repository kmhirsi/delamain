import { h } from '../../shell/dom.mjs';
import { ago } from '../../shell/run-panel.mjs';
import { quickForm } from './plan-draft.mjs';
import { lensesIn } from './plan-lenses.mjs';
import { asking, label, titleOf, writing } from './plan-session.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function standing(s) {
  if (s.error) {
    return { tone: 'red', text: 'Stopped' };
  }
  if (s.published) {
    const made = s.published.created?.length ?? 0;
    return { tone: 'green', text: made > 0 ? `${plural(made, 'ticket')} on the board` : 'On the board' };
  }
  if (s.state === 'thinking') {
    return { tone: 'blue', text: 'The planner writes' };
  }
  const waiting = asking(s)[0];
  if (waiting) {
    return { tone: 'amber', text: `${label(s, waiting)} asks you` };
  }
  if (s.draft) {
    const parts = lensesIn(s);
    const signed = parts.filter((lens) => s.signoff?.[lens] === true).length;
    return parts.length > 0 && signed === parts.length
      ? { tone: 'green', text: 'Ready for the board' }
      : { tone: 'blue', text: `Review · ${signed} of ${parts.length} signed` };
  }
  return { tone: 'blue', text: 'Draft to write' };
}

function factsOf(s, now) {
  const questions = s.decisions.filter((d) => !d.lookup);
  const decided = questions.filter((d) => d.status === 'settled').length;
  const facts = [`$${(s.costUsd ?? 0).toFixed(2)}`, ago(s.updatedAt, now)];
  return (questions.length > 0 && decided < questions.length ? [`${decided} of ${questions.length} decided`] : [])
    .concat(facts)
    .join(' · ');
}

export function plans(sessions, now = Date.now()) {
  const rows = sessions.map((s) => {
    const { tone, text } = standing(s);
    return h(
      'li',
      {},
      h(
        'a',
        { href: `#plan/${s.id}` },
        h('b', {}, titleOf(s)),
        h('span', { class: 'chip', 'data-tone': tone, 'data-state': s.state }, text),
        h('small', {}, factsOf(s, now)),
      ),
    );
  });
  return h(
    'section',
    { class: 'plan-saved', 'aria-label': 'Your plans' },
    h('h2', {}, 'Your plans'),
    rows.length > 0 ? h('ul', {}, ...rows) : h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'No plan yet.'),
  );
}

function ideaBox({ state, start }) {
  const box = h('textarea', {
    id: 'plan-idea',
    'data-item': 'idea',
    rows: 4,
    maxlength: 8000,
    'aria-label': 'The idea',
    placeholder: 'A dark mode for the app, with a switch in Settings',
  });
  box.value = state.idea;
  box.addEventListener('input', () => {
    state.idea = box.value;
  });
  const form = h(
    'form',
    { class: 'plan-new' },
    box,
    h(
      'div',
      { class: 'plan-new-foot' },
      h('small', {}, 'Enter to start · Shift+Enter for a new line'),
      h('button', { type: 'submit', class: 'primary', 'data-item': 'start' }, 'Start planning'),
    ),
  );
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (state.idea.trim()) {
      void start();
    }
  });
  return form;
}

function other(ui) {
  const open = Boolean(ui.state.quickOpen);
  const toggle = h(
    'button',
    { type: 'button', 'data-item': 'quick-open', 'aria-expanded': String(open) },
    open ? 'Plan with the planner instead' : 'Write one ticket myself',
  );
  toggle.addEventListener('click', () => {
    ui.state.quickOpen = !open;
    ui.redraw();
  });
  return h('div', { class: 'plan-or' }, h('span', {}, 'Or'), toggle);
}

export function index(ui, sessions) {
  const { state } = ui;
  const head = [
    h('h1', {}, state.quickOpen ? 'Write one ticket' : 'What do you want to build?'),
    h(
      'p',
      { class: 'plan-lede' },
      state.quickOpen
        ? 'One ticket straight to the board, with no planning round.'
        : 'The planner asks a few questions, then drafts the spec and the tickets. Nothing goes on the board before you sign.',
    ),
  ];
  const first = state.starting
    ? writing('Claude writes the first round.')
    : state.quickOpen
      ? quickForm(ui)
      : ideaBox(ui);
  return h('div', { class: 'plan-index' }, ...head, first, state.starting ? null : other(ui), plans(sessions));
}
