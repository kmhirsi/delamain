import { h } from '../../shell/dom.mjs';
import { gateLook } from '../../shell/orb-act.mjs';
import { orbCanvas, setOrb } from '../../shell/orb-loop.mjs';
import { placeText } from '../../shell/status.mjs';

const SIZES = { mini: 20, node: 30, cell: 32, big: 108 };
const MODES = new Set(['count', 'estimate', 'unknown', 'pass', 'fail', 'waiting']);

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

const parts = new WeakMap();

export function gateMark(gate, { size = 'node' } = {}) {
  const named = Object.hasOwn(SIZES, size) ? size : 'node';
  const canvas = orbCanvas({ role: 'runner', tone: 'gate', size: SIZES[named], ...gateLook(gate) });
  canvas.setAttribute('aria-hidden', 'true');
  const text = h('b', { class: 'gate-text' });
  const sub = h('span', { class: 'gate-sub' });
  const words = h('span', { class: 'gate-words' }, text, sub);
  const el = h('span', { 'data-size': named, role: 'img' }, canvas, words);
  parts.set(el, { canvas, text, sub });
  return updateGateMark(el, gate);
}

export function endGateMark(el, mode) {
  el.setAttribute('data-end', mode);
  el.setAttribute('data-end-mode', el.getAttribute('data-mode') ?? '');
  setOrb(parts.get(el).canvas, gateLook({ mode }));
}

export function updateGateMark(el, gate) {
  const mode = modeOf(gate);
  el.setAttribute('class', `gate ${mode}`);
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
  const end = el.getAttribute('data-end');
  const { canvas, text, sub } = parts.get(el);
  setOrb(canvas, gateLook(end ? { mode: end } : { ...gate, mode }));
  text.textContent = gateText(gate);
  sub.textContent = subText(gate);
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
