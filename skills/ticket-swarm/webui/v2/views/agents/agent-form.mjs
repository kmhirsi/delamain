// The form parts that the agent inspector and the assistant canvas share: a labelled row, a text box with its
// unit, a choice, a switch, a segmented choice and the mark of a Provider. The styles are in `agent-editor.css`.
import { h, icon } from '../../shell/dom.mjs';
import { failureOf, refusalWords } from '../../shell/failure.mjs';

const PROVIDER_LABEL = { claude: 'Claude Code', antigravity: 'Antigravity' };

/**
 * The small mark of a setting that works with one Provider only: its logo and `text`. Its title says why: another
 * Provider has no such setting, or the runner does it for it.
 */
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

/**
 * A row with its label. `path` is the path of the field in the pipeline file, so a check can mark the row;
 * `hint` is a text or a list of texts and nodes. A row whose control is no input is a `div`.
 */
export function field(label, control, { hint = null, path = null, tag = 'label' } = {}) {
  const small = hint ? h('small', {}, ...[hint].flat().filter(Boolean)) : null;
  // A small shell field, laid out as a row of the editor.
  return h(
    tag,
    { class: 'field ae-field', 'data-size': 'small', 'data-field': path },
    h('span', {}, label),
    control,
    small,
  );
}

/** A text box of `value` with its `unit`; `set` takes each typed text. */
export function textBox(value, { set, unit = null, placeholder = null, disabled = false, name = null } = {}) {
  const input = h('input', { placeholder, disabled, spellcheck: 'false', autocomplete: 'off', 'aria-label': name });
  input.value = value ?? '';
  input.addEventListener('input', () => set(input.value));
  return h('span', { class: 'field-box ae-inp' }, input, unit ? h('em', {}, unit) : null);
}

/** A choice of `options` (`[value, label]` pairs). A value that is not in them stays as a choice. */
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

/** A switch with its label, its hint and a text at the right; `set` takes the new state. */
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

/** A segmented choice of `options` (`[value, label]` pairs); `pick` takes the value of the pressed one. */
export function segments(options, value, pick, label) {
  const buttons = options.map(([v, text]) => {
    const el = h('button', { type: 'button', 'aria-pressed': String(v === value), 'data-seg': v }, text);
    el.addEventListener('click', () => pick(v));
    return el;
  });
  return h('span', { class: 'seg', 'data-size': 'small', role: 'group', 'aria-label': label }, ...buttons);
}

/** A shell button of the kind `kind` (`primary`, `ghost` or none), small unless `size` says not, that runs `click`. */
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

/** The answer of a JSON request; a refusal and a failure are `{ error }`. With a `body`, it is a POST. */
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
