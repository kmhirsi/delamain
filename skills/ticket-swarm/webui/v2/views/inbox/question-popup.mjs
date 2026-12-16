import { h } from '../../shell/dom.mjs';
import { renderMarkdown } from '../../shell/markdown.mjs';

const STORE = 'webui.v2.popped';
const open = { id: null, dialog: null };

function load() {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(STORE)) ?? []);
  } catch {
    return new Set();
  }
}

const shown = load();

function remember(id) {
  shown.add(id);
  try {
    sessionStorage.setItem(STORE, JSON.stringify([...shown]));
  } catch {}
}

function waitNote(item) {
  if (!item.deadline) {
    return 'The chat waits for your answer.';
  }
  const at = new Date(item.deadline).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `With no answer, "${item.fallback}" is taken at ${at}.`;
}

function option(answer, item, pick) {
  const button = h('button', { type: 'button', class: 'question-option' });
  button.append(h('span', { class: 'question-label' }, answer.label));
  if (answer.label === item.fallback) {
    button.classList.add('primary');
    button.append(h('small', { class: 'question-default' }, item.deadline ? 'Default' : 'Suggested'));
  }
  button.addEventListener('click', () => pick(answer));
  return button;
}

function show(item, post) {
  const pick = (answer) => {
    open.dialog?.close();
    void post('/action', answer.action);
  };
  const later = h('button', { type: 'button', class: 'ghost question-later' }, 'Answer later');
  const body = h(
    'form',
    { method: 'dialog' },
    h('header', {}, h('small', {}, 'The orchestrator asks'), h('h2', {}, `Question: ${item.title}`)),
    h('div', { class: 'question-text orch-md', tabindex: 0 }, ...renderMarkdown(String(item.detail ?? ''))),
    h(
      'div',
      { class: 'question-options', role: 'group', 'aria-label': 'Answers' },
      ...item.answers.map((a) => option(a, item, pick)),
    ),
    h('footer', {}, h('p', { class: 'question-note' }, waitNote(item)), later),
  );
  const dialog = h(
    'dialog',
    { class: 'dialog ask question-popup', 'aria-label': 'Question', 'data-id': item.id },
    body,
  );
  later.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    dialog.remove();
    open.id = null;
    open.dialog = null;
  });
  open.id = item.id;
  open.dialog = dialog;
  remember(item.id);
  document.body.append(dialog);
  dialog.show();
}

export function popQuestions(model, post, route = {}) {
  const items = model?.inbox ?? [];
  const there = route.view === 'map' || (route.view === 'feature' && route.query?.tab === 'orch');
  if (open.dialog && (there || !items.some((i) => i.id === open.id))) {
    open.dialog.close();
  }
  if (there) {
    return;
  }
  if (open.dialog || document.querySelector('dialog[open]')) {
    return;
  }
  const next = items
    .filter((i) => i.popup && !shown.has(i.id))
    .toSorted((a, b) => String(a.at).localeCompare(String(b.at)))[0];
  if (next) {
    show(next, post);
  }
}
