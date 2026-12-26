import { copyButton } from '../../shell/code-block.mjs';
import { h, icon } from '../../shell/dom.mjs';

export function press(text, run, { cls = null, mark = null } = {}) {
  const el = h('button', { type: 'button', class: cls }, mark && icon(mark), text);
  el.addEventListener('click', async () => {
    el.disabled = true;
    await run();
    el.disabled = false;
  });
  return el;
}

export function confirmPress(text, sure, run) {
  const words = h('span', {}, text);
  const el = press(
    words,
    async () => {
      if (el.dataset.sure === undefined) {
        el.dataset.sure = '';
        words.textContent = sure;
        return;
      }
      await run();
    },
    { cls: 'ghost' },
  );
  return el;
}

export const nowBox = (mark, what, end = '') =>
  h('div', { class: 'mc-now' }, mark, h('span', { class: 'cut', title: what }, what), h('small', {}, end));

export const slot = (...kids) => h('div', { class: 'mc-slot' }, ...kids);

export const download = () =>
  h('a', { class: 'button', href: '/machines/setup', download: '' }, icon('download'), 'Download the setup file');

export const commandBox = (text) =>
  h('div', { class: 'mc-cmd' }, h('code', {}, text), copyButton(text, 'Copy the command'));

export const acts = (...kids) => h('div', { class: 'mc-acts' }, ...kids);

export function stepsOf(names, stateAt, pct) {
  const items = names.map((name, i) => {
    const s = stateAt(i);
    const at = s === 'run';
    const props = { 'data-s': s, style: at ? `--p:${pct}%` : null, 'aria-current': at ? 'step' : null };
    return h('li', props, h('i'), h('span', {}, name));
  });
  return h('ol', { class: 'mc-steps', style: `--n:${names.length}` }, ...items);
}
