import { agentCanvas } from './agent-canvas.mjs';
import { agentEditor, markAgentFields } from './agent-editor.mjs';
import { ladderCard } from './agents-ladder.mjs';
import { ladderMini, onCall, workOn } from './agents-low.mjs';
import { agentsCard, unitsCard } from './agents-rows.mjs';
import { gatesNow, liveByRole } from './agents-team.mjs';
import { closeMenus, iconButton, segOf } from '../../shell/canvas-kit.mjs';
import { h, icon, menuOf } from '../../shell/dom.mjs';
import { stateEl } from '../execution/head.mjs';
import { petSees } from '../../shell/pet-context.mjs';
import { agentsContext } from './agents-context.mjs';
import { tierName } from '../../shell/marks.mjs';
import {
  closeSettings,
  discardPipeline,
  draftChanged,
  drawFlow,
  editTeam,
  pickUnit,
  pipelineEditor,
  pipelineState,
  reloadAgents,
  reloadPipeline,
  savePipeline,
  teamRoles,
  watchPipeline,
} from './pipeline-editor.mjs';

const CLAUDE = {
  id: 'claude',
  displayName: 'Claude Code',
  models: ['tier1', 'tier2', 'tier3'].map((tier) => ({
    tier,
    model: tier,
    label: tierName(tier),
  })),
};
const TABS = new Set(['prompt', 'limits', 'permissions', 'context']);
const SHEETS = [
  { id: 'ladder', name: 'Ladder', mark: 'gauge' },
  { id: 'agents', name: 'Agents', mark: 'helpers' },
  { id: 'units', name: 'Units', mark: 'layers' },
];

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
  sheet: null,
  box: null,
  work: null,
  edit: false,
  redraw: null,
};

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
  ui.sheet = SHEETS.some(({ id }) => id === query.sheet) ? query.sheet : ui.sheet;
  ui.edit = query.edit !== undefined;
}

