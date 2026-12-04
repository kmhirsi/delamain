// The Provider picker next to Start swarm, drawn from `pickerState`.
import { h, icon } from './dom.mjs';

/** The elements of the picker of feature `n`; `pick(id)` runs on a choice. */
export function providerPicker(n, state, pick) {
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
  const locked = state.locked ? h('p', {}, icon('lock'), 'Locked until the run is finished') : null;
  const note = state.note ? h('p', {}, state.note) : null;
  const warning = state.warning ? h('p', { class: 'turbo-warning' }, `⚠ ${state.warning}`) : null;
  return h('div', { class: 'provider-pick' }, group, warning, locked, ...problems, note);
}
