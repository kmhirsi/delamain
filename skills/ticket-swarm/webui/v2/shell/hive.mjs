// The hive bar of Web UI v2 (SPEC section 4.8): the slot stepper of the selected run, one cell per agent at work,
// one per optimizer run, one per gate the runner has in progress and one per free slot.
import { MODELS } from '../../../runner/interface-ladder.mjs';
import { gateMark, gateText, updateGateMark } from '../views/feature/gate-mark.mjs';
import { orb } from './marks.mjs';
import { queueBubble } from '../views/feature/node.mjs';
import { orchCells } from './orch-cell.mjs';
import { modelsOf } from './provider-mark.mjs';
import { providerNameOf } from './status.mjs';
import { failureOf } from './failure.mjs';

/** The slot count sent for a run and not yet in the model, and why the last request failed. */
const asked = { key: null, k: null, busy: false, error: null };

function element(tag, className, ...kids) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...kids);
  return el;
}

/** How long a refusal stays on the bar. */
const REFUSED_MS = 8000;

/** What the bar says of a refused request: a busy runner is told in plain words, the rest as it came, cut short. */
export function refusalOf(message) {
  if (/still runs/u.test(message)) {
    return 'Not changed: the last change is still being applied. Press again in a moment.';
  }
  const text = String(message ?? '').trim();
  return `Not changed: ${text.length > 110 ? `${text.slice(0, 109)}…` : text}`;
}

/** Records a refusal on `ask` and clears it after a while, so it never outlives its news. */
function refuse(ask, el, error) {
  const text = refusalOf(failureOf(error));
  Object.assign(ask, { k: null, error: text });
  setTimeout(() => {
    if (ask.error === text) {
      ask.error = null;
      draw(el);
    }
  }, REFUSED_MS);
}

/** The mark of a stepper whose job runs: its numbers dim, a screen reader hears it, and a word says so. */
function markBusy(step, waits, busy, text) {
  step.toggleAttribute('aria-busy', busy);
  if (busy) {
    waits.hidden = false;
    waits.textContent = text;
  }
}

/** The same request as `swarm.mjs slots`. */
async function send(key, k) {
  const response = await fetch('/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key, action: 'slots', args: { k } }),
  });
  if (!response.ok) {
    const { error } = await response.json();
    throw new Error(error);
  }
}

async function change(el, k) {
  const { selected: key } = el.model.webui;
  Object.assign(asked, { key, k, busy: true, error: null });
  draw(el);
  try {
    await send(key, k);
  } catch (error) {
    refuse(asked, el, error);
  }
  asked.busy = false;
  draw(el);
}

function button(text, { label, click }) {
  const el = element('button', '', text);
  el.type = 'button';
  el.setAttribute('aria-label', label);
  el.addEventListener('click', click);
  return el;
}

/** The count to show: the one just sent, until the model has it; else the pending one; else the runner's. */
function slotsOf({ run, webui }) {
  const { now, pending } = run.slots;
  if (asked.key !== webui.selected || asked.k === (pending ?? now) || !run.live) {
    asked.k = null;
    asked.error = asked.key === webui.selected ? asked.error : null;
  }
  return asked.k ?? pending ?? now;
}

/** The stepper box, made once: a button that a redraw replaces or moves between press and release gets no click. */
function stepper(el) {
  const move = (by) => async () => change(el, slotsOf(el.model) + by);
  const less = button('−', { label: 'One slot less', click: move(-1) });
  const more = button('+', { label: 'One slot more', click: move(1) });
  const count = element('b', '');
  count.setAttribute('aria-live', 'polite');
  const waits = element('span', 'waits');
  waits.setAttribute('role', 'status');
  const step = element('span', 'stepper', less, count, more);
  return element('div', 'slots', element('span', 'caps'), step, waits, element('span', 'c-red refused'));
}

/** Brings the stepper `box` up to date, in place. */
function fill(box, el) {
  const { run, webui } = el.model;
  const k = slotsOf(el.model);
  const off = !run.live || asked.busy;
  const [label, step, waits, refused] = box.children;
  const [less, count, more] = step.children;
  label.textContent = `${webui.selected.replace(/-catchup$/u, '')} slots`;
  count.textContent = String(k);
  less.disabled = off || k <= 1;
  more.disabled = off || k >= run.slots.max;
  step.title = run.live
    ? 'Lowering slots does not stop running agents: the extra agents finish their round first.'
    : 'Only a live run can change its slots.';
  // The runner has not taken the shown count yet.
  waits.hidden = !run.live || k === run.slots.now;
  waits.textContent = waits.hidden ? '' : `changes from ${run.slots.now} to ${k}`;
  markBusy(step, waits, asked.busy, 'applying…');
  refused.hidden = !asked.error;
  refused.textContent = asked.error ?? '';
}

