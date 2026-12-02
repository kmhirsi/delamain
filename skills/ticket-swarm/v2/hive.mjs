// The hive bar of Web UI v2 (SPEC section 4.8): the slot stepper of the selected run, one cell per agent at work
// and one per free slot.
import { orb, tierBadge } from './marks.mjs';

/** The slot count sent for a run and not yet in the model, and why the last request failed. */
const asked = { key: null, k: null, busy: false, error: null };

function element(tag, className, ...kids) {
  const el = document.createElement(tag);
  el.className = className;
  el.append(...kids);
  return el;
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
  const { key } = el.model.webui;
  Object.assign(asked, { key, k, busy: true, error: null });
  draw(el);
  try {
    await send(key, k);
  } catch (error) {
    Object.assign(asked, { k: null, error: error.message });
  }
  asked.busy = false;
  draw(el);
}

function button(text, { label, disabled, click }) {
  const el = element('button', '', text);
  el.type = 'button';
  el.setAttribute('aria-label', label);
  el.disabled = disabled;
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

function stepper(el) {
  const { run, webui } = el.model;
  const k = slotsOf(el.model);
  const off = !run.live || asked.busy;
  const count = element('b', '', String(k));
  count.setAttribute('aria-live', 'polite');
  const step = element(
    'span',
    'step',
    button('−', { label: 'One slot less', disabled: off || k <= 1, click: async () => change(el, k - 1) }),
    count,
    button('+', { label: 'One slot more', disabled: off || k >= run.slots.max, click: async () => change(el, k + 1) }),
  );
  step.title = run.live
    ? 'Lowering slots does not stop running agents: the extra agents finish their round first.'
    : 'Only a live run can change its slots.';
  const box = element('div', 'slots', element('span', 'caps', `${webui.selected} slots`), step);
  if (asked.error) {
    box.append(element('span', 'c-red refused', asked.error));
  }
  return box;
}

/** A cell: its mark, then a head over one line in mono. */
function cell(className, { mark, head, line }) {
  const small = element('small', 'mono', line);
  small.title = line;
  return element('div', className, mark, element('span', 'who', head, small));
}

/** A lock wait and a pause hold the orb still. The model of the selected run alone says which agents those are. */
function agentCell({ key, ticket, role, model, tool }, { run, runs, webui }) {
  const paused = Boolean(runs?.find((r) => r.key === key)?.pause);
  const state = key === webui.selected ? run?.agents.find((a) => a.ticket === ticket && a.role === role)?.state : null;
  const mark = orb({
    model,
    role: state === 'lock' ? 'lock' : role,
    size: 40,
    still: paused || state === 'lock' || state === 'paused',
  });
  const head = element('b', '', `${role} · #${ticket}`);
  if (model) {
    head.append(tierBadge({ model }, null, { mini: true }));
  }
  const el = cell('agent', { mark, head, line: tool ? `${tool.name} ${tool.target}` : 'no tool call yet' });
  el.title = key;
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

function draw(el) {
  const { model } = el;
  const { hive, run } = model;
  el.replaceChildren(
    ...(run ? [stepper(el)] : []),
    ...hive.agents.map((a) => agentCell(a, model)),
    ...hive.free.map((f) => freeCell(f)),
  );
}

/** Puts the hive bar at the end of the view `el`, or brings it up to date. */
export function hiveBar(el, model) {
  if (!model?.hive) {
    return;
  }
  let bar = el.querySelector(':scope > .hive');
  if (!bar) {
    bar = element('div', 'hive');
    bar.setAttribute('aria-label', 'Hive');
    el.append(bar);
  }
  // An unchanged bar stays as it is: a new one would drop the focus of the stepper.
  const { run, webui } = model;
  const paused = model.runs?.filter((r) => r.pause).map((r) => r.key);
  const seen = JSON.stringify([
    model.hive,
    webui.selected,
    run?.live,
    run?.slots,
    run?.agents.map((a) => a.state),
    paused,
  ]);
  bar.model = model;
  if (bar.dataset.seen !== seen) {
    bar.dataset.seen = seen;
    draw(bar);
  }
}
