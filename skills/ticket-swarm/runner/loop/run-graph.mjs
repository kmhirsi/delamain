export function runGraph(members, read) {
  const issues = new Map();
  for (const n of members) {
    if (!issues.has(n)) issues.set(n, read(n));
  }
  const open = (n) => issues.get(n)?.state === 'OPEN';
  const graph = new Map();
  for (const n of issues.keys()) {
    if (!open(n)) continue;
    const blocked = new Set();
    for (const m of issues.get(n).blocks ?? []) {
      if (m !== n && issues.has(m) && open(m)) blocked.add(m);
    }
    graph.set(n, [...blocked]);
  }
  return graph;
}
