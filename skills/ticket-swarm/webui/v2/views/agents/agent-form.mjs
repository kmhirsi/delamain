import { h, icon } from '../../shell/dom.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

const PROVIDER_LABEL = { claude: 'Claude Code', antigravity: 'Antigravity' };

export const only = (id, text = 'only', why = null) =>
  h(
    'span',
    {
      class: 'ae-only',
      title: why ?? `Only ${PROVIDER_LABEL[id] ?? id} has this setting. With another Provider the setting is ignored.`,
    },
    icon(`provider-${id}`),
    ` ${text}`,
  );

export function field(label, control, { hint = null, path = null, tag = 'label' } = {}) {
  const small = hint ? h('small', {}, ...[hint].flat().filter(Boolean)) : null;
  return h(
    tag,
    { class: 'field ae-field', 'data-size': 'small', 'data-field': path },
    h('span', {}, label),
    control,
    small,
  );
}

export function textBox(value, { set, unit = null, placeholder = null, disabled = false, name = null } = {}) {
  const input = h('input', { placeholder, disabled, spellcheck: 'false', autocomplete: 'off', 'aria-label': name });
  input.value = value ?? '';
  input.addEventListener('input', () => set(input.value));
  return h('span', { class: 'field-box ae-inp' }, input, unit ? h('em', {}, unit) : null);
}

export function choice(value, options, set, { disabled = false, name = null } = {}) {
  const held = value ?? '';
  const all = options.some(([v]) => v === held) ? options : [[held, held], ...options];
  const el = h(
    'select',
    { disabled, 'aria-label': name },
    ...all.map(([v, label]) => h('option', { value: v }, label)),
  );
  el.value = held;
  el.addEventListener('change', () => set(el.value));
  return el;
}

export function toggle(on, label, { hint = null, right = null, set, path = null, disabled = false }) {
  const input = h('input', { type: 'checkbox', checked: on, disabled });
  input.checked = on;
  input.addEventListener('change', () => set(input.checked));
  const words = h('span', {}, h('b', {}, label), hint ? h('small', {}, ...[hint].flat().filter(Boolean)) : null);
  return h(
    'label',
    { class: 'switch', 'data-fill': true, 'data-field': path },
    input,
    words,
    right ? h('span', { class: 'ae-right' }, right) : null,
  );
}

export function segments(options, value, pick, label) {
  const buttons = options.map(([v, text]) => {
    const el = h('button', { type: 'button', 'aria-pressed': String(v === value), 'data-seg': v }, text);
    el.addEventListener('click', () => pick(v));
    return el;
  });
  return h('span', { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': label }, ...buttons);
}

export function action(
  text,
  click,
  { kind = null, size = 'small', disabled = false, title = null, label = null } = {},
) {
  const el = h(
    'button',
    { type: 'button', class: kind, 'data-size': size, disabled, title, 'aria-label': label },
    ...[text].flat(),
  );
  el.addEventListener('click', click);
  return el;
}

export async function request(url, body = null) {
  const options = body
    ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
    : {};
  try {
    const response = await fetch(url, options);
    const answer = await response.json();
    return response.ok ? answer : { error: refusalWords(answer?.error) };
  } catch (error) {
    return { error: failureOf(error) };
  }
}
