import { h } from './dom.mjs';

export const AGENT_TITLE = 'Opens a new Delamain chat with the prompt ready. Nothing is sent until you press Enter.';
const MARK = '/v2/shell/logos/delamain.svg';

export const delamainMark = () => h('img', { class: 'dm', src: MARK, alt: '', 'aria-hidden': 'true' });

export function agentButton(text, prompt, draft, { primary = false, big = false, props = {}, label } = {}) {
  const classes = ['btn', primary && 'primary', 'ag', big && 'big'].filter(Boolean).join(' ');
  const el = h(
    'button',
    { type: 'button', class: classes, title: AGENT_TITLE, ...props },
    delamainMark(),
    label ?? text,
  );
  el.addEventListener('click', () => draft?.(prompt));
  return el;
}
