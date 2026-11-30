// The changes of the pipeline editor on a draft of the file. No DOM and no Node, so a test can import it.

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** True when `stage` has no agents, or a list of agent objects. */
const staffed = ({ agents }) => agents === undefined || (Array.isArray(agents) && agents.every((a) => isObject(a)));

/** A pipeline the editor can draw: a list of stage objects, each with a list of agent objects if it has one. */
export function editable(pipeline) {
  const stages = pipeline?.stages;
  return Array.isArray(stages) && stages.every((s) => isObject(s) && staffed(s));
}

const stageOfKind = (draft, kind) => draft.stages.find((s) => s.kind === kind);

/** What the round flow reads of `draft`. A pipeline with no worker still draws one node. */
export function flowPipeline(draft) {
  const workers = (stageOfKind(draft, 'work')?.agents ?? []).map((a) => String(a.role ?? ''));
  return { workers: workers.length > 0 ? workers : ['?'], stages: draft.stages };
}

/** `base`, else `base-2`, `base-3`, …: the first that is not in `taken`. */
function freeName(base, taken) {
  let name = base;
  for (let i = 2; taken.has(name); i++) {
    name = `${base}-${i}`;
  }
  return name;
}

/** The name of a renamed agent in the lists of roles. It stays while the typed role is empty or taken. */
const listed = new WeakMap();

const nameOf = (agent) => listed.get(agent) ?? agent.role;

const rolesOf = (draft) => new Set(draft.stages.flatMap((s) => (s.agents ?? []).flatMap((a) => [a.role, nameOf(a)])));

/** The new agent of a `work` or `review` stage. */
function newAgent(draft, kind) {
  return kind === 'work'
    ? { role: freeName('worker', rolesOf(draft)), agent: 'swarm-coder', owns: 'docs' }
    : { role: freeName('reviewer', rolesOf(draft)), agent: 'swarm-reviewer' };
}

/** Adds an agent to `stage`. A worker also joins the merge order. */
export function addAgent(draft, stage) {
  const agent = newAgent(draft, stage.kind);
  stage.agents = [...(stage.agents ?? []), agent];
  const order = stageOfKind(draft, 'merge')?.order;
  if (stage.kind === 'work' && Array.isArray(order)) {
    order.push(agent.role);
  }
}

/** Puts `to` in the place of the role `from` in each list of roles; with no `to`, it drops the role. */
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
        // A profile that removes nothing and replaces no setting has no use.
        return next.remove || next.stages ? [[name, next]] : [];
      }),
    );
  }
}

/** True when an agent other than `agent` has the role `name`, or holds it in the lists. */
const taken = (draft, agent, name) =>
  draft.stages.some((s) => (s.agents ?? []).some((a) => a !== agent && (a.role === name || nameOf(a) === name)));

/** Drops the role of an agent that goes away, unless another agent has it: then its lists stay. */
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

/** Renames a role, also in the merge order and in the profiles. */
export function renameRole(draft, agent, role) {
  const from = nameOf(agent);
  // A shared name cannot tell which entries are those of this agent.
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

/** Renames a stage; the way back follows the `work` stage. */
export function renameStage(draft, stage, id) {
  if (stage.kind === 'work' && draft.back?.to === stage.id) {
    draft.back.to = id;
  }
  stage.id = id;
}

/** Adds a `gates` or `review` stage before the `land` stage. Returns its place. */
export function addStage(draft, kind) {
  const id = freeName(kind, new Set(draft.stages.map((s) => s.id)));
  const stage =
    kind === 'gates'
      ? { id, kind, commands: [], fail: 'soft' }
      : { id, kind, agents: [newAgent(draft, kind)], fail: 'hard' };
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

/** True when the stage `i` and its neighbour at `i + by` can change places: both are check stages. */
export const canMove = (draft, i, by) => MOVABLE.has(draft.stages[i]?.kind) && MOVABLE.has(draft.stages[i + by]?.kind);

export function moveStage(draft, i, by) {
  const { stages } = draft;
  [stages[i], stages[i + by]] = [stages[i + by], stages[i]];
}

/** True when the error of `field` is one of the control of `path`. */
export const within = (field, path) => field === path || field.startsWith(`${path}.`) || field.startsWith(`${path}[`);
