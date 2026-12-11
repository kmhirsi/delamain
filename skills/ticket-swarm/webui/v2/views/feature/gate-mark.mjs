// The gate mark: a ring around a flask with bubbles, while the runner tests a ticket. SPEC sections 4.5 and 4.9.
// The ring fills with the share of the test work done; while the ticket waits for the test lock it is a dashed amber
// ring that turns slowly, with a still flask. A new snapshot updates the same element, so the motion never
// restarts on a redraw. The import has no DOM access, so Node can test it.
import { h, s } from '../../shell/dom.mjs';
import { placeText } from '../../shell/status.mjs';

const R = 15;
/** The length of the ring. */
export const RING = 2 * Math.PI * R;
/** The share of the ring the spinning arc of `unknown` takes. */
const SPIN_SHARE = 0.25;
/** The period of the spin and of the bubbles, in ms: the motion takes its phase from the clock. */
const PERIOD_MS = 1600;

const SIZES = new Set(['node', 'mini', 'big']);
const MODES = new Set(['count', 'estimate', 'unknown', 'pass', 'fail', 'waiting']);

/** Whether the page asks for less motion. */
const reduced = () => Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

/** `0:42`, `12:05`, `1:02:05`. */
export function clockText(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const sec = String(total % 60).padStart(2, '0');
  const min = Math.floor(total / 60);
  return min < 60 ? `${min}:${sec}` : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}:${sec}`;
}

/** `~40s left`, `~1m 40s left`, `~1h 5m left`; empty for no time. */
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

/** The text in the ring: `62%`, `~62%`, the elapsed time, a tick, a cross or an hourglass. */
export function gateText(gate) {
  const mode = modeOf(gate);
  const pct = Math.round(Number(gate?.pct) || 0);
  const texts = { count: `${pct}%`, estimate: `~${pct}%`, unknown: clockText(gate?.elapsedMs), pass: '✓', fail: '✗' };
  return { ...texts, waiting: '⧗' }[mode];
}

/** The place in line of a waiting gate: `2nd in line`; `waiting` with no place. */
const lineText = (gate) => (Number.isInteger(gate?.ahead) ? `${placeText(gate.ahead)} in line` : 'waiting');

/** The line under the text of a big ring. */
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

/** The share of the ring the arc covers, 0 to 1. */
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

/** What the mark says to a screen reader. */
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
    return `Waiting for the test lock: ${lineText(gate)}`;
  }
  return `Runner testing${gate?.cmd ? ` ${gate.cmd}` : ''}: ${what}`;
}

/** The flask with its liquid and three bubbles. */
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

/** The gate mark of `gate` (`gateOf` of `webui-ticket.mjs`), at size `node`, `mini` or `big`. */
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
  // the motion takes its phase from the clock, so a mark drawn again goes on where the last one was
  el.style?.setProperty('--phase', `-${Date.now() % PERIOD_MS}ms`);
  return updateGateMark(el, gate);
}

/** Puts `gate` on mark `el` in place: its mode, arc, text and label change; the element and its motion stay. */
export function updateGateMark(el, gate) {
  const mode = modeOf(gate);
  const still = reduced();
  const moving = !still && ['count', 'estimate', 'unknown'].includes(mode);
  // A waiting ring turns slowly; its flask is still.
  const turning = !still && mode === 'waiting';
  const classes = ['gate', mode, moving ? 'bubbles' : null, moving && mode === 'unknown' ? 'spin' : null];
  classes.push(turning ? 'turn' : null);
  el.setAttribute('class', classes.filter(Boolean).join(' '));
  // The end state holds until the step moves on: the mode then leaves the one the end was set in.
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

/** The marks on screen, by place: a redraw of a node takes its mark again. */
const kept = new Map();

/** The mark of `gate` at place `key`: the one drawn there before, updated, else a new one. */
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

/** Forgets the mark at place `key`: its ticket left the gates. */
export function dropGateMark(key, { size = 'node' } = {}) {
  kept.delete(`${key}|${size}`);
}
