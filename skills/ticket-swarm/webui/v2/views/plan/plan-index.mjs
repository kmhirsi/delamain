import { h, icon, s as svg } from '../../shell/dom.mjs';
import { ago } from '../../shell/run-panel.mjs';
import { undoToast } from '../../shell/toast.mjs';
import { planGroups, shippedParents } from './plan-groups.mjs';
import { quickForm } from './plan-quick.mjs';
import { lensesIn } from './plan-lenses.mjs';
import { asking, label, titleOf, writing } from './plan-session.mjs';
import { sendButton, sendOnEnter, talkComposer, talkHead, talkInput } from '../../shell/talk.mjs';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

const gone = new Set();

export const indexSeen = (model) => [[...gone], shippedParents(model)];

export function standing(s) {
  if (s.error) {
    return 'Stopped';
  }
  if (s.published) {
    const made = s.published.created?.length ?? 0;
    return made > 0 ? `${plural(made, 'ticket')} on the board` : 'On the board';
  }
  if (s.state === 'thinking') {
    return 'The planner writes';
  }
  const waiting = asking(s)[0];
  if (waiting) {
    return `${label(s, waiting)} asks you`;
  }
  if (s.draft) {
    const parts = lensesIn(s);
    const signed = parts.filter((lens) => s.signoff?.[lens] === true).length;
    return parts.length > 0 && signed === parts.length
      ? 'Ready for the board'
      : `Review · ${signed} of ${parts.length} signed`;
  }
  return 'Draft to write';
}

const PIE = {
  1: 'M6 6V1a5 5 0 0 1 5 5z',
  2: 'M6 6V1a5 5 0 0 1 0 10z',
  3: 'M6 6V1a5 5 0 1 1-5 5z',
  4: 'M6 1a5 5 0 1 1 0 10A5 5 0 0 1 6 1z',
};

const pie = (quarters) =>
  svg(
    'svg',
    { class: 'plan-pie', viewBox: '0 0 12 12', 'aria-hidden': 'true' },
    svg('circle', { cx: 6, cy: 6, r: 5 }),
    svg('path', { d: PIE[quarters] }),
  );

function refresh(ui) {
  ui.state.at = 0;
  ui.redraw();
}

function collapse(li, then) {
  const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (still || typeof li.animate !== 'function') {
    then();
    return;
  }
  const height = `${li.getBoundingClientRect().height}px`;
  const frames = [
    { height, opacity: 1 },
    { height: '0px', opacity: 0 },
  ];
  li.animate(frames, { duration: 180, easing: 'ease-out', fill: 'forwards' }).finished.then(then, then);
}

export function removePlan(ui, s, li = null) {
  const { nav } = ui.state;
  if (ui.state.key === s.id) {
    nav.go('#plan');
  }
  const undo = (deleted) => async () => {
    gone.delete(s.id);
    if (await deleted) {
      await nav.post('/plan/undelete', { id: s.id });
    }
    refresh(ui);
  };
  const remove = () => {
    gone.add(s.id);
    ui.redraw();
    const deleted = nav.post('/plan/delete', { id: s.id });
    void deleted.then((ok) => {
      if (ok) {
        undoToast(`Deleted “${titleOf(s)}”`, undo(deleted));
      } else {
        gone.delete(s.id);
      }
      refresh(ui);
    });
  };
  if (li) {
    collapse(li, remove);
  } else {
    remove();
  }
}

function row(ui, s, quarters, now) {
  const what = s.published ? 'Remove from the list. The tickets stay on the board' : 'Delete this draft';
  const bin = h('button', { type: 'button', class: 'plan-bin', title: what, 'aria-label': what }, icon('trash'));
  const li = h(
    'li',
    { 'data-session': s.id },
    h(
      'a',
      { href: `#plan/${s.id}` },
      pie(quarters),
      h('span', {}, titleOf(s)),
      h('span', { class: 'plan-state', 'data-state': s.state }, standing(s)),
      h('small', {}, ago(s.updatedAt, now)),
    ),
    bin,
  );
  bin.addEventListener('click', () => {
    bin.disabled = true;
    removePlan(ui, s, li);
  });
  return li;
}

function foldToggle(ui, count) {
  const open = ui.state.doneOpen;
  const toggle = h(
    'button',
    { type: 'button', class: 'plan-fold', 'data-item': 'done-open', 'aria-expanded': String(open) },
    open ? 'Hide shipped plans' : `Show ${plural(count, 'shipped plan')}`,
  );
  toggle.addEventListener('click', () => {
    ui.state.doneOpen = !ui.state.doneOpen;
    ui.redraw();
  });
  return toggle;
}

function group(ui, { id, name, quarters, sessions }, now) {
  const folded = id === 'shipped' && !ui.state.doneOpen;
  const head = h('h2', { class: 'caps' }, name, h('span', { class: 'plan-count' }, sessions.length));
  return h(
    'div',
    { class: 'plan-group', 'data-group': id },
    folded ? null : head,
    folded ? null : h('ul', {}, ...sessions.map((s) => row(ui, s, quarters, now))),
    id === 'shipped' ? foldToggle(ui, sessions.length) : null,
  );
}

export function plans(ui, sessions, now = Date.now()) {
  const groups = planGroups(
    sessions.filter((s) => !gone.has(s.id)),
    ui.state.model,
  );
  return h('section', { class: 'plan-saved', 'aria-label': 'Your plans' }, ...groups.map((one) => group(ui, one, now)));
}

function ideaBox({ state, start }) {
  const box = talkInput({
    id: 'plan-idea',
    'data-item': 'idea',
    rows: 3,
    'aria-label': 'The idea',
    placeholder: 'A dark mode for the app, with a switch in Settings',
  });
  box.value = state.idea;
  box.addEventListener('input', () => {
    state.idea = box.value;
  });
  const send = sendButton({ type: 'submit', label: 'Start planning' });
  send.setAttribute('data-item', 'start');
  const form = talkComposer({
    tag: 'form',
    input: box,
    send,
    before: talkHead({ role: 'Planner', slot: true }),
    foot: h('small', {}, 'Enter to start · Shift+Enter for a new line'),
    props: { class: 'talk-compose plan-new', 'aria-label': 'Start a plan' },
  });
  sendOnEnter(box, () => form.requestSubmit());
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