/** The gates count sent and not yet in the model, and why the last request failed. */
const gatesAsked = { k: null, busy: false, error: null };

/** The same request as `swarm.mjs test-slots --gates`. */
async function sendGates(gates) {
  const response = await fetch('/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: null, action: 'testSlots', args: { gates } }),
  });
  if (!response.ok) {
    const { error } = await response.json();
    throw new Error(error);
  }
}

/** The gates count to show: the one just sent, until the model has it; else the pending one; else the live one. */
function gatesOf({ run }) {
  const { now, pending } = run.tests.gates;
  if (gatesAsked.k === (pending ?? now)) {
    gatesAsked.k = null;
  }
  return gatesAsked.k ?? pending ?? now;
}

async function changeGates(el, k) {
  Object.assign(gatesAsked, { k, busy: true, error: null });
  draw(el);
  try {
    await sendGates(k);
  } catch (error) {
    refuse(gatesAsked, el, error);
  }
  gatesAsked.busy = false;
  draw(el);
}

/** The "Gates at once" stepper box, made once like `stepper`. */
function gatesStepper(el) {
  const move = (by) => async () => changeGates(el, gatesOf(el.model) + by);
  const less = button('−', { label: 'One gate less', click: move(-1) });
  const more = button('+', { label: 'One gate more', click: move(1) });
  const count = element('b', '');
  count.setAttribute('aria-live', 'polite');
  const waits = element('span', 'waits');
  waits.setAttribute('role', 'status');
  const step = element('span', 'stepper', less, count, more);
  step.title = 'Lowering the count does not stop a running gate; a raise lets a waiting gate in at once.';
  return element(
    'div',
    'gates',
    element('span', 'caps', 'Gates at once'),
    step,
    waits,
    element('span', 'c-red refused'),
  );
}

function fillGates(box, el) {
  const { gates } = el.model.run.tests;
  const k = gatesOf(el.model);
  const off = gatesAsked.busy;
  const [, step, waits, refused] = box.children;
  const [less, count, more] = step.children;
  count.textContent = String(k);
  less.disabled = off || k <= 1;
  more.disabled = off || k >= gates.max;
  waits.hidden = k === gates.now;
  waits.textContent = waits.hidden ? '' : `changes from ${gates.now} to ${k}`;
  markBusy(step, waits, off, 'applying…');
  refused.hidden = !gatesAsked.error;
  refused.textContent = gatesAsked.error ?? '';
}

/** The files count sent (a number or 'default') and not yet in the model, and why the last request failed. */
const filesAsked = { k: null, busy: false, error: null };

/** The same request as `swarm.mjs test-slots --files`. */
async function sendFiles(files) {
  const response = await fetch('/action', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: null, action: 'testSlots', args: { files } }),
  });
  if (!response.ok) {
    const { error } = await response.json();
    throw new Error(error);
  }
}

/** The files setting to show: the one just sent, until the model has it; else the pending one; else the live one. */
function filesOf({ run }) {
  const { now, pending } = run.tests.files;
  const have = pending ?? now;
  if (filesAsked.k === (have ?? 'default')) {
    filesAsked.k = null;
  }
  const k = filesAsked.k ?? have;
  return k === 'default' ? null : k;
}

async function changeFiles(el, k) {
  Object.assign(filesAsked, { k, busy: true, error: null });
  draw(el);
  try {
    await sendFiles(k);
  } catch (error) {
    refuse(filesAsked, el, error);
  }
  filesAsked.busy = false;
  draw(el);
}

/** The count that auto stands for: the CPUs less one, at least 1. */
const autoOf = ({ run }) => Math.max(1, run.tests.cpus - 1);

/** The "Files per gate" stepper box, made once like `gatesStepper`. */
function filesStepper(el) {
  const move = (by) => async () => changeFiles(el, (filesOf(el.model) ?? autoOf(el.model)) + by);
  const less = button('−', { label: 'One file less per gate', click: move(-1) });
  const more = button('+', { label: 'One file more per gate', click: move(1) });
  const count = element('b', '');
  count.setAttribute('aria-live', 'polite');
  const waits = element('span', 'waits');
  waits.setAttribute('role', 'status');
  const step = element('span', 'stepper', less, count, more);
  step.title = 'How many test files one gate runs at once; a change applies to the next gate.';
  const auto = button('auto', { label: 'Files per gate: the default', click: async () => changeFiles(el, 'default') });
  const warn = element('span', 'c-red warn');
  warn.setAttribute('role', 'status');
  return element(
    'div',
    'files',
    element('span', 'caps', 'Files per gate'),
    step,
    waits,
    element('span', 'c-red refused'),
    auto,
    warn,
  );
}

