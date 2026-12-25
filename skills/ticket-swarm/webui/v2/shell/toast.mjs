import { h } from './dom.mjs';

export const UNDO_MS = 6000;

function toastBox() {
  const box = document.querySelector('.toasts');
  if (box) {
    return box;
  }
  const made = h('div', { class: 'toasts', role: 'status' });
  document.body.append(made);
  return made;
}

export function toast(text, ms = 4000) {
  const el = h('div', { class: 'toast', 'data-tone': 'plain', role: 'status' }, h('span', {}, text));
  setTimeout(() => el.remove(), ms);
  toastBox().append(el);
  return el;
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
