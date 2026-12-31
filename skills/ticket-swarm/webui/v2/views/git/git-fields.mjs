import { h, icon } from '../../shell/dom.mjs';

const kept = new Map();

export function field(id, tag, props, value) {
  const el = kept.get(id) ?? h(tag, { id, ...props });
  kept.set(id, el);
  if (el.value !== value) {
    el.value = value;
  }
  return el;
}

export const forgetField = (id) => kept.delete(id);

export const finder = (id, value) =>
  h(
    'label',
    { class: 'g-find' },
    icon('search'),
    field(
      id,
      'input',
      {
        type: 'text',
        placeholder: 'Find a branch or a tag',
        'aria-label': 'Find a branch or a tag',
        autocomplete: 'off',
        spellcheck: 'false',
      },
      value,
    ),
  );
