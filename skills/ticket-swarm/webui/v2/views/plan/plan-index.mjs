import { h } from '../../shell/dom.mjs';
import { ago } from '../../shell/run-panel.mjs';
import { quickForm } from './plan-quick.mjs';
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

function row(s, now) {
  const { tone, text } = standing(s);
  return h(
    'li',
    {},
    h(
      'a',
      { href: `#plan/${s.id}` },
      h('span', {}, titleOf(s)),
      h('span', { class: 'chip', 'data-tone': tone, 'data-state': s.state }, text),
      h('small', {}, ago(s.updatedAt, now)),
    ),
  );
}

export function plans(ui, sessions, now = Date.now()) {
  const open = sessions.filter((s) => !s.published);
  const done = sessions.filter((s) => s.published);
  const shown = ui.state.doneOpen ? sessions : open;
  const toggle = h(
    'button',
    { type: 'button', class: 'plan-link', 'data-item': 'done-open' },
    ui.state.doneOpen ? 'Hide them' : 'Show them',
  );
  toggle.addEventListener('click', () => {
    ui.state.doneOpen = !ui.state.doneOpen;
    ui.redraw();
  });
  const onBoard = `${done.length} ${open.length > 0 ? 'more ' : ''}${done.length === 1 ? 'plan is' : 'plans are'} on the board.`;
  return h(
    'section',
    { class: 'plan-saved', 'aria-label': 'Your plans' },
    open.length > 0 ? h('h2', {}, 'Still open') : null,
    shown.length > 0 ? h('ul', {}, ...shown.map((s) => row(s, now))) : null,
    done.length > 0 ? h('p', { class: 'plan-done' }, onBoard, ' ', toggle) : null,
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
  const toggle = h(
    'button',
    { type: 'button', class: 'plan-link', 'data-item': 'quick-open' },
    'Write one ticket yourself',
  );
  toggle.addEventListener('click', () => {
    ui.state.quickOpen = true;
    ui.redraw();
  });
  return h('p', { class: 'plan-or' }, h('span', {}, 'Already know the change?'), toggle);
}

export function index(ui, sessions) {
  const { state } = ui;
  if (state.quickOpen && !state.starting) {
    return h(
      'div',
      { class: 'plan-index' },
      h('h1', {}, 'Write one ticket'),
      h(
        'p',
        { class: 'plan-lede' },
        'For a change you already know. It goes straight to the board, with no planning round.',
      ),
      quickForm(ui),
    );
  }
  return h(
    'div',
    { class: 'plan-index' },
    h('h1', {}, 'What do you want to build?'),
    h(
      'p',
      { class: 'plan-lede' },
      'The planner asks a few questions, then drafts the spec and the tickets. Nothing goes on the board before you sign.',
    ),
    state.starting ? writing('Claude writes the first round.') : ideaBox(ui),
    state.starting ? null : other(ui),
    plans(ui, sessions),
  );
}