function fillFiles(box, el) {
  const { run } = el.model;
  const { files, cpus } = run.tests;
  const k = filesOf(el.model);
  const off = filesAsked.busy;
  const [, step, waits, refused, auto, warn] = box.children;
  const [less, count, more] = step.children;
  const eff = k ?? autoOf(el.model);
  count.textContent = k === null ? `auto (${autoOf(el.model)})` : String(k);
  less.disabled = off || eff <= 1;
  more.disabled = off || eff >= files.max;
  auto.disabled = off || k === null;
  waits.hidden = k === files.now;
  waits.textContent = waits.hidden ? '' : `changes from ${files.now ?? 'auto'} to ${k ?? 'auto'}`;
  markBusy(step, waits, off, 'applying…');
  refused.hidden = !filesAsked.error;
  refused.textContent = filesAsked.error ?? '';
  const gates = gatesOf(el.model);
  warn.hidden = gates * eff <= cpus;
  warn.textContent = warn.hidden ? '' : `${gates} × ${eff} files > ${cpus} CPUs: tests will slow each other`;
}

/** A cell: its mark, then a head over one line in mono. */
function cell(className, { mark, head, line }) {
  const small = element('small', 'mono', line);
  small.title = line;
  return element('div', className, mark, element('span', 'who', head, small));
}

/** The ring of a slot whose agent is at its ticket, in the colour of its model. */
function awayRing(model) {
  const ring = element('span', `ring away c-${MODELS.includes(model) ? model : 'blue'}`);
  ring.setAttribute('aria-hidden', 'true');
  return ring;
}

/** A lock wait and a pause slow the orb. The model of the selected run alone says which agents those are. */
function agentCell({ key, ticket, role, model, tool, lockWait }, { run, runs, webui, provider }, away) {
  const paused = Boolean(runs?.find((r) => r.key === key)?.pause);
  const state = key === webui.selected ? run?.agents.find((a) => a.ticket === ticket && a.role === role)?.state : null;
  const models = modelsOf({ runs, provider }, key);
  // On the Map the orb is at the ticket: the cell keeps the ring of its slot.
  const mark = away
    ? awayRing(model)
    : orb({
        model,
        models,
        role: state === 'lock' || lockWait ? 'lock' : role,
        size: 40,
        idle: paused || state === 'lock' || Boolean(lockWait) || state === 'paused',
      });
  const head = element('b', '', `${role} · #${ticket}`);
  // An agent that waits for a lock shows its place in line.
  if (lockWait) {
    head.append(' ', queueBubble(lockWait));
  }
  const el = cell(lockWait ? 'agent lock' : 'agent', {
    mark,
    head,
    line: tool ? `${tool.name} ${tool.target}` : 'no tool call yet',
  });
  el.title = key;
  return el;
}

/** What the runner does at a gate, by the label of its progress file. */
const RUNNER_WORDS = { gates: 'gates', catchup: 'catch-up', end: 'end gates' };

/** The place a runner cell opens: the ticket in its feature; a catch-up or end gate opens the feature. */
function runnerHash({ parent, ticket, label }) {
  if (!parent) {
    return `#map?sel=${ticket}`;
  }
  return label === 'gates' ? `#feature/${parent}?sel=${ticket}` : `#feature/${parent}`;
}

/** Puts `runner` on its cell `el` in place: the gate mark, the head, the command line and the bar. */
function fillRunner(el, runner) {
  const { ticket, label, gate } = runner;
  const [mark, who] = el.children;
  updateGateMark(mark, gate);
  const [head, line, bar] = who.children;
  const pct = Math.round(Number(gate?.pct) || 0);
  head.textContent = `runner · #${ticket} ${RUNNER_WORDS[label] ?? label}`;
  line.textContent = `${gate?.cmd || 'gates'} · ${gateText(gate)}`;
  line.title = line.textContent;
  bar.style.setProperty('--p', `${pct}%`);
  bar.setAttribute('aria-valuenow', String(pct));
  el.dataset.runner = String(ticket);
  el.dataset.label = label;
  el.runner = runner;
  el.title = `${runner.key ?? ''}: ${line.textContent}`;
  return el;
}

/**
 * The cell of a gate the runner has in progress (`hive.runners`): the mini gate mark, the ticket, the running
 * command and a thin bar. It takes no slot; a click opens the ticket.
 */
export function runnerCell(runner) {
  const mark = gateMark(runner.gate, { size: 'mini' });
  const bar = element('span', 'slot-bar', element('i', ''));
  bar.setAttribute('role', 'progressbar');
  bar.setAttribute('aria-valuemin', '0');
  bar.setAttribute('aria-valuemax', '100');
  const who = element('span', 'who', element('b', ''), element('small', 'mono'), bar);
  const el = element('div', 'runner', mark, who);
  el.setAttribute('role', 'button');
  el.tabIndex = 0;
  const open = () => {
    location.hash = runnerHash(el.runner);
  };
  el.addEventListener('click', open);
  el.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  });
  return fillRunner(el, runner);
}

