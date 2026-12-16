// The marks all views of Web UI v2 share: the thinking orb, the tier badge, the round pips and the state mark.
// SPEC sections 2 and 4; the styles are in `shell.css`. The import has no DOM access, so Node can test it.
import { EFFORTS, TIERS, tierAt, tierKey } from '../../../runner/interface-ladder.mjs';

/** The pattern of an orb is the role of the agent. */
export const PATTERNS = {
  coder: 'working',
  tester: 'composing',
  reviewer: 'searching',
  merger: 'weaving',
  optimizer: 'solving',
  orchestrator: 'connecting',
  // An agent that waits for a lock: a slow change of shape, not the breathing of no role.
  lock: 'shaping',
};

/** Every pattern of the orb engine: those of the roles, then `listening` (Claude waits for you) and `breathing` (no role). */
export const ORB_PATTERNS = [...Object.values(PATTERNS), 'listening', 'breathing'];

const rung = ({ model, effort }) => TIERS.indexOf(tierKey(model)) * EFFORTS.length + EFFORTS.indexOf(effort);

/**
 * What a tier badge says: the model, the number of effort bars, and the rungs climbed above the planned tier.
 * With no tier yet, it is the first tier of the planned model.
 * @param {{ model: string, effort: string } | null | undefined} tier
 * @param {string | null | undefined} planned the planned model of the board, or `Human`
 */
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

/**
 * One pip per round, in order. An entry with an unknown verdict has no pip.
 * @param {{ round: number, verdict: string }[] | null | undefined} rounds the round history of a ticket;
 * `verdict` is `fail`, `soft`, `running` or `pass`
 * @returns {('fail' | 'soft' | 'running' | 'pass')[]}
 */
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

// Icons on a 16 px grid. Fixed texts, not data.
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

/** The states a ticket or a step shows, by key. */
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

/**
 * The state icon of a ticket or a step. While a model works on the ticket, a view shows the orb in its place.
 * `text` names the state in place of its own word, for the tooltip and the screen reader.
 * @param {keyof typeof STATES} state
 * @param {string} [text]
 */
export function stateMark(state, text) {
  const { icon: name, tone, text: word } = STATES[state];
  return describe(element('span', `state-mark c-${tone}`, icon(name)), text ?? word);
}

/** The mark state of each state of a step of the pipeline (catch-up and its banner). */
const STEPS = {
  done: 'done',
  run: 'progress',
  loop: 'progress',
  wait: 'waiting',
  fail: 'failed',
  skip: 'skipped',
  todo: 'todo',
};

/**
 * The state mark of a pipeline step: `done`, `run`, `loop`, `wait`, `fail`, `skip` or `todo`. The step state
 * stays on the mark as `data-s`. `name` names the step in the tooltip, before its state.
 */
export function stepMark(stepState, name) {
  const state = STEPS[stepState] ?? 'todo';
  const mark = stateMark(state, name ? `${name}: ${STATES[state].text}` : undefined);
  mark.setAttribute('data-s', stepState);
  return mark;
}

/**
 * The coin of a ticket that a person does, at the corner of its node. Neutral while the ticket waits on others,
 * amber and pulsing once it is ready and nobody has taken it. With `gates` it counts the open tickets behind it.
 * @param {{ due?: boolean, gates?: number }} [state]
 */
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

/**
 * The number of a tier, 1 the lightest: the place of its key (`tier1` to `tier3`, or an old name such as `haiku`, as the runner and the
 * board send it) in the ladder. 0 for no known tier. The interface never names a model or a Provider's family: a
 * tier is a number, so a new model or a new Provider changes no word and no colour.
 */
export const tierNumber = (tier) => TIERS.indexOf(tierKey(tier)) + 1;

/** The class and token of a tier: `tier-1` to `tier-3`, or null for no known tier. */
export const tierClass = (tier) => (tierNumber(tier) ? `tier-${tierNumber(tier)}` : null);

/** The name of a tier: `Tier 1` to `Tier 3`; a key that is no tier keeps its own word. */
export const tierName = (tier) => (tierNumber(tier) ? `Tier ${tierNumber(tier)}` : capital(String(tier ?? '')));

/** The name of the tier `tier` in the model list `models` of a Provider: its number, the same for every Provider. */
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

/** The text for the tooltip and the screen reader: the model never depends on colour alone. */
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

/**
 * The tier badge: the model label with its effort bars, the effort word and `↑N`. A mini badge has the number
 * of the tier (`T2`) and no effort word.
 */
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

/** The name of the unit of a ticket; null for the default one. */
export function unitMark(name) {
  if (!name || name === 'default') {
    return null;
  }
  return describe(element('span', 'unit-name', name), `Unit: ${name}`);
}

/** The round pips of a ticket, from its round history: `{ round, verdict }` entries (see `roundPips`). */
export function pips(rounds) {
  const list = roundPips(rounds);
  const el = element('span', 'pips', ...list.map((kind) => element('span', kind, PIPS[kind].mark)));
  return describe(el, `Rounds: ${list.map((kind) => PIPS[kind].name).join(', ') || 'none'}`);
}

// Orbs: one animation loop paints all of them.

/** The time of a still frame, in seconds. */
const STILL_AT = 0.6;

/** The orbs of the page, by canvas. */
const orbs = new Map();
/** The speed and time of the orbs a redraw just removed, by `pattern size tone`. */
const departed = new Map();
const HANDOVER_MS = 1500;
const loop = { frame: 0, engine: null, reduced: null };

