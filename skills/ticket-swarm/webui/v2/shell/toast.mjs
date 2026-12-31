import { isRemotePage } from './device.mjs';
import { h } from './dom.mjs';
import { failureOf } from './failure.mjs';

export const UNDO_MS = 6000;
const FAILED_MS = 12e3;

const TAKEN = {
  pause: 'Pausing: agents and test runs stop now, and their work is kept.',
  drain: 'Finishing: the running agents finish, then the run ends.',
  resume: 'Resumed.',
  retry: 'Retry started.',
  catchup: 'Catching up with the base branch.',
  human: 'Your answer is on its way.',
  land: 'The landing goes on.',
  split: 'Split asked for: the new tickets show on the board when it is done.',
};

export function takenWords(action) {
  if (action === 'terminal' && isRemotePage(globalThis.location)) {
    return 'Opened in a terminal on your PC.';
  }
  return TAKEN[action] ?? `${action} sent.`;
}

function toastBox() {
  const box = document.querySelector('.toasts');
  if (box) {
    return box;
  }
  const made = h('div', { class: 'toasts', role: 'status' });
  document.body.append(made);
  return made;
}

export function undoToast(text, undo, ms = UNDO_MS) {
  const back = h('button', { type: 'button' }, 'Undo');
  const el = h('div', { class: 'toast toast-undo', 'data-tone': 'plain' }, h('span', {}, text), back);
  const timer = setTimeout(() => el.remove(), ms);
  back.addEventListener('click', () => {
    clearTimeout(timer);
    el.remove();
    void undo();
  });
  toastBox().append(el);
  return el;
}

export function sayToast(text, tone = 'green', ms = FAILED_MS / 2) {
  const el = h('div', { class: 'toast', 'data-tone': tone }, text);
  toastBox().append(el);
  setTimeout(() => el.remove(), ms);
  return el;
}

export function notRun(what, error) {
  const el = h('div', { class: 'toast', 'data-tone': 'red' }, `${what} did not run. ${failureOf(error)}`);
  toastBox().append(el);
  setTimeout(() => el.remove(), FAILED_MS);
}
