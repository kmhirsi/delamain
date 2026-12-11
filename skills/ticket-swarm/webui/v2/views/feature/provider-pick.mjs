// What the Provider picker of the Delegate dialog and of a live lane shows. No DOM.

/** What the **Turbo** mode of a Provider means. */
export const TURBO_WARNING = 'Turbo: every action is approved, only the deny list is refused.';

/** What a Provider with these `capabilities` does not do; null when it does all. */
function noteOf(provider) {
  const { interactivePermissions, proactiveUsage } = provider?.capabilities ?? {};
  const gaps = [
    interactivePermissions === false ? 'no permission prompts' : null,
    proactiveUsage === false ? 'no usage checks' : null,
  ].filter(Boolean);
  return gaps.length > 0 ? `${provider.displayName}: ${gaps.join(' and ')}.` : null;
}

/**
 * The picker: `lockedProvider` (the saved one of an unfinished run) wins over `selected` (the choice of the
 * operator), which wins over `defaultProvider`. The "use backup" switch (`backup` of the state) is `backup` (the
 * choice of the operator or of the run), else `defaultBackup` of the repo; absent when neither is given.
 */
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
