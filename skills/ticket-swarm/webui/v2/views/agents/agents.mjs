// The Agents view of Web UI v2: the hive mark, the ladder, the pipeline, the agents and the units. A click on an
// agent opens its inspector; New agent, New unit and Ask an agent… replace the page with the assistant canvas.
// SPEC section 5.6; the styles are in `agents.css` and `pipeline.css`.
import { agentCanvas } from './agent-canvas.mjs';
import { agentEditor, markAgentFields } from './agent-editor.mjs';
import { hiveMark, liveByRole } from './agents-hive-mark.mjs';
import { ladderCard } from './agents-ladder.mjs';
import { glyph } from './agents-marks.mjs';
import { agentsCard, unitsCard } from './agents-rows.mjs';
import { h } from '../../shell/dom.mjs';
import { stateMark } from '../../shell/marks.mjs';
import {
  closeSettings,
  discardPipeline,
  draftChanged,
  pickUnit,
  pipelineBar,
  pipelineEditor,
  pipelineState,
  reloadAgents,
  reloadPipeline,
  savePipeline,
  watchPipeline,
} from './pipeline-editor.mjs';

/** The Provider of a view model that names none. */
const CLAUDE = {
  id: 'claude',
  displayName: 'Claude Code',
  models: ['haiku', 'sonnet', 'opus'].map((tier) => ({
    tier,
    model: tier,
    label: tier[0].toUpperCase() + tier.slice(1),
  })),
};
const TABS = new Set(['prompt', 'limits', 'permissions', 'context']);

/**
 * What the owner picked: the agent in the inspector with its tab, the canvas (`{ kind, target, from }`), and the
 * Provider of the ladder card. `query` is the query of the route that set them last; `shown` is what the
 * inspector holds, `canvas` the element of the open canvas, `read` the state of the read of the pipeline that a
 * canvas waits for (`wait`, then `done`).
 */
const ui = {
  agent: null,
  tab: 'limits',
  assist: null,
  provider: null,
  unit: null,
  query: '',
  shown: null,
  canvas: null,
  read: null,
};

/** Takes the choices of a link: `?agent=`, `&tab=`, `?assist=agent|unit` (`&from=`), `?provider=`, `?unit=`. */
function readQuery(query = {}) {
  const text = JSON.stringify(query);
  if (text === ui.query) {
    return;
  }
  ui.query = text;
  ui.agent = query.agent ?? ui.agent;
  ui.tab = TABS.has(query.tab) ? query.tab : ui.tab;
  ui.provider = query.provider ?? ui.provider;
  if (query.assist === 'agent' || query.assist === 'unit') {
    ui.assist = { kind: query.assist, target: undefined, from: query.from };
  }
  ui.unit = query.unit ?? null;
}

