import { tierKey } from '../../../../runner/interface-ladder.mjs';
import { h } from '../../shell/dom.mjs';
import { tierName } from '../../shell/marks.mjs';
import { agentLook } from '../../shell/orb-act.mjs';
import { ROLE_FORMS } from '../../shell/orb-forms.mjs';
import { open, par, seat, seq } from '../../shell/strand-tree.mjs';
import { pipelineOf } from '../../../agents/webui-stages.mjs';
import { stagePlace } from '../feature/node.mjs';
import { roleName, shortTime } from '../feature/ticket-team.mjs';
import { money } from './agents-marks.mjs';

const FAILS = { gates: 'soft', review: 'hard' };
const MARK_TEXT = { added: 'added', dropped: 'left out', changed: 'changed' };
const TOKENS = 3;
const MOST_WORKERS = 4;
const TIMES = { 1: 'once', 2: 'twice' };

const list = (v) => (Array.isArray(v) ? v : []);
const shortName = (definition) => String(definition ?? '').replace(/^swarm-/u, '');
const drawn = (role) => Object.hasOwn(ROLE_FORMS, role);

export const failOf = (stage) => (Object.hasOwn(FAILS, stage.kind) ? (stage.fail ?? FAILS[stage.kind]) : null);

export const entryOf = (roles, { role, agent }) =>
  list(roles).find((r) => r.role === role) ?? list(roles).find((r) => r.definition === agent) ?? null;

const OPTIMIZER_MODEL = 'tier2';

export function liveByRole(hive) {
  const live = {};
  const add = (role, model) => {
    live[role] ??= { model: model ?? null, count: 0 };
    live[role].model ??= model ?? null;
    live[role].count++;
  };
  for (const { role, model } of hive?.agents ?? []) {
    add(role, model);
  }
  for (const _ of hive?.optimizers ?? []) {
    add('optimizer', OPTIMIZER_MODEL);
  }
  for (const { model } of (hive?.orchestrators ?? []).filter((o) => o.state === 'turn')) {
    add('orchestrator', model);
  }
  return live;
}

export function gatesNow(model) {
  const tickets = (model?.features ?? []).flatMap((f) => f.tickets ?? []).filter((t) => t.gate && t.step === 'gates');
  return tickets.map((ticket) => {
    const { phases, at } = stagePlace({ ...ticket, pipeline: pipelineOf(ticket, model) });
    return { n: ticket.n, pct: Number.isFinite(ticket.gate.pct) ? ticket.gate.pct : null, stage: phases[at]?.name };
  });
}

const shortly = (tokens) =>
  tokens.length > TOKENS ? [...tokens.slice(0, TOKENS), `+${tokens.length - TOKENS}`] : tokens;

function numbersOf(entry, tier) {
  const ran = entry?.runs > 0 ? [shortTime(entry.meanMs), money(entry.meanCost)] : [];
  const words = [tier ? tierName(tier) : '', ...ran].filter(Boolean);
  return words.length > 0 || !entry ? words : ['no run yet'];
}

function titleOf(name, stage, { edit, mark, bad, more = [] }) {
  if (!edit) {
    return [name, ...more, mark ? MARK_TEXT[mark] : ''].filter(Boolean).join(' · ');
  }
  const said = `${name}. Settings of the ${stage.id} stage`;
  return [said, mark ? MARK_TEXT[mark] : '', bad ? 'has an error' : ''].filter(Boolean).join(', ');
}

function agentSeat(stage, agent, on) {
  const { k, agents, i, look, dropped, bad } = on;
  const many = agents.length > 1;
  const role = String(agent.role || '?');
  const definition = shortName(agent.agent);
  const mark = dropped ? 'dropped' : (look.marks?.agents[role] ?? look.marks?.stages[stage.id] ?? null);
  const entry = entryOf(look.roles, agent);
  const live = list(look.agents).filter((a) => a.role === role);
  const fixed = tierKey(agent.model ?? look.pin?.[role] ?? entry?.pinned);
  const subs = mark && look.marked ? [MARK_TEXT[mark]] : numbersOf(entry?.role === role ? entry : null, fixed);
  const tickets = live.map((a) => `#${a.ticket}`);
  const twin = agents.findIndex((a) => a.role === agent.role) !== k;
  const name = roleName(role);
  const keep = !look.edit || (stage.kind === 'work' && !many);
  return seat({
    id: `${stage.id}:${role}${twin ? k : ''}`,
    role: drawn(role) || !drawn(definition) ? role : definition,
    name,
    stage: i,
    k,
    entry: entry?.role ?? null,
    state: dropped ? 'todo' : live.length > 0 ? 'now' : 'rest',
    failed: bad,
    model: live[0]?.model,
    subs,
    tokens: shortly(tickets),
    title: titleOf(name, stage, {
      edit: look.edit,
      mark,
      bad,
      more: [stage.kind === 'work' ? (agent.owns ?? '') : 'reads only', ...subs, ...tickets],
    }),
    onRemove: keep ? null : () => look.edit.take(i, many ? k : null),
    ...(live[0] ? agentLook(live[0]) : {}),
  });
}

function agentSeats(stage, on) {
  const { look, i } = on;
  const agents = list(stage.agents).length > 0 ? stage.agents : [{ role: '?' }];
  const more = look.edit && (stage.kind !== 'work' || agents.length < MOST_WORKERS);
  const ghost = more
    ? seat({
        id: `${stage.id}:+`,
        name: `Add an agent to the ${stage.id} stage`,
        title: `Add an agent to the ${stage.id} stage`,
        ghost: true,
        onAdd: () => look.edit.beside(i),
      })
    : null;
  return par(...agents.map((agent, k) => agentSeat(stage, agent, { ...on, k, agents })), ghost);
}

