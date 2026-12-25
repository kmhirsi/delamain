import { h } from './dom.mjs';
import { failureOf } from './failure.mjs';

export const UNDO_MS = 6000;
const FAILED_MS = 12e3;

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

export function notRun(what, error) {
  const el = h('div', { class: 'toast', 'data-tone': 'red' }, `${what} did not run. ${failureOf(error)}`);
  toastBox().append(el);
  setTimeout(() => el.remove(), FAILED_MS);
}
