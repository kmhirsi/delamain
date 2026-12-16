import { matchCommands } from './commands.mjs';
import { h } from './dom.mjs';

const SHOWN = 50;

function build() {
  const input = h('input', {
    type: 'text',
    role: 'combobox',
    'aria-label': 'Go to a ticket or run a command',
    'aria-controls': 'command-list',
    'aria-expanded': 'true',
    placeholder: 'Go to a ticket or run a command',
    autocomplete: 'off',
    spellcheck: 'false',
  });
  const list = h('div', { id: 'command-list', role: 'listbox', 'aria-label': 'Commands' });
  const dialog = h('dialog', { class: 'dialog command-box', 'aria-label': 'Command box' }, input, list);
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) {
      dialog.close();
    }
  });
  document.body.append(dialog);
  return { dialog, input, list };
}

function mark({ input, list }, chosen) {
  for (const [i, option] of [...list.querySelectorAll('[role="option"]')].entries()) {
    option.setAttribute('aria-selected', String(i === chosen));
    if (i === chosen) {
      input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    }
  }
}

function fill({ input, list }, found, run) {
  input.removeAttribute('aria-activedescendant');
  const options = found.map((command, i) => {
    const option = h('div', { id: `command-${i}`, role: 'option', 'data-id': command.id }, command.label);
    option.addEventListener('click', () => run(command));
    return option;
  });
  list.replaceChildren(...(options.length > 0 ? options : [h('p', {}, 'No match.')]));
}

export function commandBox(model, app) {
  const box = build();
  const { dialog, input } = box;
  let found = [];
  let chosen = 0;

  const run = (command) => {
    dialog.close();
    command?.run(app);
  };
  const search = () => {
    found = matchCommands(input.value, model()).slice(0, SHOWN);
    chosen = 0;
    fill(box, found, run);
    mark(box, chosen);
  };
  const keys = {
    ArrowDown: () => {
      chosen = (chosen + 1) % Math.max(1, found.length);
      mark(box, chosen);
    },
    ArrowUp: () => {
      chosen = (chosen - 1 + found.length) % Math.max(1, found.length);
      mark(box, chosen);
    },
    Enter: () => run(found[chosen]),
    Escape: () => dialog.close(),
  };

  input.addEventListener('input', search);
  input.addEventListener('keydown', (e) => {
    if (Object.hasOwn(keys, e.key)) {
      e.preventDefault();
      keys[e.key]();
    }
  });

  return {
    open() {
      if (!dialog.open) {
        input.value = '';
        dialog.showModal();
        search();
      }
    },
    isOpen: () => dialog.open,
  };
}