function plainSeat(stage, { look, i, dropped, bad }, own) {
  const mark = dropped ? 'dropped' : (look.marks?.stages[stage.id] ?? (look.touched?.(stage.id) ? 'changed' : null));
  const subs = mark && look.marked ? [MARK_TEXT[mark]] : own.subs;
  const title = titleOf(own.name, stage, { edit: look.edit, mark, bad, more: own.more });
  return seat({ id: stage.id, stage: i, entry: null, failed: bad, ...own, subs, title });
}

function mergeSeat(stage, on) {
  const { look } = on;
  const resolver = shortName(stage.resolver) || 'merger';
  const live = list(look.agents).filter((a) => a.role === resolver);
  const order = list(stage.order).join(' → ');
  return plainSeat(stage, on, {
    role: drawn(resolver) ? resolver : 'merger',
    name: roleName(resolver),
    entry: entryOf(look.roles, { role: resolver, agent: stage.resolver })?.role ?? null,
    state: on.dropped ? 'todo' : live.length > 0 ? 'now' : 'rest',
    model: live[0]?.model,
    subs: ['on a conflict'],
    tokens: shortly(live.map((a) => `#${a.ticket}`)),
    more: [order ? `merges ${order}` : '', 'works on a conflict'],
    ...(live[0] ? agentLook(live[0]) : {}),
  });
}

function gateSeat(stage, on) {
  const { look, i, dropped } = on;
  const live = list(look.gates).filter((g) => g.stage === stage.id);
  const known = live.find((g) => g.pct !== null);
  const commands = list(stage.commands);
  const [first = 'no command'] = commands;
  const rerun = list(stage.rerun);
  return plainSeat(stage, on, {
    role: 'runner',
    name: roleName(stage.id),
    state: dropped ? 'todo' : live.length > 0 ? 'now' : 'rest',
    act: 'testing',
    progress: known ? known.pct / 100 : null,
    subs: [commands.length > 1 ? `${first} +${commands.length - 1}` : first],
    tokens: shortly(live.map((g) => (g.pct === null ? `#${g.n}` : `#${g.n} ${Math.round(g.pct)}%`))),
    more: [commands.join(', ') || first, rerun.length > 0 ? `again once alone: ${rerun.join(', ')}` : ''],
    onRemove: look.edit ? () => look.edit.take(i, null) : null,
  });
}

const LAYERS = {
  work: agentSeats,
  review: agentSeats,
  merge: mergeSeat,
  gates: gateSeat,
  land: () =>
    seat({ id: 'land', role: 'land', name: 'Land', state: 'rest', dot: true, title: 'Land: squash and close' }),
};

const opens = (from, to) => from.kind !== 'work' && !['work', 'merge'].includes(to.kind);

const lastSeat = (layer) => (layer.kids ? lastSeat(layer.kids.at(-1)) : layer.id);

function backsOf(kept, { back = {}, softFails = 2 }) {
  const lastOf = (tone) => kept.findLast(({ stage, dropped }) => !dropped && failOf(stage) === tone);
  const soft = lastOf('soft');
  const hard = lastOf('hard');
  const times = TIMES[softFails] ?? `${softFails} times`;
  const all = back?.who === 'all-workers' ? ', all work again' : '';
  return [
    soft ? { from: lastSeat(soft.layer), tone: 'amber', text: `Small fixes: same tier, ${times} at most` } : null,
    hard ? { from: lastSeat(hard.layer), tone: 'red', text: `Failed: one step up${all}` } : null,
  ].filter(Boolean);
}

export function teamOf({ stages, marks = null }, options = {}) {
  const look = { ...options, marks };
  const kept = stages
    .map((stage, i) => ({ stage, i, dropped: marks?.stages[stage.id] === 'dropped' }))
    .filter(({ stage, dropped }) => Object.hasOwn(LAYERS, stage.kind) && (look.marked || !dropped));
  for (const own of kept) {
    const bad = Boolean(look.invalid?.(own.i));
    own.layer = LAYERS[own.stage.kind](own.stage, { look, i: own.i, dropped: own.dropped, bad });
  }
  const parts = kept.flatMap(({ stage, i, layer }, k) => {
    const from = kept[k - 1]?.stage;
    const between = look.edit && from && opens(from, stage);
    return between ? [open(stage.id, (el) => look.edit.between(el, { at: i, after: from.id })), layer] : [layer];
  });
  return { tree: seq(...parts), backs: backsOf(kept, look) };
}

export function rolesIn({ stages, marks = null }) {
  const kept = stages.filter((s) => marks?.stages[s.id] !== 'dropped');
  const resolvers = kept.filter((s) => s.kind === 'merge').map((s) => shortName(s.resolver));
  return new Set([...kept.flatMap((s) => list(s.agents).map((a) => a.role)), ...resolvers]);
}

export function addMenu(el, choose) {
  const at = el.getBoundingClientRect();
  const option = (kind, words) => {
    const button = h('button', { type: 'button' }, words);
    button.addEventListener('click', () => {
      menu.remove();
      choose(kind);
    });
    return button;
  };
  const menu = h(
    'div',
    { class: 'ag-add kit-float', popover: 'auto', style: `left:${at.left}px;top:${at.bottom}px` },
    option('gates', 'Gates'),
    option('review', 'Review'),
  );
  menu.addEventListener('toggle', (event) => {
    if (event.newState === 'closed') {
      menu.remove();
    }
  });
  el.parentElement.append(menu);
  menu.showPopover();
}
