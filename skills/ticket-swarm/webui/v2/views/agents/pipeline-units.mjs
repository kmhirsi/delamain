import { replaced, shaped, without } from '../../../../runner/interface-ladder.mjs';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);
const rolesIn = (agents) => list(agents).map((a) => a?.role);
const isEmpty = (v) => v === undefined || (isObject(v) && Object.keys(v).length === 0);
const same = (a, b) => (isEmpty(a) && isEmpty(b)) || JSON.stringify(a) === JSON.stringify(b);

export const profileOf = (pipeline, unit) => (isObject(pipeline.profiles?.[unit]) ? pipeline.profiles[unit] : {});

export function freeName(base, taken) {
  let name = base;
  for (let i = 2; taken.has(name); i++) {
    name = `${base}-${i}`;
  }
  return name;
}

export const newAgent = (kind, roles) =>
  kind === 'work'
    ? { role: freeName('worker', roles), agent: 'swarm-coder', owns: 'docs' }
    : { role: freeName('reviewer', roles), agent: 'swarm-reviewer' };

export const newStage = (kind, id, roles) =>
  kind === 'gates'
    ? { id, kind, commands: [], fail: 'soft' }
    : { id, kind, agents: [newAgent(kind, roles)], fail: 'hard' };

export function unitFlow(pipeline, unit) {
  const profile = profileOf(pipeline, unit);
  const kept = { ...profile, drop: [] };
  const removed = new Set(list(profile.remove));
  const stages = without(replaced(shaped(pipeline.stages, kept), kept), removed);
  const base = new Map(pipeline.stages.map((s) => [s.id, s]));
  const marks = { stages: {}, agents: {} };
  for (const stage of stages) {
    if (!base.has(stage.id)) {
      marks.stages[stage.id] = 'added';
    }
    const own = new Set(rolesIn(base.get(stage.id)?.agents));
    for (const role of rolesIn(stage.agents).filter((r) => !own.has(r))) {
      marks.agents[role] = 'added';
    }
  }
  for (const id of list(profile.drop)) {
    marks.stages[id] = 'dropped';
  }
  for (const role of removed) {
    marks.agents[role] = 'removed';
  }
  return { stages, marks };
}

export function allRoles(pipeline, profile) {
  const added = list(profile.add).map((e) => e?.stage);
  const stages = [...pipeline.stages, ...added, ...Object.values(profile.stages ?? {})];
  const more = Object.values(profile.agents ?? {}).flatMap((agents) => rolesIn(agents));
  return new Set([...stages.flatMap((s) => rolesIn(s?.agents)), ...more]);
}

const entryOf = (profile, id) => list(profile.add).find((e) => e.stage?.id === id);

function settingsOf(profile, id) {
  profile.stages ??= {};
  profile.stages[id] ??= {};
  return profile.stages[id];
}

function reorder(context, change) {
  const merge = context.pipeline.stages.find((s) => s.kind === 'merge');
  const set = context.profile.stages?.[merge?.id];
  if (Array.isArray(set?.order)) {
    set.order = change(set.order);
  }
}

function chain(profile, stages) {
  const dropped = new Set(list(profile.drop));
  const kept = stages.filter((s) => !dropped.has(s.id));
  profile.add = kept.flatMap((s, i) => {
    const entry = entryOf(profile, s.id);
    return entry ? [{ ...entry, after: kept[i - 1]?.id }] : [];
  });
}

function addStage({ pipeline, profile, view }, { kind, after }) {
  const dropped = new Set(list(profile.drop));
  const kept = view.filter((s) => !dropped.has(s.id));
  const land = kept.findIndex((s) => s.kind === 'land');
  const ids = new Set([...pipeline.stages, ...view].map((s) => s.id));
  const stage = newStage(kind, freeName(kind, ids), allRoles(pipeline, profile));
  const anchor = after ?? kept[(land === -1 ? kept.length : land) - 1]?.id;
  profile.add = [...list(profile.add), { after: anchor, stage }];
}

function removeStage({ profile, view }, { id }) {
  const added = entryOf(profile, id);
  if (!added) {
    profile.drop = [...new Set([...list(profile.drop), id])];
  }
  chain(profile, added ? view.filter((s) => s.id !== id) : view);
  delete profile.stages?.[id];
  delete profile.agents?.[id];
}

function restoreStage({ profile }, { id }) {
  profile.drop = list(profile.drop).filter((other) => other !== id);
}

function addAgent(context, { stage: id }) {
  const { pipeline, profile, view } = context;
  const { kind } = view.find((s) => s.id === id);
  const agent = newAgent(kind, allRoles(pipeline, profile));
  const added = entryOf(profile, id);
  if (added) {
    added.stage.agents = [...list(added.stage.agents), agent];
  } else {
    profile.agents ??= {};
    profile.agents[id] = [...list(profile.agents[id]), agent];
    const set = profile.stages?.[id];
    if (set?.agents) {
      set.agents = [...set.agents, structuredClone(agent)];
    }
  }
  if (kind === 'work') {
    reorder(context, (order) => [...order, agent.role]);
  }
}

