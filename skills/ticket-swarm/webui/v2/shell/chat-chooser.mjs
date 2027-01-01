import { chatOptions } from './chat-feed.mjs';
import { optRow } from './chat-box.mjs';
import { h, icon } from './dom.mjs';
import { place } from './drag.mjs';
import { KINDS } from './plain-model.mjs';

const MENU = 'chat-menu';
const WIDTH = 340;
const EDGE = 8;
const COMMANDS = { claude: 'claude', antigravity: 'agy' };
let near = null;

function named(name, el) {
  el.dataset.row = name;
  return el;
}

export function opensChooser(button) {
  button.setAttribute('popovertarget', MENU);
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => {
    near = button;
  });
  return button;
}

const head = (words) => h('div', { class: 'ck-pop-title' }, h('span', {}, words));

const providerOf = (id) => chatOptions()?.providers.find((provider) => provider.id === id);
const whyMissing = (id) => {
  const known = providerOf(id);
  return known?.ready === false ? known.why : null;
};

function terminalRow({ reason, start }) {
  const ready = Object.keys(KINDS).filter((id) => whyMissing(id) === null);
  const off = reason ?? (ready.length === 0 ? whyMissing('claude') : null);
  const word = (id) => {
    const why = off ?? whyMissing(id);
    const el = h(
      'button',
      {
        type: 'button',
        class: 'plain-word',
        role: 'option',
        'aria-label': `Start ${COMMANDS[id]} in a terminal`,
        title: why,
        disabled: why !== null,
      },
      COMMANDS[id],
    );
    el.addEventListener('click', () => start(id));
    return el;
  };
  const all = h('button', {
    type: 'button',
    class: 'ck-opt',
    role: 'option',
    'aria-label': off ? `In a terminal. ${off}` : `In a terminal: ${COMMANDS[ready[0]]}`,
    disabled: off !== null,
  });
  all.addEventListener('click', () => start(ready[0]));
  const note = off ? [off] : ['The real ', word('claude'), ' or ', word('antigravity'), ', in the panel below'];
  return h(
    'div',
    { class: 'plain-term', 'data-off': off ? '' : null },
    all,
    h('span', { class: 'ck-ico' }, icon('terminal')),
    h('span', { class: 'ck-opt-text' }, h('strong', {}, 'In a terminal'), h('span', {}, ...note)),
  );
}

export function chatChooser(menu, { plain, delamain, feature, terminal }) {
  let reason = 'Looking for the terminal.';
  const row = (mark, title, note, run, disabled = false) =>
    optRow({ lead: h('span', { class: 'ck-ico' }, icon(mark)), title, note, disabled }, () => {
      menu.hidePopover();
      run();
    });

  const inTerminal = () =>
    terminalRow({
      reason,
      start: (id) => {
        menu.hidePopover();
        terminal.start(id);
      },
    });

  async function askTerminal() {
    const now = await terminal.refusal();
    if (now !== reason) {
      reason = now;
      menu.querySelector('.plain-term')?.replaceWith(inTerminal());
    }
  }

  function plainRow([id, { name, about }]) {
    const why = whyMissing(id);
    return row(`provider-${id}`, name, why ?? about, () => plain(id), why !== null);
  }

  function draw() {
    menu.replaceChildren(
      named('delamain', row('eye', 'Delamain', 'Sees the page you are on and can act in the app', delamain)),
      named('feature', row('plus', 'New feature', 'Go straight to planning, without a chat', feature)),
      h('hr'),
      head('Plain chats, only the repo'),
      ...Object.entries(KINDS).map(plainRow),
      inTerminal(),
    );
    const at = near?.getBoundingClientRect();
    if (at) {
      place(menu, {
        x: Math.max(EDGE, Math.min(at.left, document.documentElement.clientWidth - WIDTH - EDGE)),
        y: at.bottom + EDGE,
      });
    }
  }

  menu.addEventListener('beforetoggle', (event) => {
    if (event.newState === 'open') {
      draw();
      void askTerminal();
    }
  });
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'open') {
      menu.querySelector('.ck-opt:not(:disabled)')?.focus();
    }
  });
  menu.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) {
      event.preventDefault();
      const rows = [...menu.querySelectorAll('.ck-opt:not(:disabled)')];
      rows[(rows.indexOf(document.activeElement) + step + rows.length) % rows.length].focus();
    }
  });
}
