const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

const list = (v) => (Array.isArray(v) ? v : []);

export function replaced(stages, profile) {
  const sets = profile?.stages ?? {};
  return stages.map((s) =>
    Object.hasOwn(sets, s?.id) ? { ...s, ...structuredClone(sets[s.id]), id: s.id, kind: s.kind } : s,
  );
}

export function shaped(stages, profile) {
  const dropped = new Set(list(profile?.drop));
  const out = structuredClone(stages.filter((s) => !dropped.has(s?.id)));
  for (const entry of list(profile?.add)) {
    const at = out.findIndex((s) => s?.id === entry?.after);
    if (at !== -1 && isObject(entry?.stage)) {
      out.splice(at + 1, 0, structuredClone(entry.stage));
    }
  }
  const more = isObject(profile?.agents) ? profile.agents : {};
  const appended = (s) => (Object.hasOwn(more, s?.id) && Array.isArray(more[s.id]) ? more[s.id] : []);
  const workers = out.filter((s) => s?.kind === 'work').flatMap((s) => appended(s).map((a) => a?.role));
  for (const s of out) {
    const added = appended(s);
    if (s?.kind === 'merge' && Array.isArray(s.order)) {
      s.order.push(...workers.filter((role) => !s.order.includes(role)));
    } else if (added.length > 0) {
      s.agents = [...list(s.agents), ...structuredClone(added)];
    }
  }
  return out;
}

export const without = (stages, removed) =>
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