function removeAgent(context, { stage: id, role }) {
  const { pipeline, profile } = context;
  const others = (agents) => list(agents).filter((a) => a.role !== role);
  const added = entryOf(profile, id);
  const base = rolesIn(pipeline.stages.find((s) => s.id === id)?.agents);
  if (!added && base.includes(role)) {
    profile.remove = [...new Set([...list(profile.remove), role])];
    return;
  }
  if (added) {
    added.stage.agents = others(added.stage.agents);
  } else if (profile.agents?.[id]) {
    profile.agents[id] = others(profile.agents[id]);
  }
  const set = profile.stages?.[id];
  if (set?.agents) {
    set.agents = others(set.agents);
  }
  reorder(context, (order) => order.filter((name) => name !== role));
}

function restoreAgent({ profile }, { role }) {
  profile.remove = list(profile.remove).filter((other) => other !== role);
}

function assign(target, key, value) {
  if (value === undefined) {
    delete target[key];
  } else {
    target[key] = value;
  }
}

function renameAdded({ pipeline, profile, view }, added, to) {
  if (!to || [...pipeline.stages, ...view].some((s) => s.id === to)) {
    return;
  }
  const from = added.stage.id;
  for (const entry of profile.add.filter((e) => e !== added && e.after === from)) {
    entry.after = to;
  }
  added.stage.id = to;
}

function setStage(context, { stage: id, key, value }) {
  const { pipeline, profile } = context;
  const added = entryOf(profile, id);
  if (added) {
    if (key === 'id') {
      renameAdded(context, added, value);
    } else {
      assign(added.stage, key, isObject(value) && isEmpty(value) ? undefined : value);
    }
    return;
  }
  const base = pipeline.stages.find((s) => s.id === id);
  const set = settingsOf(profile, id);
  assign(set, key, value === undefined || same(value, base?.[key]) ? undefined : value);
}

function setAgent(context, { stage: id, role, key, value }) {
  const { pipeline, profile, view } = context;
  const find = (agents) => list(agents).find((a) => a.role === role);
  const added = entryOf(profile, id);
  const appended = added ? find(added.stage.agents) : find(profile.agents?.[id]);
  if (appended) {
    const used = () => [...allRoles(pipeline, profile), ...view.flatMap((s) => rolesIn(s.agents))];
    if (key === 'role' && (!value || used().includes(value))) {
      return;
    }
    const replacing = find(profile.stages?.[id]?.agents);
    for (const agent of [appended, replacing].filter(Boolean)) {
      assign(agent, key, value);
    }
    if (key === 'role') {
      reorder(context, (order) => order.map((name) => (name === role ? value : name)));
    }
    return;
  }
  const base = pipeline.stages.find((s) => s.id === id)?.agents;
  const all = [...list(base), ...list(profile.agents?.[id])];
  const agents = structuredClone(profile.stages?.[id]?.agents ?? all);
  const agent = find(agents);
  if (agent) {
    assign(agent, key, value);
    assign(settingsOf(profile, id), 'agents', same(agents, all) ? undefined : agents);
  }
}

function setUnit({ profile }, edit) {
  for (const key of ['about', 'when'].filter((k) => Object.hasOwn(edit, k))) {
    assign(profile, key, edit[key] || undefined);
  }
}

function setLadder({ profile }, { key, value }) {
  profile.ladder ??= {};
  assign(profile.ladder, key, isObject(value) && isEmpty(value) ? undefined : value);
}

const OPS = {
  addStage,
  removeStage,
  restoreStage,
  addAgent,
  removeAgent,
  restoreAgent,
  set: setStage,
  setAgent,
  setUnit,
  setLadder,
};

function tidy(profile) {
  for (const key of ['stages', 'agents', 'settings']) {
    for (const [id, part] of Object.entries(profile[key] ?? {})) {
      if (isEmpty(part) || (Array.isArray(part) && part.length === 0 && key === 'agents')) {
        delete profile[key][id];
      }
    }
  }
  for (const key of ['remove', 'drop', 'add', 'stages', 'agents', 'settings', 'ladder']) {
    if (isEmpty(profile[key]) || (Array.isArray(profile[key]) && profile[key].length === 0)) {
      delete profile[key];
    }
  }
}

export function unitEdit(pipeline, unit, edit) {
  if (!Object.hasOwn(OPS, edit.op)) {
    throw new Error(`Unknown edit "${edit.op}"`);
  }
  const out = structuredClone(pipeline);
  const view = unitFlow(out, unit).stages;
  out.profiles = { ...out.profiles, [unit]: profileOf(out, unit) };
  const profile = out.profiles[unit];
  OPS[edit.op]({ pipeline: out, profile, view }, edit);
  tidy(profile);
  return out;
}
