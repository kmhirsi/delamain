// The start of the Plan view (SPEC 5.5): the form of a new feature and the saved sessions.
import { h } from '../../shell/dom.mjs';
import { quickForm } from './plan-draft.mjs';
import { titleOf, writing } from './plan-session.mjs';

const PHASE = { thinking: 'Claude writes', asking: 'Waits for you', done: 'Done' };

function saved(sessions) {
  const rows = sessions.map((s) => {
    const when = new Date(s.updatedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
    const count = s.decisions.filter((d) => !d.lookup && d.status === 'settled').length;
    const name = h('b', {}, titleOf(s));
    const chip = h(
      'span',
      { class: 'chip', 'data-tone': s.state === 'done' ? 'green' : 'blue', 'data-state': s.state },
      PHASE[s.state] ?? s.state,
    );
    const facts = h('small', {}, `${count} answers · $${(s.costUsd ?? 0).toFixed(2)} · ${when}`);
    const link = h('a', { href: `#plan/${s.id}` }, name, chip, facts);
    return h('li', {}, link);
  });
  return h(
    'section',
    { class: 'plan-saved' },
    h('h2', {}, 'Saved sessions'),
    rows.length > 0
      ? h('ul', {}, ...rows)
      : h('p', { class: 'empty plan-note', 'data-size': 'line' }, 'No saved session.'),
  );
}

function newFeature({ state, start }) {
  const box = h('textarea', {
    id: 'plan-idea',
    'data-item': 'idea',
    rows: 4,
    maxlength: 8000,
    placeholder: 'What do you want to build?',
  });
  box.value = state.idea;
  box.addEventListener('input', () => {
    state.idea = box.value;
  });
  const form = h(
    'form',
    { class: 'plan-new' },
    h('label', { for: 'plan-idea' }, 'The idea'),
    box,
    h('button', { type: 'submit', class: 'primary', 'data-item': 'start' }, 'Start the grill session'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    void start();
  });
  return form;
}

export function index(ui, sessions) {
  const first = ui.state.starting ? writing('Claude writes the first round.') : newFeature(ui);
  return h('div', { class: 'plan-index' }, h('h1', {}, 'New feature'), first, quickForm(ui), saved(sessions));
}
