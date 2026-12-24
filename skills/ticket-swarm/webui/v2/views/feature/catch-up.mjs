import { h } from '../../shell/dom.mjs';

const STEPS = [
  { id: 'lock', name: 'Queue', step: 'waiting' },
  { id: 'deps', name: 'Packages', step: 'deps' },
  { id: 'merge', name: 'Merge', step: 'merging' },
  { id: 'conflicts', name: 'Conflicts', step: 'merger' },
  { id: 'gates', name: 'Gates', step: 'gates' },
  { id: 'resync', name: 'Re-sync', step: 'resync' },
  { id: 'land', name: 'Land', step: 'land' },
  { id: 'done', name: 'Done', step: 'done' },
];

const SKIPPABLE = new Set(['deps', 'merger', 'resync']);

function stepTime(ms) {
  const s = Math.max(0, Math.round(Number(ms) / 1000) || 0);
  if (s < 60) {
    return `${s}s`;
  }
  const m = Math.floor(s / 60);
  if (m < 60) {
    return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  }
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

function timesOf(steps = []) {
  const times = new Map();
  for (const { step, ms } of steps) {
    if (Number.isFinite(ms)) {
      times.set(step, (times.get(step) ?? 0) + ms);
    }
  }
  return times;
}

function currentOf({ phase, steps = [] }) {
  if (phase === 'failed' || phase === 'died') {
    return steps.at(-1)?.step ?? 'merging';
  }
  return phase;
}

export function stepperOf(catchUp) {
  const { phase, steps = [], pass = 1 } = catchUp;
  const ended = phase === 'failed' || phase === 'died';
  const current = currentOf(catchUp);
  const at = STEPS.findIndex((s) => s.step === current);
  const index = at < 0 ? STEPS.findIndex((s) => s.step === 'merging') : at;
  const seen = new Set(steps.map((s) => s.step));
  const times = timesOf(steps);
  return STEPS.map((s, i) => {
    let state = 'todo';
    if (i === index) {
      state = ended ? 'fail' : ({ waiting: 'wait', done: 'done' }[s.step] ?? 'run');
    } else if (s.id === 'lock') {
      state = index > 0 ? 'done' : 'todo';
    } else if (s.id === 'done') {
      state = 'todo';
    } else if (seen.has(s.step)) {
      state = i < index ? 'done' : s.id === 'resync' && pass > 1 ? 'loop' : 'done';
    } else if (i < index && SKIPPABLE.has(s.step)) {
      state = 'skip';
    } else if (i < index) {
      state = 'done';
    }
    const ms = times.get(s.step);
    let time = '';
    if (state === 'run' || state === 'wait') {
      time = 'now';
    } else if (state === 'skip') {
      time = '—';
    } else if (ms !== undefined && state !== 'todo') {
      time = stepTime(ms);
    }
    return Object.assign({}, s, { state, time });
  });
}
