import { allRoles, freeName, newAgent, newStage, profileOf } from './pipeline-units.mjs';

export { unitEdit, unitFlow } from './pipeline-units.mjs';

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

const staffed = ({ agents }) => agents === undefined || (Array.isArray(agents) && agents.every((a) => isObject(a)));

export function editable(pipeline) {
  const stages = pipeline?.stages;
  return Array.isArray(stages) && stages.every((s) => isObject(s) && staffed(s));
}

const stageOfKind = (draft, kind) => draft.stages.find((s) => s.kind === kind);

export function flowPipeline(draft) {
  const workers = (stageOfKind(draft, 'work')?.agents ?? []).map((a) => String(a.role ?? ''));
  return { workers: workers.length > 0 ? workers : ['?'], stages: draft.stages };
}

const listed = new WeakMap();

const nameOf = (agent) => listed.get(agent) ?? agent.role;

const unitsOf = (draft) => Object.keys(draft.profiles ?? {});

const rolesOf = (draft) => {
  const roles = new Set(draft.stages.flatMap((s) => (s.agents ?? []).flatMap((a) => [a.role, nameOf(a)])));
  for (const unit of unitsOf(draft)) {
    for (const role of allRoles(draft, profileOf(draft, unit))) {
      roles.add(role);
    }
  }
  return roles;
};

const idsOf = (draft) => {
  const added = unitsOf(draft).flatMap((unit) => profileOf(draft, unit).add ?? []);
  return new Set([...draft.stages.map((s) => s.id), ...added.map((e) => e?.stage?.id)]);
};

export function addAgent(draft, stage) {
  const agent = newAgent(stage.kind, rolesOf(draft));
  stage.agents = [...(stage.agents ?? []), agent];
  const order = stageOfKind(draft, 'merge')?.order;
  if (stage.kind === 'work' && Array.isArray(order)) {
    order.push(agent.role);
  }
}

function replaceRole(draft, from, to) {
  const change = (list) => list.flatMap((name) => (name === from ? (to ?? []) : name));
  const merge = stageOfKind(draft, 'merge');
  if (Array.isArray(merge?.order)) {
    merge.order = change(merge.order);
  }
  if (draft.profiles) {
    draft.profiles = Object.fromEntries(
      Object.entries(draft.profiles).flatMap(([name, profile]) => {
        if (!Array.isArray(profile?.remove) || !profile.remove.includes(from)) {
          return [[name, profile]];
        }
        const next = { ...profile, remove: change(profile.remove) };
        if (next.remove.length === 0) {
          delete next.remove;
        }
        return Object.keys(next).some((key) => key !== 'when') ? [[name, next]] : [];
      }),
    );
  }
}

const taken = (draft, agent, name) =>
  draft.stages.some((s) => (s.agents ?? []).some((a) => a !== agent && (a.role === name || nameOf(a) === name)));

function dropRole(draft, agent) {
  const name = nameOf(agent);
  if (!taken(draft, agent, name)) {
    replaceRole(draft, name);
  }
}

export function removeAgent(draft, stage, i) {
  const [agent] = stage.agents.slice(i, i + 1);
  dropRole(draft, agent);
  stage.agents.splice(i, 1);
}

export function renameRole(draft, agent, role) {
  const from = nameOf(agent);
  const own = Boolean(from) && !taken(draft, agent, from);
  agent.role = role;
  if (!role || taken(draft, agent, role)) {
    listed.set(agent, own ? from : '');
    return;
  }
  if (own) {
    replaceRole(draft, from, role);
  }
  listed.set(agent, role);
}

export function renameStage(draft, stage, id) {
  if (stage.kind === 'work' && draft.back?.to === stage.id) {
    draft.back.to = id;
  }
  stage.id = id;
}

export function addStage(draft, kind) {
  const id = freeName(kind, idsOf(draft));
  const stage = newStage(kind, id, rolesOf(draft));
  const land = draft.stages.findIndex((s) => s.kind === 'land');
  const at = land === -1 ? draft.stages.length : land;
  draft.stages.splice(at, 0, stage);
  return at;
}

export function removeStage(draft, i) {
  for (const agent of draft.stages[i].agents ?? []) {
    dropRole(draft, agent);
  }
  draft.stages.splice(i, 1);
}

const MOVABLE = new Set(['gates', 'review']);

export const canMove = (draft, i, by) => MOVABLE.has(draft.stages[i]?.kind) && MOVABLE.has(draft.stages[i + by]?.kind);

export function moveStage(draft, i, by) {
  const { stages } = draft;
  [stages[i], stages[i + by]] = [stages[i + by], stages[i]];
}

export const within = (field, path) => field === path || field.startsWith(`${path}.`) || field.startsWith(`${path}[`);
