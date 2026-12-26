import { s } from './dom.mjs';

const LIT = 'M1.25 3.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1.25h-4a1 1 0 0 0-1 1V11h-6a1 1 0 0 1-1-1z';
const LINES = ['M7.75 11h-5.5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v.75', 'M6 11v2.5M4.25 13.5h3.5'];
const PHONE = { x: '10', y: '6.5', width: '4.5', height: '7.5', rx: '1' };

export function remoteState(remote) {
  if (remote?.error) {
    return 'stopped';
  }
  return remote?.on && remote.state !== 'setup' ? 'on' : 'off';
}

const glyph = () =>
  s(
    'svg',
    { viewBox: '0 0 16 16', 'aria-hidden': 'true' },
    s('path', { class: 'light', d: LIT }),
    s('rect', { class: 'light', ...PHONE }),
    ...LINES.map((d) => s('path', { d })),
    s('rect', PHONE),
  );

export function remoteMark(el, remote) {
  const state = remoteState(remote);
  const why = state === 'stopped' ? remote.error.words : null;
  if (el.dataset.state === undefined) {
    el.replaceChildren(glyph());
  }
  el.dataset.state = state;
  el.setAttribute('href', '#remote');
  el.setAttribute('title', [`Remote control: ${state}`, why].filter(Boolean).join('. '));
  el.setAttribute('aria-label', [`Remote control, ${state}`, why].filter(Boolean).join('. '));
}
