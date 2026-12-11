// The menu of the status bar badge: it changes the default Provider of the repo.
import { h, icon } from './dom.mjs';
import { pickerState } from '../views/feature/provider-pick.mjs';
import { modelLines, modelsNoteOf } from '../views/feature/provider-picker.mjs';

const NOTE =
  'A change edits docs/agents/board.json, a file in git: it applies to everyone once committed. ' +
  'Saved runs and chats keep their Provider.';

/** What each menu shows: a new draw with the same data would take the focus away. */
const drawn = new WeakMap();

function optionButton(menu, option, selected, post) {
  const current = option.id === selected;
  const button = h(
    'button',
    { type: 'button', 'data-provider': option.id, 'aria-pressed': String(current), disabled: option.disabled },
    icon(`provider-${option.id}`),
    option.label,
  );
  button.addEventListener('click', () => {
    (menu.closest?.('[popover]') ?? menu).hidePopover();
    if (!current) {
      void post('/settings', { provider: option.id });
    }
  });
  return button;
}

/** Draws the Providers of `model` in `menu`; `post(path, body)` sends the choice. */
export function drawProviderMenu(menu, model, post) {
  const { providers = [], defaultProvider } = model ?? {};
  const seen = JSON.stringify([providers, defaultProvider]);
  if (drawn.get(menu) === seen) {
    return;
  }
  drawn.set(menu, seen);
  const state = pickerState({ providers, defaultProvider });
  const { options, selected, warning } = state;
  const buttons = options.map((option) => optionButton(menu, option, selected, post));
  const problems = options
    .filter((option) => option.reason)
    .map((option) =>
      h('p', {}, `${option.label} is unavailable: ${option.reason}`, option.fix ? h('code', {}, option.fix) : null),
    );
  const group = h('div', { class: 'seg', role: 'group', 'aria-label': 'Default Provider' }, ...buttons);
  const turbo = warning ? h('p', { class: 'turbo-warning' }, `⚠ ${warning}`) : null;
  menu.replaceChildren(
    h(
      'div',
      { class: 'provider-pick' },
      group,
      turbo,
      ...problems,
      ...modelLines(state),
      modelsNoteOf(state),
      h('p', {}, NOTE),
    ),
  );
}
