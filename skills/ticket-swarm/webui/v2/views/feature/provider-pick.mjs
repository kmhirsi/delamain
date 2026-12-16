import { h, icon } from '../../shell/dom.mjs';

export const TURBO_WARNING = 'Turbo: every action is approved, only the deny list is refused.';

function noteOf(provider) {
  const { interactivePermissions, proactiveUsage } = provider?.capabilities ?? {};
  const gaps = [
    interactivePermissions === false ? 'no permission prompts' : null,
    proactiveUsage === false ? 'no usage checks' : null,
  ].filter(Boolean);
  return gaps.length > 0 ? `${provider.displayName}: ${gaps.join(' and ')}.` : null;
}

export function pickerState(input) {
  const { providers = [], defaultProvider, lockedProvider = null, selected = null } = input;
  const backup = input.backup ?? input.defaultBackup;
  const known = (id) => providers.some((p) => p.id === id);
  const chosen = lockedProvider ?? (known(selected) ? selected : defaultProvider);
  const current = providers.find((p) => p.id === chosen);
  const locked = Boolean(lockedProvider);
  return {
    selected: chosen,
    locked,
    options: providers.map((p) => ({
      id: p.id,
      label: p.displayName,
      disabled: !p.available || (locked && p.id !== lockedProvider),
      reason: p.available ? null : p.reason,
      fix: p.available ? null : p.fix,
    })),
    note: noteOf(current),
    cli: current?.displayName,
    models: current?.models ?? [],
    modelsNote:
      current?.modelsSource === 'defaults' ? `Built-in model names: ${current.displayName} gave no model list` : null,
    canStart: Boolean(current?.available),
    ...(backup !== undefined && { backup: Boolean(backup) }),
    ...(current?.mode === 'turbo' && { warning: TURBO_WARNING }),
  };
}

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
  box.addEventListener('change', async () => {
    const wanted = box.checked;
    if ((await toggle(wanted)) === false) {
      box.checked = !wanted;
    }
  });
  return h('label', { class: 'switch' }, box, h('span', {}, 'use backup'));
}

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
  const warning = state.warning ? h('p', { class: 'banner', role: 'note' }, `⚠ ${state.warning}`) : null;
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

export function modelsNoteOf(state) {
  return state.modelsNote ? h('p', { class: 'models-note' }, state.modelsNote) : null;
}
