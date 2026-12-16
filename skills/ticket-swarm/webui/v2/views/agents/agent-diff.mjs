const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v) => (Array.isArray(v) ? v : []);

function commonFrom(a, b) {
  const table = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let k = b.length - 1; k >= 0; k--) {
      table[i][k] = a[i] === b[k] ? table[i + 1][k + 1] + 1 : Math.max(table[i + 1][k], table[i][k + 1]);
    }
  }
  return table;
}

export function lineDiff(before, after) {
  const b = after.split('\n');
  if (before === null || before === undefined) {
    return b.map((text, i) => ({ n: i + 1, text, mark: null }));
  }
  const a = before.split('\n');
  const table = commonFrom(a, b);
  const out = [];
  let i = 0;
  let k = 0;
  while (i < a.length || k < b.length) {
    if (i < a.length && k < b.length && a[i] === b[k]) {
      out.push({ n: k + 1, text: b[k], mark: null });
      i += 1;
      k += 1;
    } else if (i < a.length && (k === b.length || table[i + 1][k] >= table[i][k + 1])) {
      out.push({ n: null, text: a[i], mark: 'old' });
      i += 1;
    } else {
      out.push({ n: k + 1, text: b[k], mark: 'new' });
      k += 1;
    }
  }
  return out;
}

export function changedKeys(before, after) {
  if (!isObject(before) || !isObject(after)) {
    return {};
  }
  const same = (key) => JSON.stringify(before[key]) === JSON.stringify(after[key]);
  const marks = {};
  for (const key of Object.keys(after).filter((k) => !same(k))) {
    marks[key] = Object.hasOwn(before, key) ? 'changed' : 'new';
  }
  for (const key of Object.keys(before).filter((k) => !Object.hasOwn(after, k))) {
    marks[key] = 'old';
  }
  return marks;
}

const roles = (agents) =>
  list(agents)
    .map((a) => a?.role)
    .join(', ');

export function unitChanges(unit) {
  if (!isObject(unit)) {
    return [];
  }
  const stages = isObject(unit.stages) ? Object.entries(unit.stages) : [];
  const agents = isObject(unit.agents) ? Object.entries(unit.agents) : [];
  return [
    unit.when ? `A ticket gets the unit by: ${unit.when}.` : null,
    ...list(unit.remove).map((role) => `The agent ${role} is removed.`),
    ...list(unit.drop).map((id) => `The ${id} stage is dropped.`),
    ...list(unit.add).map((e) => `The ${e?.stage?.id} stage is added${e?.after ? ` after ${e.after}` : ''}.`),
    ...stages.map(([id, set]) => `The ${id} stage changes: ${Object.keys(set ?? {}).join(', ')}.`),
    ...agents.map(([id, own]) => `The ${id} stage gets: ${roles(own)}.`),
    isObject(unit.ladder) ? `The ladder changes: ${Object.keys(unit.ladder).join(', ')}.` : null,
    isObject(unit.settings) ? `Own run settings for: ${Object.keys(unit.settings).join(', ')}.` : null,
  ].filter(Boolean);
}
