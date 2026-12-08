// The blocking graph of a run: for each open member, the open members it blocks.

/**
 * @param {number[]} members issue numbers of the run
 * @param {(n: number) => { state: string, blocks: number[] }} read reads one issue (called once per number)
 * @returns {Map<number, number[]>} open member -> open members it blocks; closed members have no entry
 */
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
