import { h, s } from '../../shell/dom.mjs';
import { placeText } from '../../shell/status.mjs';

const R = 15;
export const RING = 2 * Math.PI * R;
const SPIN_SHARE = 0.25;
const PERIOD_MS = 1600;

const SIZES = new Set(['node', 'mini', 'big']);
const MODES = new Set(['count', 'estimate', 'unknown', 'pass', 'fail', 'waiting']);

const reduced = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export function clockText(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const sec = String(total % 60).padStart(2, '0');
  const min = Math.floor(total / 60);
  return min < 60 ? `${min}:${sec}` : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}:${sec}`;
}

export function etaText(ms) {
  if (!Number.isFinite(ms)) {
    return '';
  }
  const sec = Math.max(0, Math.round(ms / 1000));
  if (sec < 60) {
    return `~${sec}s left`;
  }
  const min = Math.floor(sec / 60);
  return min < 60 ? `~${min}m ${sec % 60}s left` : `~${Math.floor(min / 60)}h ${min % 60}m left`;
}

const modeOf = (gate) => (MODES.has(gate?.mode) ? gate.mode : 'unknown');

export function gateText(gate) {
  const mode = modeOf(gate);
  const pct = Math.round(Number(gate?.pct) || 0);
  const texts = { count: `${pct}%`, estimate: `~${pct}%`, unknown: clockText(gate?.elapsedMs), pass: '✓', fail: '✗' };
  return { ...texts, waiting: '⧗' }[mode];
}

const lineText = (gate) => (Number.isInteger(gate?.ahead) ? `${placeText(gate.ahead)} in line` : 'waiting');

function subText(gate) {
  const mode = modeOf(gate);
  if (mode === 'count') {
    return `${gate.done}/${gate.total} files`;
  }
  if (mode === 'estimate') {
    return etaText(gate.eta) || 'estimated';
  }
  if (mode === 'pass') {
    return gate.total ? `${gate.total} passed` : 'passed';
  }
  if (mode === 'waiting') {
    return lineText(gate);
  }
  return mode === 'fail' ? 'failed' : 'no past run';
}

export function arcShare(gate) {
  const mode = modeOf(gate);
  if (mode === 'pass' || mode === 'waiting') {
    return 1;
  }
  if (mode === 'unknown') {
    return SPIN_SHARE;
  }
  return Math.max(0, Math.min(100, Number(gate?.pct) || 0)) / 100;
}

function labelOf(gate) {
  const mode = modeOf(gate);
  const what = {
    count: `${gateText(gate)} done`,
    estimate: `about ${Math.round(Number(gate?.pct) || 0)}% done`,
    unknown: `running for ${clockText(gate?.elapsedMs)}`,
    pass: 'passed',
    fail: 'failed',
  }[mode];
  if (mode === 'waiting') {
    return `Waiting in the test queue: ${lineText(gate)}`;
  }
  return `Runner testing${gate?.cmd ? ` ${gate.cmd}` : ''}: ${what}`;
}

const flask = () =>
  s(
    'g',
    { class: 'fl' },
    s('path', {
      class: 'flask',
      d: 'M15.5 10.5h5M16.3 10.5v4.2l-3.6 7.2a1.4 1.4 0 0 0 1.25 2h8.1a1.4 1.4 0 0 0 1.25-2l-3.6-7.2v-4.2',
    }),
    s('path', { class: 'liquid', d: 'M13.6 21h8.8l.7 1.3a.9.9 0 0 1-.8 1.3h-8.6a.9.9 0 0 1-.8-1.3z' }),
    s('circle', { class: 'bubble', cx: '16.6', cy: '20', r: '.8' }),
    s('circle', { class: 'bubble b2', cx: '18.8', cy: '20.5', r: '.6' }),
    s('circle', { class: 'bubble b3', cx: '17.8', cy: '19.6', r: '.5' }),
  );

export function gateMark(gate, { size = 'node' } = {}) {
  const arc = s('circle', { class: 'arc', cx: '18', cy: '18', r: String(R), 'stroke-dasharray': RING.toFixed(2) });
  const svg = s(
    'svg',
    { viewBox: '0 0 36 36', 'aria-hidden': 'true' },
    s('circle', { class: 'track', cx: '18', cy: '18', r: String(R) }),
    arc,
    flask(),
  );
  const text = h('b', { class: 'gate-text' });
  const sub = h('span', { class: 'gate-sub' });
  const el = h(
    'span',
    { 'data-size': SIZES.has(size) ? size : 'node', role: 'img' },
    svg,
    h('span', { class: 'center' }, text, sub),
  );
  el.style?.setProperty('--phase', `-${Date.now() % PERIOD_MS}ms`);
  return updateGateMark(el, gate);
}

export function updateGateMark(el, gate) {
  const mode = modeOf(gate);
  const still = reduced();
  const moving = !still && ['count', 'estimate', 'unknown'].includes(mode);
  const turning = !still && mode === 'waiting';
  const classes = ['gate', mode, moving ? 'bubbles' : null, moving && mode === 'unknown' ? 'spin' : null];
  classes.push(turning ? 'turn' : null);
  el.setAttribute('class', classes.filter(Boolean).join(' '));
  if (mode === 'pass' || mode === 'fail') {
    el.setAttribute('data-end', mode);
  } else if (el.getAttribute('data-end') && el.getAttribute('data-end-mode') !== mode) {
    el.removeAttribute('data-end');
  }
  el.setAttribute('data-mode', mode);
  el.setAttribute('data-pct', String(Math.round(Number(gate?.pct) || 0)));
  const label = labelOf(gate);
  el.setAttribute('aria-label', label);
  el.setAttribute('title', label);
  const arc = el.querySelector('.arc');
  const share = arcShare(gate);
  arc?.setAttribute('stroke-dashoffset', (RING * (1 - share)).toFixed(2));
  arc?.setAttribute('data-length', (RING * share).toFixed(2));
  const text = el.querySelector('.gate-text');
  if (text) {
    text.textContent = gateText(gate);
  }
  const sub = el.querySelector('.gate-sub');
  if (sub) {
    sub.textContent = subText(gate);
  }
  return el;
}

const kept = new Map();

export function keptGateMark(key, gate, { size = 'node' } = {}) {
  const id = `${key}|${size}`;
  const old = kept.get(id);
  if (old) {
    return updateGateMark(old, gate);
  }
  const el = gateMark(gate, { size });
  kept.set(id, el);
  return el;
}

export function dropGateMark(key, { size = 'node' } = {}) {
  kept.delete(`${key}|${size}`);
}