const providersOf = (model) => {
  const all = model?.providers?.length > 0 ? model.providers : [model?.provider?.id ? model.provider : CLAUDE];
  return all.filter((p) => Array.isArray(p.models));
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function act(words, { mark, title = null, name = null, main = false, click }) {
  const el = h(
    'button',
    { type: 'button', class: main ? 'primary' : null, title, 'aria-label': words, 'data-act': name },
    icon(mark),
    h('span', {}, words),
  );
  el.addEventListener('click', click);
  return el;
}

function atWork({ status, hive } = {}) {
  const count = status?.agents ?? 0;
  const live = count > 0;
  const free = plural(status?.free ?? hive?.free?.length ?? 0, 'free slot');
  return stateEl({
    tone: live ? 'blue' : 'grey',
    word: live ? `${count} at work` : 'Nobody at work',
    time: free,
    live,
  });
}

function headEnd(model, { assist }) {
  const { edit, unit, draft } = pipelineState();
  const asks = (text, kind) => ({ title: `Ask an agent for a ${text}`, click: () => assist(kind) });
  const team = act(edit ? 'Done' : 'Edit team', {
    mark: edit ? 'check' : 'pencil',
    name: 'edit-team',
    main: edit,
    click: () => {
      Object.assign(ui, { agent: null, sheet: null });
      editTeam(!edit);
    },
  });
  return [
    atWork(model ?? {}),
    draft ? team : null,
    act('New agent', { mark: 'plus', ...asks('new agent', 'agent') }),
    menuOf(
      { kind: 'kit-icon ex-more', title: 'More', name: 'ag-menu' },
      [icon('dots')],
      act('New unit', { mark: 'plus', ...asks('new unit', 'unit') }),
      act('Ask an agent…', {
        mark: 'spark',
        name: 'ask',
        title: 'Ask an agent to change this team',
        click: () => assist('unit', unit ?? undefined),
      }),
      ...SHEETS.map(({ id, name, mark }) => act(name, { mark, name: `open-${id}`, click: () => openSheet(id) })),
    ),
  ].filter(Boolean);
}

function openSheet(id) {
  ui.sheet = id;
  ui.redraw?.();
}

const slot = (name) => h('div', { class: `ag-slot ag-${name}-slot` });

function sheetEl() {
  return h(
    'section',
    { class: 'ag-sheet kit-float', hidden: true, 'aria-label': 'Ladder, agents and units' },
    h('header', {}),
    slot('ladder'),
    slot('rows'),
    slot('units'),
  );
}

function boxNow() {
  ui.box ??= h('section', { class: 'ag-box ex-box kit-float', hidden: true, 'aria-label': 'Settings' });
  return ui.box;
}

function workNow(model) {
  ui.work ??= h('ul', { class: 'ag-work', 'aria-label': 'At work on' });
  const links = workOn(ui.agent, model);
  ui.work.hidden = links.length === 0;
  ui.work.replaceChildren(...links);
  return ui.work;
}

const headEl = (picker) =>
  h(
    'header',
    { class: 'ex-head ag-head' },
    h('h1', {}, h('span', {}, 'Agents')),
    picker,
    h('span', { class: 'ag-acts' }),
  );

function skeleton(el, { team, picker, changes, bar }) {
  const low = h('div', { class: 'ag-low' }, bar, changes, h('div', { class: 'ag-cards' }));
  const page = h(
    'section',
    { class: 'ex kit ag-page', 'data-open': 'false' },
    headEl(picker),
    h('div', { class: 'ex-body' }, team, low, sheetEl(), boxNow()),
  );
  closeMenus(page);
  el.replaceChildren(page);
  return page;
}

function drawInspector(aside, roster, { nav, deps, providers, assist, root, work }) {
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
    work,
    baseDeny: roster.baseDeny,
    baseTools: roster.baseTools,
    tab: ui.tab,
    onTab: (tab) => {
      ui.tab = tab;
      if (ui.shown) {
        ui.shown.tab = tab;
      }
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

function drawCanvas(el, model, { nav, deps }) {
  if (ui.canvas && ui.canvas.parentElement === el) {
    return;
  }
  if (!pipelineState().draft && ui.read !== 'done') {
    if (!ui.read) {
      ui.read = 'wait';
      pipelineEditor(boxNow(), false);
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
    root: model?.webui?.root,
    close: done,
    kept: () => {
      void reloadAgents();
      void reloadPipeline();
    },
  });
  boxNow().replaceChildren();
  boxNow().hidden = true;
  ui.shown = null;
  el.replaceChildren(ui.canvas);
}

function unitLadder(draft, unit) {
  const models = draft?.profiles?.[unit]?.ladder?.models;
  return unit && Array.isArray(models) && models.length > 0 ? { name: unit, models } : null;
}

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
  const look = { live, models, providers, active, draft, unit, selected: ui.agent };
  page.querySelector('.ag-ladder-slot').replaceChildren(ladder);
  page.querySelector('.ag-rows-slot').replaceChildren(agentsCard(roster.roles, look, openAgent));
  const show = (name) => {
    ui.sheet = null;
    pickUnit(name);
  };
  page
    .querySelector('.ag-units-slot')
    .replaceChildren(unitsCard({ draft, picked: unit, models, stats: roster.units }, show));
}

function openAgent(role) {
  closeSettings();
  ui.agent = ui.agent === role ? null : role;
  ui.redraw?.();
}

function drawSheet(page) {
  const sheet = page.querySelector('.ag-sheet');
  sheet.hidden = ui.sheet === null;
  const tabs = SHEETS.map(({ id, name, mark }) => ({
    mark,
    words: name,
    name,
    on: id === ui.sheet,
    act: () => openSheet(id),
    data: { item: `sheet-${id}` },
  }));
  const close = iconButton('close', 'Close (Esc)', () => openSheet(null));
  close.className = 'kit-bare';
  sheet.querySelector('header').replaceChildren(segOf('Numbers', tabs), close);
  for (const [id, name] of Object.entries({ ladder: 'ladder', agents: 'rows', units: 'units' })) {
    sheet.querySelector(`.ag-${name}-slot`).hidden = id !== ui.sheet;
  }
}

function drawLow(page, { roster, live, provider, backup }) {
  const { draft, unit } = pipelineState();
  const team = teamRoles();
  const bench = roster.roles.filter(({ role }) => !team.has(role));
  page
    .querySelector('.ag-cards')
    .replaceChildren(
      onCall(bench, { live, selected: ui.agent, open: openAgent, all: () => openSheet('agents') }),
      ladderMini({ used: unitLadder(draft, unit)?.models, provider, backup, open: () => openSheet('ladder') }),
    );
}

export function stepOut() {
  const menu = document.querySelector('.ag-add');
  if (menu) {
    menu.hidePopover();
    return true;
  }
  if (ui.assist) {
    return false;
  }
  if (pipelineState().selected !== null) {
    closeSettings();
    ui.redraw?.();
    return true;
  }
  if (ui.agent !== null || ui.sheet !== null) {
    Object.assign(ui, ui.agent === null ? { sheet: null } : { agent: null });
    ui.redraw?.();
    return true;
  }
  if (pipelineState().edit) {
    editTeam(false, { keep: true });
    return true;
  }
  return false;
}

function draftKey() {
  const { draft, unit, selected, edit } = pipelineState();
  return [draft?.agents, draft?.profiles, draft?.ladder, draft?.stages, unit, selected, edit];
}

function seeAgents(model) {
  const { draft, unit, selected, dirty } = pipelineState();
  petSees(
    'agents',
    agentsContext({
      roster: model?.roster,
      agent: ui.agent,
      unit,
      provider: ui.provider ?? model?.provider?.id ?? null,
      draft,
      dirty,
      stageOpen: selected !== null,
      assist: ui.assist,
    }),
  );
}

export function render(el, model, nav, deps = { agentEditor, agentCanvas, markAgentFields }) {
  ui.redraw = () => nav.redraw?.();
  readQuery(nav.query);
  const tools = { nav, deps };
  watchPipeline(ui.redraw);
  nav.inspector.hidden = true;
  if (ui.assist) {
    seeAgents(model);
    drawCanvas(el, model, tools);
    return;
  }
  const roster = model?.roster;
  const assist = (kind, target, from) => {
    ui.assist = { kind, target, from };
    nav.redraw?.();
  };
  if (!roster) {
    seeAgents(model);
    el.replaceChildren(
      h('header', { class: 'ex-head ag-head' }, h('h1', {}, h('span', {}, 'Agents')), ...headEnd(model, { assist })),
      h('p', { class: 'empty ag-none', 'data-size': 'line' }, 'No agent data yet.'),
    );
    return;
  }
  const providers = providersOf(model);
  const live = liveByRole(model.hive);
  const active = providers.find((p) => p.id === model.provider?.id) ?? providers[0];
  const backup = model.defaultBackup ? providers.find((p) => p.id !== active.id && p.available !== false) : null;
  const old = el.querySelector(':scope > .ag-page');
  const aside = boxNow();
  const parts = pipelineEditor(aside, !old, {
    agent: ui.agent,
    roles: roster.roles,
    agents: model.hive?.agents ?? [],
    gates: gatesNow(model),
    open: openAgent,
  });
  const page = old ?? skeleton(el, parts);
  if (ui.unit) {
    pickUnit(ui.unit);
    ui.unit = pipelineState().draft ? null : ui.unit;
  }
  if (ui.edit && pipelineState().draft) {
    ui.edit = false;
    editTeam(true);
  }
  if (pipelineState().selected !== null) {
    ui.agent = null;
  }
  seeAgents(model);
  const work = workNow(model);
  drawInspector(aside, roster, { ...tools, providers, assist, root: model.webui?.root, work });
  drawFlow();
  const labels = providers.map((p) => [p.id, p.displayName, p.models.map((m) => [m.model, m.label, m.maxEffort])]);
  const seen = JSON.stringify([
    [roster, live, model.status?.agents, model.status?.free, labels],
    [model.provider?.id, backup?.id, ui.agent, ui.provider, ui.sheet],
    draftKey(),
  ]);
  if (page.dataset.seen === seen) {
    return;
  }
  page.dataset.seen = seen;
  page.querySelector('.ag-acts').replaceChildren(...headEnd(model, { assist }));
  fill(page, model, { nav, live, providers });
  drawSheet(page);
  drawLow(page, { roster, live, provider: active, backup });
}
