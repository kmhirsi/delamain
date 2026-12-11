// The Provider picker of the Delegate dialog and of a live lane, drawn from `pickerState`.
import { h, icon } from '../../shell/dom.mjs';

/** The "use backup" switch; null with no `toggle` or no backup in `state`. */
function backupSwitch(n, state, toggle) {
  if (!toggle || typeof state.backup !== 'boolean') {
    return null;
  }
  const box = h('input', {
    type: 'checkbox',
    role: 'switch',
    'data-backup': true,
    'aria-label': `Use backup for #${n}`,
    checked: state.backup,
  });
  box.addEventListener('change', () => toggle(box.checked));
  return h('label', { class: 'backup-switch' }, box, 'use backup');
}

/**
 * The elements of the picker of feature `n`; `pick(id)` runs on a choice, `toggle(on)` on the backup switch.
 */
export function providerPicker(n, state, pick, toggle) {
  const buttons = state.options.map((option) => {
    const button = h(
      'button',
      {
        type: 'button',
        'data-provider': option.id,
        'aria-pressed': String(option.id === state.selected),
        disabled: option.disabled,
        title: option.reason,
      },
      icon(`provider-${option.id}`),
      option.label,
    );
    button.addEventListener('click', () => pick(option.id));
    return button;
  });
  const group = h('div', { class: 'seg', role: 'group', 'aria-label': `Provider of #${n}` }, ...buttons);
  const problems = state.options
    .filter((option) => option.reason)
    .map((option) =>
      h('p', {}, `${option.label} is unavailable: ${option.reason}`, option.fix ? h('code', {}, option.fix) : null),
    );
  const models = modelLines(state);
  const modelsNote = modelsNoteOf(state);
  const locked = state.locked ? h('p', {}, icon('lock'), 'Locked until the run is finished') : null;
  const note = state.note ? h('p', {}, state.note) : null;
  const warning = state.warning ? h('p', { class: 'turbo-warning' }, `⚠ ${state.warning}`) : null;
  return h(
    'div',
    { class: 'provider-pick' },
    group,
    backupSwitch(n, state, toggle),
    warning,
    locked,
    ...problems,
    ...models,
    modelsNote,
    note,
  );
}

/** The model lines of a Provider card: label, mapped ID, and a mark on an unlisted one. */
export function modelLines(state) {
  return (state.models ?? []).map((m) =>
    h(
      'p',
      { 'data-model': m.tier },
      `${m.label} (${m.model})`,
      m.listed === false
        ? h(
            'span',
            { class: 'model-unlisted', role: 'img', 'aria-label': 'warning' },
            ` ⚠ ${m.model} is not in the models ${state.cli ?? 'the CLI'} lists`,
          )
        : null,
    ),
  );
}

/** The note under the models when the CLI gave no list. */
export function modelsNoteOf(state) {
  return state.modelsNote ? h('p', { class: 'models-note' }, state.modelsNote) : null;
}
