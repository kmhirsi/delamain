import { EFFORTS, TIERS, tierAt, tierKey } from '../../../runner/interface-ladder.mjs';
import { orbCanvas } from './orb-loop.mjs';

const rung = ({ model, effort }) => TIERS.indexOf(tierKey(model)) * EFFORTS.length + EFFORTS.indexOf(effort);

export function tierLabel(tier, planned) {
  const plan = (planned ?? '').toLowerCase();
  if (plan === 'human') {
    return { model: 'human', bars: 0, climbed: 0 };
  }
  const first = tierKey(plan) ? tierAt(tierKey(plan), 0) : null;
  const now = tier ?? first;
  if (!now) {
    return { model: null, bars: 0, climbed: 0 };
  }
  const model = tierKey(now.model) ?? now.model.toLowerCase();
  const climbed = first ? Math.max(0, rung({ model, effort: now.effort }) - rung(first)) : 0;
  return { model, bars: EFFORTS.indexOf(now.effort) + 1, climbed };
}

const PIPS = {
  fail: { mark: '✕', name: 'Failed' },
  soft: { mark: '≈', name: 'Small fixes' },
  running: { mark: '●', name: 'running' },
  pass: { mark: '✓', name: 'Passed' },
};

export function roundPips(rounds) {
  return (rounds ?? []).map(({ verdict }) => verdict).filter((verdict) => Object.hasOwn(PIPS, verdict));
}

function element(tag, className, ...kids) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...kids);
  return el;
}

function describe(el, text) {
  el.title = text;
  el.setAttribute('aria-label', text);
  el.setAttribute('role', 'img');
  return el;
}

const ICONS = {
  lock: '<path d="M4 7.5h8v6H4zM5.75 7.5v-2a2.25 2.25 0 0 1 4.5 0v2"/>',
  issue: '<circle cx="8" cy="8" r="6.25"/><circle cx="8" cy="8" r="1.25" fill="currentColor"/>',
  progress:
    '<circle cx="8" cy="8" r="6.25" stroke-dasharray="3 2.2"/><circle cx="8" cy="8" r="2" fill="currentColor" stroke="none"/>',
  eye: '<path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="1.75"/>',
  done: '<circle cx="8" cy="8" r="6.25"/><path d="M5.25 8.25l2 2 3.5-4"/>',
  alert: '<path d="M8 2 14.5 13.5h-13zM8 6.5V10M8 11.9v.2"/>',
  stop: '<circle cx="8" cy="8" r="6.25"/><path d="M5.75 5.75l4.5 4.5M10.25 5.75l-4.5 4.5"/>',
  person: '<circle cx="8" cy="5.5" r="2.5"/><path d="M3 13.5c.5-3 2.5-4 5-4s4.5 1 5 4"/>',
  fail: '<circle cx="8" cy="8" r="6.25"/><path d="M8 4.75v3.75M8 10.9v.2"/>',
  clock: '<circle cx="8" cy="8" r="6.25"/><path d="M8 4.5V8l2.25 1.5"/>',
  skip: '<circle cx="8" cy="8" r="6.25"/><path d="M5.25 8h5.5"/>',
  todo: '<circle cx="8" cy="8" r="6.25"/>',
};

function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name];
  return svg;
}

export const STATES = {
  blocked: { icon: 'lock', tone: 'grey', text: 'Blocked' },
  held: { icon: 'lock', tone: 'grey', text: 'Held' },
  ready: { icon: 'issue', tone: 'text', text: 'Ready' },
  progress: { icon: 'progress', tone: 'blue', text: 'In progress' },
  review: { icon: 'eye', tone: 'purple', text: 'In review' },
  done: { icon: 'done', tone: 'green', text: 'Done' },
  needs: { icon: 'alert', tone: 'amber', text: 'Needs you' },
  stopped: { icon: 'stop', tone: 'red', text: 'Stopped' },
  failed: { icon: 'fail', tone: 'red', text: 'Failed' },
  waiting: { icon: 'clock', tone: 'amber', text: 'Waiting' },
  skipped: { icon: 'skip', tone: 'grey', text: 'Skipped' },
  todo: { icon: 'todo', tone: 'grey', text: 'Not started' },
};