const providersOf = (model) => {
  const all = model?.providers?.length > 0 ? model.providers : [model?.provider?.id ? model.provider : CLAUDE];
  return all.filter((p) => Array.isArray(p.models));
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The parts of the head: the hive mark, the title, the count at work and the two buttons. */
function head(model, roles, { assist }) {
  const { hive, status } = model ?? {};
  const free = status?.free ?? hive?.free?.length ?? 0;
  const count = status?.agents ?? 0;
  const button = (text, kind, accent) => {
    // The name is the visible text; the title says what the press does.
    const el = h(
      'button',
      {
        type: 'button',
        class: accent ? 'primary' : null,
        'data-size': 'small',
        title: `Ask an agent for a ${text.toLowerCase()}`,
      },
      glyph('plus'),
      text,
    );
    el.addEventListener('click', () => assist(kind));
    return el;
  };
  const mark = count > 0 ? stateMark('progress', 'Agents at work') : stateMark('todo', 'No agent at work');
  return [
    hiveMark({ roles, hive: { ...hive, agents: hive?.agents ?? [] }, free, models: model?.provider?.models }),
    h('h1', {}, 'Agents'),
    h('span', { class: 'muted' }, 'Who works, how each one runs, and what it costs.'),
    h('span', { class: 'grow' }),
    status ? h('span', { class: 'ag-at-work' }, mark, `${count} at work · ${plural(free, 'free slot')}`) : null,
    button('New unit', 'unit', false),
    button('New agent', 'agent', true),
  ].filter(Boolean);
}

const slot = (name) => h('div', { class: `ag-slot ag-${name}-slot` });

/** The page: a slot for each card that a change draws again, around the Pipeline card that stays. */
function skeleton(el, editor) {
  const page = h('div', { class: 'ag-page' }, slot('ladder'), editor, slot('rows'), slot('units'), pipelineBar());
  el.replaceChildren(h('header', { class: 'ag-head' }), page);
  return page;
}

/** Shows the inspector of the picked agent, or takes it away. It stays as it is while nothing of it changed. */
function drawInspector(aside, roster, { nav, deps, providers, assist, root }) {
  const agent = roster.roles.find((r) => r.role === ui.agent) ?? null;
  const { draft, unit, errors, dirty } = pipelineState();
  if (!agent || !draft) {
    if (ui.shown && ui.shown.el.parentElement === aside) {
      aside.replaceChildren();
      aside.hidden = true;
    }
    ui.shown = null;
    return;
  }
  const key = { agent: agent.role, tab: ui.tab, draft, unit };
  const same = ui.shown && ui.shown.el.parentElement === aside;
  // After a save the footer of the inspector is drawn again: nothing waits any more.
  const saved = ui.shown?.dirty && !dirty;
  if (same && !saved && Object.keys(key).every((name) => ui.shown[name] === key[name])) {
    ui.shown.dirty = dirty;
    deps.markAgentFields?.(ui.shown.el, errors);
    return;
  }
  const el = deps.agentEditor(agent, {
    draft,
    unit,
    errors,
    providers,
    dirty: () => pipelineState().dirty,
    save: savePipeline,
    discard: discardPipeline,
    assist: (definition) => assist('agent', definition),
    duplicate: (definition) => assist('agent', undefined, definition),
    root,
    baseDeny: roster.baseDeny,
    baseTools: roster.baseTools,
    tab: ui.tab,
    onTab: (tab) => {
      ui.tab = tab;
      nav.redraw?.();
    },
    onChange: draftChanged,
    close: () => {
      ui.agent = null;
      nav.redraw?.();
    },
  });
  aside.replaceChildren(el);
  aside.hidden = false;
  ui.shown = { el, ...key, dirty };
}

/** Replaces the page with the assistant canvas; it stays until it closes. */
function drawCanvas(el, model, { nav, deps }) {
  if (ui.canvas && ui.canvas.parentElement === el) {
    return;
  }
  // A link opens the canvas before the pipeline is read: the canvas waits for that read, once.
  if (!pipelineState().draft && ui.read !== 'done') {
    if (!ui.read) {
      ui.read = 'wait';
      pipelineEditor(nav.inspector, false);
      void reloadPipeline().then(() => {
        ui.read = 'done';
        nav.redraw?.();
      });
    }
    el.replaceChildren(h('p', { class: 'empty ag-none', 'data-size': 'line' }, 'Reading the pipeline.'));
    return;
  }
  const done = () => {
    ui.assist = null;
    ui.canvas = null;
    nav.redraw?.();
  };
  ui.canvas = deps.agentCanvas(ui.assist.kind, {
    target: ui.assist.target,
    from: ui.assist.from,
    draft: pipelineState().draft,
    roster: model?.roster,
    close: done,
    kept: () => {
      void reloadAgents();
      void reloadPipeline();
    },
  });
  nav.inspector.replaceChildren();
  nav.inspector.hidden = true;
  ui.shown = null;
  el.replaceChildren(ui.canvas);
}

/** The ladder of the picked unit, when it has its own models. */
function unitLadder(draft, unit) {
  const models = draft?.profiles?.[unit]?.ladder?.models;
  return unit && Array.isArray(models) && models.length > 0 ? { name: unit, models } : null;
}

/** Draws the cards that follow the model and the draft. */
function fill(page, model, { nav, live, providers }) {
  const { roster } = model;
  const { draft, unit } = pipelineState();
  const active = model.provider?.id ?? providers[0].id;
  const picked = providers.some((p) => p.id === ui.provider) ? ui.provider : active;
  const models = model.provider?.models;
  const redraw = () => nav.redraw?.();
  const ladder = ladderCard({
    roster,
    providers,
    picked,
    active,
    unit: unitLadder(draft, unit),
    softFails: draft?.ladder?.softFailsPerTier ?? 2,
    pick: (id) => {
      ui.provider = id;
      redraw();
    },
  });
  const open = (role) => {
    closeSettings();
    ui.agent = ui.agent === role ? null : role;
    redraw();
  };
  const look = { live, models, providers, active, draft, unit, selected: ui.agent };
  page.querySelector('.ag-ladder-slot').replaceChildren(ladder);
  page.querySelector('.ag-rows-slot').replaceChildren(agentsCard(roster.roles, look, open));
  page
    .querySelector('.ag-units-slot')
    .replaceChildren(unitsCard({ draft, picked: unit, models, stats: roster.units }, pickUnit));
}

/** What the cards show of the editor: a change of it draws them again. */
function draftKey() {
  const { draft, unit, selected } = pipelineState();
  return [draft?.agents, draft?.profiles, draft?.ladder, draft?.stages?.map((s) => s.id), unit, selected];
}

/**
 * Draws the view in `el`. `deps` has the inspector of an agent and the assistant canvas: a test gives its own.
 */
export function render(el, model, nav, deps = { agentEditor, agentCanvas, markAgentFields }) {
  readQuery(nav.query);
  const tools = { nav, deps };
  watchPipeline(() => nav.redraw?.());
  if (ui.assist) {
    drawCanvas(el, model, tools);
    return;
  }
  const roster = model?.roster;
  const assist = (kind, target, from) => {
    // The open agent stays: when the canvas closes, the editor is as it was.
    ui.assist = { kind, target, from };
    nav.redraw?.();
  };
  if (!roster) {
    el.replaceChildren(
      h('header', { class: 'ag-head' }, ...head(model, [], { assist })),
      h('p', { class: 'empty ag-none', 'data-size': 'line' }, 'No agent data yet.'),
    );
    return;
  }
  const providers = providersOf(model);
  const live = liveByRole(model.hive);
  const active = providers.find((p) => p.id === model.provider?.id) ?? providers[0];
  const backup = model.defaultBackup ? providers.find((p) => p.id !== active.id && p.available !== false) : null;
  const old = el.querySelector(':scope > .ag-page');
  const editor = pipelineEditor(nav.inspector, !old, {
    live,
    models: model.provider?.models,
    provider: active,
    backup: backup ?? null,
    ask: (unit) => assist('unit', unit ?? undefined),
  });
  const page = old ?? skeleton(el, editor);
  if (ui.unit) {
    pickUnit(ui.unit);
    ui.unit = pipelineState().draft ? null : ui.unit;
  }
  // A stage in the inspector takes the place of an agent.
  if (pipelineState().selected !== null) {
    ui.agent = null;
  }
  drawInspector(nav.inspector, roster, { ...tools, providers, assist, root: model.webui?.root });
  const labels = providers.map((p) => [p.id, p.displayName, p.models.map((m) => [m.model, m.label, m.maxEffort])]);
  const seen = JSON.stringify([
    roster,
    live,
    model.status?.agents,
    model.status?.free,
    labels,
    model.provider?.id,
    ui.agent,
    ui.provider,
    draftKey(),
  ]);
  // An unchanged view stays, so that a button keeps its focus.
  if (page.dataset.seen === seen) {
    return;
  }
  page.dataset.seen = seen;
  const roles = roster.roles.map((r) => r.role);
  el.querySelector(':scope > .ag-head').replaceChildren(...head(model, roles, { assist }));
  fill(page, model, { nav, live, providers });
}
