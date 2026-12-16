import { addAgent, removeAgent, removeStage, renameRole, renameStage } from './pipeline-draft.mjs';
import { profileOf, unitEdit, unitFlow } from './pipeline-units.mjs';

export function baseTarget(i, editing) {
  const stage = editing.draft.stages[i];
  const path = `stages[${i}]`;
  return {
    unit: null,
    get: () => stage,
    path: (key) => `${path}.${key}`,
    agentPath: (k) => `${path}.agents[${k}]`,
    ownAgent: () => true,
    set: (key, value) => {
      const empty = key === 'back' && Object.values(value).every((v) => v === undefined);
      stage[key] = empty ? undefined : value;
    },
    setAgent: (k, key, value) => {
      if (key === 'role') {
        renameRole(editing.draft, stage.agents[k], value);
      } else {
        stage.agents[k][key] = value;
      }
    },
    addAgent: () => addAgent(editing.draft, stage),
    removeAgent: (k) => removeAgent(editing.draft, stage, k),
    removeStage: () => removeStage(editing.draft, i),
    rename: (id) => renameStage(editing.draft, stage, id),
  };
}

export function unitTarget(view, editing) {
  const { unit } = editing;
  const field = `profiles.${unit}`;
  let { id } = view;
  const roles = (view.agents ?? []).map((a) => a.role);
  const profile = () => profileOf(editing.draft, unit);
  const addedAt = () => (profile().add ?? []).findIndex((e) => e.stage?.id === id);
  const apply = (edit) => editing.apply(unitEdit(editing.draft, unit, edit));
  const root = () => (addedAt() === -1 ? `${field}.stages.${id}` : `${field}.add[${addedAt()}].stage`);
  const get = () => unitFlow(editing.draft, unit).stages.find((s) => s.id === id);
  const appendedAt = (role) => (profile().agents?.[id] ?? []).findIndex((a) => a.role === role);
  return {
    unit,
    get,
    added: addedAt() !== -1,
    path: (key) => `${root()}.${key}`,
    agentPath: (k) => {
      const role = roles[k];
      if (addedAt() !== -1) {
        return `${root()}.agents[${k}]`;
      }
      if (appendedAt(role) !== -1) {
        return `${field}.agents.${id}[${appendedAt(role)}]`;
      }
      const at = (profile().stages?.[id]?.agents ?? []).findIndex((a) => a.role === role);
      return `${root()}.agents[${at === -1 ? k : at}]`;
    },
    ownAgent: (k) => addedAt() !== -1 || appendedAt(roles[k]) !== -1,
    set: (key, value) => apply({ op: 'set', stage: id, key, value }),
    setAgent: (k, key, value) => {
      apply({ op: 'setAgent', stage: id, role: roles[k], key, value });
      if (key === 'role') {
        roles[k] = get().agents[k].role;
      }
    },
    addAgent: () => apply({ op: 'addAgent', stage: id }),
    removeAgent: (k) => apply({ op: 'removeAgent', stage: id, role: roles[k] }),
    removeStage: () => apply({ op: 'removeStage', id }),
    rename: (next) => {
      const at = addedAt();
      apply({ op: 'set', stage: id, key: 'id', value: next });
      id = profile().add[at].stage.id;
    },
  };
}