/** The place of a runner cell, the same on each redraw. */
const runnerPlace = ({ key, label, ticket }) => `${key ?? ''}#${label}#${ticket}`;

/** The runner cells of `hive`: a kept cell is brought up to date in place, a new one is made. */
function runnerCells(el, runners = []) {
  const kept = el.runnerCells ?? new Map();
  const next = new Map(
    runners.map((r) => {
      const place = runnerPlace(r);
      const old = kept.get(place);
      return [place, old ? fillRunner(old, r) : runnerCell(r)];
    }),
  );
  el.runnerCells = next;
  return [...next.values()];
}

/** The optimizer takes no slot: its cell is small and stays only until its answer. */
function optimizerCell({ key, ticket, reason }) {
  const mark = orb({ model: 'sonnet', role: 'optimizer', size: 28 });
  const el = cell('optimizer', { mark, head: element('b', '', `optimizer · #${ticket}`), line: reason ?? '' });
  el.title = `${key}: ${reason ?? ''}`;
  el.dataset.optimizer = ticket;
  return el;
}

function freeCell({ key, next }) {
  const ring = element('span', 'ring');
  ring.setAttribute('aria-hidden', 'true');
  const line = next ? `takes #${next} next` : 'nothing is Ready';
  const el = cell('free', { mark: ring, head: element('b', '', 'free slot'), line });
  el.title = key;
  return el;
}

/** The highest used share of a plan limit across Providers, with its name; none when no run read one. */
function planUsage(model) {
  const { usage, usageProvider } = model.status ?? {};
  if (!usageProvider || (usage ?? null) === null) {
    return [];
  }
  const name = element('b', '', providerNameOf(model, usageProvider));
  const share = element('small', 'mono', `${Math.round(usage * 100)}% used`);
  const el = element('div', 'hive-usage', element('span', 'who', name, share));
  el.title = 'Highest plan usage across Providers';
  return [el];
}

function draw(el) {
  const { model } = el;
  const { hive, run } = model;
  let box = el.querySelector(':scope > .slots');
  if (!run) {
    box?.remove();
  } else {
    if (!box) {
      box = stepper(el);
      el.prepend(box);
    }
    fill(box, el);
  }
  let gates = el.querySelector(':scope > .gates');
  if (!run?.tests?.gates) {
    gates?.remove();
  } else {
    if (!gates) {
      gates = gatesStepper(el);
      box.after(gates);
    }
    fillGates(gates, el);
  }
  let files = el.querySelector(':scope > .files');
  if (!run?.tests?.files || !gates) {
    files?.remove();
    files = null;
  } else {
    if (!files) {
      files = filesStepper(el);
      gates.after(files);
    }
    fillFiles(files, el);
  }
  const runners = runnerCells(el, hive.runners);
  const kept = new Set(runners);
  // Only the cells are new: the steppers and the runner cells stay as they are.
  for (const old of el.querySelectorAll(':scope > :not(.slots)')) {
    if (old !== gates && old !== files && !kept.has(old)) {
      old.remove();
    }
  }
  el.append(
    ...hive.agents.map((a) => agentCell(a, model, el.cells?.away)),
    ...(hive.optimizers ?? []).map((o) => optimizerCell(o)),
    // The runner takes no slot: its cells stand between the agents and the free slots.
    ...runners,
    ...hive.free.map((f) => freeCell(f)),
    ...planUsage(model),
  );
  // The orchestrators stand left of the slots, which do not count them.
  el.prepend(...orchCells(model, { ...el.cells, redraw: () => draw(el) }));
}

/**
 * Puts the hive bar at the end of the view `el`, or brings it up to date. `options` are those of `orchCells`:
 * `compact`, and the one `parent` to show; with `away`, an agent cell has a ring in place of its orb.
 */
export function hiveBar(el, model, options = {}) {
  if (!model?.hive) {
    return;
  }
  let bar = el.querySelector(':scope > .hive');
  if (!bar) {
    bar = element('div', 'hive');
    bar.setAttribute('aria-label', 'Hive');
    el.append(bar);
  }
  // An unchanged bar stays as it is.
  const { run, webui } = model;
  const paused = model.runs?.filter((r) => r.pause).map((r) => r.key);
  const seen = JSON.stringify([
    model.hive,
    webui.selected,
    run?.live,
    run?.slots,
    run?.tests,
    run?.agents.map((a) => a.state),
    paused,
    model.runs?.map((r) => r.provider?.id),
    model.status?.usage,
    model.status?.usageProvider,
    options,
  ]);
  bar.model = model;
  bar.cells = options;
  if (bar.dataset.seen !== seen) {
    bar.dataset.seen = seen;
    draw(bar);
  }
}
