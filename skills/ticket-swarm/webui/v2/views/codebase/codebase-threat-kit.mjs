import { baseName } from './codebase-threats.mjs';
import { h } from '../../shell/dom.mjs';

const REASON_MAX = 300;

export function act(words, press, props = {}) {
  const el = h('button', { type: 'button', ...props }, ...[words].flat());
  el.addEventListener('click', press);
  return el;
}

export const nameOf = (list, id) => {
  const found = list.find((one) => one.id === id);
  return found?.name ?? found?.title;
};

export const placeButton = ({ file, line }, open) =>
  act(line ? `${baseName(file)}:${line}` : baseName(file), () => open(file, line), { class: 'th-place', title: file });

export function wordsForm({ asks, sends, data }, { asking, ask, pending }, submit) {
  const field = h('input', {
    name: 'reason',
    maxlength: String(REASON_MAX),
    required: true,
    autocomplete: 'off',
    'data-keep': 'threat-reason',
  });
  field.value = asking.reason;
  field.addEventListener('input', () => {
    asking.reason = field.value;
  });
  const form = h(
    'form',
    { class: 'th-reason' },
    h('label', { class: 'field' }, asks, field),
    h(
      'div',
      { class: 'th-acts' },
      h('button', { type: 'submit', class: 'primary', disabled: pending, 'data-act': data }, sends),
      act('Cancel', () => ask(null)),
    ),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(field.value);
  });
  return form;
}

export const refusalOf = (id, { refused }) =>
  refused?.id === id ? h('p', { class: 'th-problem', role: 'alert' }, refused.words) : null;
