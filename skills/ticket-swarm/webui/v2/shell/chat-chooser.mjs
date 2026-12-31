import { chatOptions } from './chat-feed.mjs';
import { optRow } from './chat-box.mjs';
import { h, icon } from './dom.mjs';
import { place } from './drag.mjs';
import { KINDS } from './plain-model.mjs';

const MENU = 'chat-menu';
const WIDTH = 340;
const EDGE = 8;
let near = null;

export function opensChooser(button) {
  button.setAttribute('popovertarget', MENU);
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => {
    near = button;
  });
  return button;
}

const head = (words) => h('div', { class: 'ck-pop-title' }, h('span', {}, words));

export function chatChooser(menu, { plain, delamain, terminal = null }) {
  const row = (mark, title, note, run, disabled = false) =>
    optRow({ lead: h('span', { class: 'ck-ico' }, icon(mark)), title, note, disabled }, () => {
      menu.hidePopover();
      run();
    });

  function plainRow([id, { name, about }]) {
    const known = chatOptions()?.providers.find((provider) => provider.id === id);
    const missing = known?.ready === false;
    return row(`provider-${id}`, name, missing ? known.why : about, () => plain(id), missing);
  }

  function draw() {
    menu.replaceChildren(
      head('New plain chat, only the repo'),
      ...Object.entries(KINDS).map(plainRow),
      ...(terminal
        ? [h('hr'), row('terminal', 'In a terminal', 'The real claude or agy, in the panel below', terminal)]
        : []),
      h('hr'),
      head('With Delamain'),
      row('eye', 'Delamain', 'Sees the page you are on and can act in the app', delamain),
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
