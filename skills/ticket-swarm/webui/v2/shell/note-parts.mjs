import { h } from './dom.mjs';

export const noteParts = (title, text, ...acts) => [
  h('div', { class: 'setup-note-text' }, h('b', {}, title), h('p', {}, text)),
  h('div', { class: 'setup-note-acts' }, ...acts.filter(Boolean)),
];
