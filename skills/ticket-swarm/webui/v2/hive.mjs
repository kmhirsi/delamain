// The hive bar of Web UI v2 (SPEC section 4.8): the slot stepper of the selected run, one cell per agent at work,
// one per optimizer run and one per free slot.
import { MODELS } from '../../runner/ladder.mjs';
import { orb, tierBadge } from './marks.mjs';
import { orchCells } from './orch-cell.mjs';
import { modelsOf } from './provider-mark.mjs';
import { providerNameOf } from './status.mjs';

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
  const { selected: key } = el.model.webui;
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
  const step = element('span', 'step', less, count, more);
  return element('div', 'slots', element('span', 'caps'), step, waits, element('span', 'c-red refused'));
}

/** Brings the stepper `box` up to date, in place. */
function fill(box, el) {
  const { run, webui } = el.model;
  const k = slotsOf(el.model);
  const off = !run.live || asked.busy;
  const [label, step, waits, refused] = box.children;
  const [less, count, more] = step.children;
  label.textContent = `${webui.selected} slots`;
  count.textContent = String(k);
  less.disabled = off || k <= 1;
  more.disabled = off || k >= run.slots.max;
  step.title = run.live
    ? 'Lowering slots does not stop running agents: the extra agents finish their round first.'
    : 'Only a live run can change its slots.';
  // The runner has not taken the shown count yet.
  waits.hidden = !run.live || k === run.slots.now;
  waits.textContent = waits.hidden ? '' : `pending: ${run.slots.now} → ${k}`;
  refused.hidden = !asked.error;
  refused.textContent = asked.error ?? '';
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

/** A lock wait and a pause hold the orb still. The model of the selected run alone says which agents those are. */
function agentCell({ key, ticket, role, model, tool }, { run, runs, webui, provider }, away) {
  const paused = Boolean(runs?.find((r) => r.key === key)?.pause);
  const state = key === webui.selected ? run?.agents.find((a) => a.ticket === ticket && a.role === role)?.state : null;
  const models = modelsOf({ runs, provider }, key);
  // On the Map the orb is at the ticket: the cell keeps the ring of its slot.
  const mark = away
    ? awayRing(model)
    : orb({
        model,
        models,
        role: state === 'lock' ? 'lock' : role,
        size: 40,
        still: paused || state === 'lock' || state === 'paused',
      });
  const head = element('b', '', `${role} · #${ticket}`);
  if (model) {
    head.append(tierBadge({ model }, null, { mini: true, models }));
  }
  const el = cell('agent', { mark, head, line: tool ? `${tool.name} ${tool.target}` : 'no tool call yet' });
  el.title = key;
  return el;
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
  // Only the cells are new: the stepper stays where it is.
  for (const old of el.querySelectorAll(':scope > :not(.slots)')) {
    old.remove();
  }
  el.append(
    ...hive.agents.map((a) => agentCell(a, model, el.cells?.away)),
    ...(hive.optimizers ?? []).map((o) => optimizerCell(o)),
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
