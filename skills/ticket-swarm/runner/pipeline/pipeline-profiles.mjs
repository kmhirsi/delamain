import { defErrors, fieldOf, isObject, stageErrors } from './pipeline-schema.mjs';
import { replaced, shaped, without } from './pipeline-shape.mjs';

export const BUILTIN_PROFILES = { 'no-tests': { when: 'Tests: none', remove: ['tester'] } };

const list = (v) => (Array.isArray(v) ? v : []);

const FIXED = new Set(['work', 'merge', 'land']);

function matches(when, ticket) {
  if (typeof when !== 'string') {
    return false;
  }
  const wanted = when.toLowerCase();
  const labels = list(ticket?.labels).map((l) => String(l?.name ?? l).toLowerCase());
  const escaped = when.replaceAll(/[$()*+.?[\\\]^{|}]/gu, String.raw`\$&`).replaceAll(/:\s*/gu, String.raw`:\s*`);
  return labels.includes(wanted) || new RegExp(String.raw`^${escaped}(?!\w)`, 'imu').test(ticket?.body ?? '');
}

export function unitOf(ticket) {
  const m = /^unit:[ \t]*(\S+)/imu.exec(ticket?.body ?? '');
  return m ? m[1] : null;
}

function pick(profiles, ticket) {
  const named = unitOf(ticket);
  if (named !== null) {
    return Object.hasOwn(profiles, named) ? { name: named, profile: profiles[named] } : { unknown: named };
  }
  const [name, profile] = Object.entries(profiles).find(([, p]) => matches(p?.when, ticket)) ?? [];
  return { name, profile };
}

export function resolvePipeline(pipeline, ticket) {
  const out = structuredClone(pipeline);
  const profiles = { ...out.profiles, ...BUILTIN_PROFILES, ...out.profiles };
  const { name, profile, unknown } = pick(profiles, ticket);
  if (unknown !== undefined) {
    out.unknownUnit = unknown;
    return out;
  }
  const stages = replaced(shaped(out.stages, profile), profile);
  const removed = new Set(profile?.remove);
  for (const a of stages.flatMap((s) => s.agents ?? [])) {
    if (a.skipWhen && matches(a.skipWhen, ticket)) {
      removed.add(a.role);
    }
  }
  out.stages = without(stages, removed);
  if (isObject(profile?.ladder)) {
    out.ladder = { ...out.ladder, ...structuredClone(profile.ladder) };
  }
  if (name) {
    out.profile = name;
  }
  return out;
}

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

function settingErrors(sets, stages, field) {
  const entries = Object.entries(isObject(sets) ? sets : {});
  return entries.flatMap((entry) => oneSettingErrors(entry, stages, field));
}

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

const idLines = (errors, stages) =>
  errors.map((e) =>
    errorLine(e).replace(/^stages\[(\d+)\]/u, (all, i) => (stages[i]?.id ? `stages.${stages[i].id}` : all)),
  );

const kindOf = (stages, id) => stages.find((s) => s?.id === id)?.kind;

function dropErrors(profile, stages, field) {
  return list(profile?.drop).flatMap((id, k) => {
    const kind = kindOf(stages, id);
    if (!kind) {
      return [{ field: `${field}[${k}]`, message: `no stage has the id "${id}"` }];
    }
    return FIXED.has(kind) ? [{ field: `${field}[${k}]`, message: `cannot drop the "${kind}" stage` }] : [];
  });
}

function addErrors(profile, stages, field) {
  const dropped = new Set(list(profile?.drop));
  const kinds = new Map(stages.filter((s) => !dropped.has(s?.id)).map((s) => [s?.id, s?.kind]));
  return list(profile?.add).flatMap((entry, k) => {
    const at = `${field}[${k}]`;
    const out = [];
    const after = kinds.get(entry?.after);
    if (!after) {
      out.push({ field: `${at}.after`, message: `no stage has the id "${entry?.after}"` });
    } else if (after === 'work' || after === 'land') {
      out.push({ field: `${at}.after`, message: `no stage can come after the "${after}" stage` });
    }
    const kind = entry?.stage?.kind;
    if (FIXED.has(kind)) {
      out.push({ field: `${at}.stage.kind`, message: `cannot add a "${kind}" stage` });
    }
    if (isObject(entry?.stage)) {
      kinds.set(entry.stage.id, kind);
    }
    return out;
  });
}

function moreAgentErrors(profile, stages, field) {
  const more = isObject(profile?.agents) ? profile.agents : {};
  return Object.entries(more).flatMap(([id, agents]) => {
    const at = fieldOf(field, id);
    const kind = kindOf(stages, id);
    if (!kind) {
      return [{ field: at, message: `no stage has the id "${id}"` }];
    }
    if (kind !== 'work' && kind !== 'review') {
      return [{ field: at, message: `a "${kind}" stage takes no agents` }];
    }
    const def = kind === 'work' ? 'worker' : 'reviewer';
    return list(agents).flatMap((a, k) => defErrors(def, a, `${at}[${k}]`));
  });
}

function oneProfileErrors(name, profile, { stages, check }) {
  const field = `profiles.${name}`;
  const shape = [
    ...dropErrors(profile, stages, fieldOf(field, 'drop')),
    ...addErrors(profile, stages, fieldOf(field, 'add')),
  ];
  const reshaped = shape.length > 0 ? stages : shaped(stages, profile);
  shape.push(...moreAgentErrors(profile, reshaped, fieldOf(field, 'agents')));
  const settings = settingErrors(profile?.stages, reshaped, fieldOf(field, 'stages'));
  const broken = shape.length > 0 || settings.length > 0;
  const applied = broken ? reshaped : replaced(reshaped, profile);
  const removal = removeErrors(profile, { stages, applied, field: fieldOf(field, 'remove') });
  const changes = ['stages', 'drop', 'add', 'agents'].some((key) => profile?.[key] !== undefined);
  if (broken || !changes) {
    return [...shape, ...settings, ...removal];
  }
  const changed = without(applied, new Set(list(profile.remove)));
  if (!changed.some((s) => s?.kind === 'review')) {
    return [...removal, { field: fieldOf(field, 'drop'), message: 'leaves the unit with no "review" stage' }];
  }
  const before = new Set(idLines(check(stages), stages));
  const at = profile.stages ? fieldOf(field, 'stages') : field;
  const lines = check(changed).map((e) => errorLine(e));
  const after = idLines(check(changed), changed)
    .flatMap((line, k) => (before.has(line) ? [] : [lines[k]]))
    .map((message) => ({ field: at, message }));
  return [...removal, ...after];
}

export function profileErrors(profiles, stages, check) {
  if (!isObject(profiles)) {
    return [];
  }
  return Object.entries(profiles).flatMap(([name, profile]) => oneProfileErrors(name, profile, { stages, check }));
}