function paint({ canvas, size, pattern }, seconds) {
  const { MODE_FRAMES, resolvePreset } = loop.engine;
  // The engine draws two designs: a small one and a large one.
  const base = size >= 72 ? 64 : 20;
  const px = Math.round(size * Math.min(2, devicePixelRatio || 1));
  if (canvas.width !== px) {
    canvas.width = px;
    canvas.height = px;
  }
  const preset = resolvePreset(pattern, base);
  const { dots, lines } = MODE_FRAMES[preset.mode](base, seconds * preset.speed, preset.opts);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(px / base, 0, 0, px / base, 0, 0);
  ctx.clearRect(0, 0, base, base);
  const { color } = getComputedStyle(canvas);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  // A small orb has few pixels: it gets more ink.
  const boost = size <= 28 ? 2 : 1.2;
  const ink = (p) => Math.min(1, (p.a ?? 1) * (1 - 0.8 * Math.min(1, Math.max(0, p.white))) * boost);
  for (const line of lines) {
    ctx.globalAlpha = ink(line);
    ctx.lineWidth = line.w;
    ctx.beginPath();
    ctx.moveTo(line.x1, line.y1);
    ctx.lineTo(line.x2, line.y2);
    ctx.stroke();
  }
  for (const dot of dots) {
    ctx.globalAlpha = ink(dot);
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, Math.max(0, dot.r), 0, Math.PI * 2);
    ctx.fill();
  }
}

/** How fast an idle orb moves, against one at work. */
const IDLE_RATE = 0.12;
/** The share of the gap to its target speed an orb closes in one second. */
const EASE = 2.5;

/** Paint one orb. True when it needs the next frame: it moves, or it is not in the page yet. */
function step(entry, ms) {
  if (!entry.canvas.isConnected) {
    // An orb that left the page is gone. A new one waits for its place.
    if (entry.seen) {
      orbs.delete(entry.canvas);
      // A redraw swaps an orb for a new one: the new one takes up its speed and time, so the motion goes on.
      departed.set(entry.key, { rate: entry.rate, time: entry.time, at: ms });
    }
    return !entry.seen;
  }
  if (!entry.seen) {
    const before = departed.get(entry.key);
    if (before && ms >= before.at && ms - before.at < HANDOVER_MS) {
      Object.assign(entry, { rate: before.rate, time: before.time });
    }
    entry.time ??= entry.still ? STILL_AT : ms / 1000;
  }
  entry.seen = true;
  if (loop.reduced.matches) {
    if (!entry.painted) {
      paint(entry, STILL_AT);
      entry.painted = true;
    }
    return false;
  }
  // An orb never stops or starts at once: its speed eases to that of its state, and its time is the sum of its steps.
  const dt = entry.last === undefined ? 0 : Math.min(0.1, (ms - entry.last) / 1000);
  entry.last = ms;
  const target = entry.still ? 0 : entry.idle ? IDLE_RATE : 1;
  entry.rate += (target - entry.rate) * Math.min(1, EASE * dt);
  entry.time += dt * entry.rate;
  const rests = target === 0 && entry.rate < 0.01;
  if (!rests || !entry.painted) {
    paint(entry, entry.time);
    entry.painted = true;
  }
  return !rests;
}

function tick(ms) {
  loop.frame = 0;
  let again = false;
  for (const entry of orbs.values()) {
    again = step(entry, ms) || again;
  }
  if (again) {
    schedule();
  }
}

/** Ask for the next frame of the one loop. A hidden tab gets none. */
function schedule() {
  if (!loop.frame && loop.engine && document.visibilityState !== 'hidden') {
    loop.frame = requestAnimationFrame(tick);
  }
}

/** Paint each orb again: its colour or its motion changed. */
function repaint() {
  for (const entry of orbs.values()) {
    entry.painted = false;
  }
  schedule();
}

async function loadEngine() {
  // The Web UI server serves the engine at this path.
  loop.engine = await import('/orbs.js');
  schedule();
}

function start() {
  if (loop.reduced) {
    return;
  }
  loop.reduced = matchMedia('(prefers-reduced-motion: reduce)');
  loop.reduced.addEventListener('change', repaint);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', repaint);
  new MutationObserver(repaint).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      cancelAnimationFrame(loop.frame);
      loop.frame = 0;
    } else {
      schedule();
    }
  });
  void loadEngine();
}

/**
 * The orb of an agent that thinks: its colour is the model (blue with no model), its pattern is the role.
 * @param {{ model?: string | null, role: string, size?: number, still?: boolean, idle?: boolean, plain?: boolean,
 *   pattern?: string }} agent `size` in CSS px; `plain` is the white mark of a role (the text colour), in place of
 * blue; `pattern` draws a work that is no role (the `listening` of the Plan view)
 */
export function orb({ model, models, role, size = 20, still = false, idle = false, plain = false, pattern: work }) {
  start();
  const name = (model ?? '').toLowerCase();
  const unknown = plain ? 'text' : 'blue';
  const tone = tierClass(name) ?? unknown;
  const canvas = element('canvas', `orb c-${tone}`);
  canvas.style.width = `${size / 16}rem`;
  canvas.style.height = canvas.style.width;
  const pattern = work ?? (Object.hasOwn(PATTERNS, role) ? PATTERNS[role] : 'breathing');
  const rate = still ? 0 : idle ? IDLE_RATE : 1;
  canvas.setAttribute('data-pattern', pattern);
  canvas.setAttribute('data-motion', still ? 'still' : idle ? 'slow' : 'live');
  const key = `${pattern} ${size} ${tone}`;
  orbs.set(canvas, { canvas, key, size, pattern, still, idle, rate, seen: false, painted: false });
  schedule();
  return describe(canvas, tone === unknown ? role : `${modelName(name, models)} ${role}`);
}