export function stateMark(state, text) {
  const { icon: name, tone, text: word } = STATES[state];
  return describe(element('span', `state-mark c-${tone}`, icon(name)), text ?? word);
}

const STEPS = {
  done: 'done',
  run: 'progress',
  loop: 'progress',
  wait: 'waiting',
  fail: 'failed',
  skip: 'skipped',
  todo: 'todo',
};

export function stepMark(stepState, name) {
  const state = STEPS[stepState] ?? 'todo';
  const mark = stateMark(state, name ? `${name}: ${STATES[state].text}` : undefined);
  mark.setAttribute('data-s', stepState);
  return mark;
}

export function humanCoin({ due = false, gates = 0 } = {}) {
  const behind = gates > 0 ? `, ${gates} open ticket${gates === 1 ? '' : 's'} wait behind it` : '';
  const text = `A person does this${due ? ': it waits for you now' : ''}${behind}`;
  const coin = element('span', due ? 'human-coin due' : 'human-coin', icon('person'));
  if (gates > 0) {
    coin.append(element('b', '', String(gates)));
  }
  return describe(coin, text);
}

const capital = (word) => word.charAt(0).toUpperCase() + word.slice(1);

function effortBars(bars) {
  const el = element('span', `eff e${bars}`, ...[0, 1, 2].map(() => document.createElement('i')));
  el.setAttribute('aria-hidden', 'true');
  return el;
}

export const tierNumber = (tier) => TIERS.indexOf(tierKey(tier)) + 1;

export const tierClass = (tier) => (tierNumber(tier) ? `tier-${tierNumber(tier)}` : null);

export const tierColour = (tier) => (tierNumber(tier) ? `var(--tier-${tierNumber(tier)})` : 'var(--grey)');

export const tierName = (tier) => (tierNumber(tier) ? `Tier ${tierNumber(tier)}` : capital(String(tier ?? '')));

export const modelName = (tier, models) => tierName(models?.find((m) => m.tier === tier)?.tier ?? tier);

function modelLabel({ model, bars }, { mini, models }) {
  if (model === 'human') {
    return element('span', 'mp', icon('person'), ...(mini ? [] : ['Human']));
  }
  const name = model ? modelName(model, models) : '?';
  const label = element('span', `mp ${tierClass(model) ?? ''}`, mini ? `T${tierNumber(model) || '?'}` : name);
  if (bars > 0) {
    label.append(effortBars(bars));
  }
  return label;
}

function tierText({ model, bars, climbed }, models) {
  if (model === 'human') {
    return 'A person does this';
  }
  if (!model) {
    return 'No tier';
  }
  const effort = bars > 0 ? ` · ${EFFORTS[bars - 1]}` : '';
  const climb = climbed > 0 ? `, climbed ${climbed} from the planned tier` : '';
  return `${modelName(model, models)}${effort}${climb}`;
}

export function tierBadge(tier, planned, { mini = false, models } = {}) {
  const label = tierLabel(tier, planned);
  const el = element('span', 'tier', modelLabel(label, { mini, models }));
  if (!mini && label.bars > 0) {
    el.append(element('span', '', EFFORTS[label.bars - 1]));
  }
  if (label.climbed > 0) {
    el.append(element('span', 'climb', `↑${label.climbed}`));
  }
  return describe(el, tierText(label, models));
}

export function unitMark(name) {
  if (!name || name === 'default') {
    return null;
  }
  return describe(element('span', 'unit-name', name), `Unit: ${name}`);
}

export function pips(rounds) {
  const list = roundPips(rounds);
  const el = element('span', 'pips', ...list.map((kind) => element('span', kind, PIPS[kind].mark)));
  return describe(el, `Rounds: ${list.map((kind) => PIPS[kind].name).join(', ') || 'none'}`);
}

export function orb({ model, models, role, size = 20, act, still = false, plain = false, bare = false, id, ...look }) {
  const name = (model ?? '').toLowerCase();
  const unknown = plain ? 'text' : 'blue';
  const tone = tierClass(name) ?? unknown;
  const doing = act ?? (still ? 'idle' : 'reasoning');
  const canvas = orbCanvas({ role, tone, size, act: doing, still, bare, id, ...look });
  return describe(canvas, tone === unknown ? role : `${modelName(name, models)} ${role}`);
}
