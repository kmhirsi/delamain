// The profiles of a pipeline: named variants, chosen by a ticket label or a line of the ticket text.
import { fieldOf, isObject, stageErrors } from './pipeline-schema.mjs';

/** The built-in profile: a ticket with the line `Tests: none` gets no tester. */
export const BUILTIN_PROFILES = { 'no-tests': { when: 'Tests: none', remove: ['tester'] } };

const list = (v) => (Array.isArray(v) ? v : []);

/** True when `when` is a label of the ticket, or starts a line of its text. */
function matches(when, ticket) {
  const wanted = when.toLowerCase();
  const labels = list(ticket?.labels).map((l) => String(l?.name ?? l).toLowerCase());
  const escaped = when.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`).replaceAll(/:\s*/gu, String.raw`:\s*`);
  return labels.includes(wanted) || new RegExp(String.raw`^${escaped}(?!\w)`, 'imu').test(ticket?.body ?? '');
}

/** `stages`, with the settings that `profile` replaces. A stage keeps its id and kind. */
function replaced(stages, profile) {
  const sets = profile?.stages ?? {};
  return stages.map((s) =>
    Object.hasOwn(sets, s?.id) ? { ...s, ...structuredClone(sets[s.id]), id: s.id, kind: s.kind } : s,
  );
}

/** `stages`, without the roles in `removed`. */
const without = (stages, removed) =>
  stages.map((s) => {
    const out = structuredClone(s);
    if (Array.isArray(out?.agents)) {
      out.agents = out.agents.filter((a) => !removed.has(a?.role));
    }
    if (Array.isArray(out?.order)) {
      out.order = out.order.filter((role) => !removed.has(role));
    }
    return out;
  });

/**
 * The pipeline of one ticket (`{ body, labels }`): with the changes of the first profile that matches, which
 * `profile` names, and without the roles that `skipWhen` removes. The profiles of the pipeline come in their
 * order; the built-in ones that it does not name come last.
 */
export function resolvePipeline(pipeline, ticket) {
  const out = structuredClone(pipeline);
  const profiles = { ...out.profiles, ...BUILTIN_PROFILES, ...out.profiles };
  const [name, profile] = Object.entries(profiles).find(([, p]) => matches(p.when, ticket)) ?? [];
  const stages = replaced(out.stages, profile);
  const removed = new Set(profile?.remove);
  for (const a of stages.flatMap((s) => s.agents ?? [])) {
    if (a.skipWhen && matches(a.skipWhen, ticket)) {
      removed.add(a.role);
    }
  }
  out.stages = without(stages, removed);
  if (name) {
    out.profile = name;
  }
  return out;
}

/** The errors of the settings `set` that replace those of the stage `id`. */
function oneSettingErrors([id, set], stages, field) {
  const at = fieldOf(field, id);
  const stage = stages.find((s) => s?.id === id);
  if (!stage) {
    return [{ field: at, message: `no stage has the id "${id}"` }];
  }
  if (!isObject(set)) {
    return [];
  }
  const fixed = ['id', 'kind']
    .filter((key) => Object.hasOwn(set, key))
    .map((key) => ({ field: fieldOf(at, key), message: 'cannot be replaced' }));
  const [changed] = replaced([stage], { stages: { [id]: set } });
  return [...fixed, ...stageErrors(changed, at)];
}

/** The replaced settings: each names a stage and gives it a valid shape. */
function settingErrors(sets, stages, field) {
  const entries = Object.entries(isObject(sets) ? sets : {});
  return entries.flatMap((entry) => oneSettingErrors(entry, stages, field));
}

/** A profile removes known roles, and leaves a worker and a reviewer in each stage. */
function removeErrors(profile, { stages, applied, field }) {
  const remove = list(profile?.remove);
  const roles = new Set([...stages, ...applied].flatMap((s) => list(s?.agents).map((a) => a?.role)));
  const unknown = remove.flatMap((role, k) =>
    roles.has(role) ? [] : [{ field: `${field}[${k}]`, message: `no stage has the role "${role}"` }],
  );
  const emptied = applied
    .filter((s) => s?.kind === 'work' || s?.kind === 'review')
    .filter((s) => list(s.agents).length > 0 && list(s.agents).every((a) => remove.includes(a?.role)))
    .map((s) => ({ field, message: `leaves the stage "${s.id}" with no agent` }));
  return [...unknown, ...emptied];
}

const errorLine = (e) => `${e.field}: ${e.message}`;

function oneProfileErrors(name, profile, { stages, check }) {
  const field = `profiles.${name}`;
  const settings = settingErrors(profile?.stages, stages, fieldOf(field, 'stages'));
  const applied = settings.length > 0 ? stages : replaced(stages, profile);
  const removal = removeErrors(profile, { stages, applied, field: fieldOf(field, 'remove') });
  if (settings.length > 0 || !profile?.stages) {
    return [...settings, ...removal];
  }
  // The names, agents and merge order of the changed pipeline: only what the profile makes wrong.
  const before = new Set(check(stages).map((e) => errorLine(e)));
  const changed = without(applied, new Set(list(profile.remove)));
  const after = check(changed)
    .map((e) => errorLine(e))
    .filter((line) => !before.has(line))
    .map((message) => ({ field: fieldOf(field, 'stages'), message }));
  return [...removal, ...after];
}

/** All that is wrong with `profiles`. `check(stages)`: the errors of the names and agents of a list of stages. */
export function profileErrors(profiles, stages, check) {
  if (!isObject(profiles)) {
    return [];
  }
  return Object.entries(profiles).flatMap(([name, profile]) => oneProfileErrors(name, profile, { stages, check }));
}
