// `score` and `rankGroup`: rank startable tickets by the open tickets they transitively unblock.
// The graph maps each open ticket to the open tickets it blocks (blocks edges).

/**
 * Score ticket `n` over the blocks graph.
 * - dependents: distinct open tickets reachable from `n` (n itself excluded).
 * - chain: number of tickets on the longest path from `n` (0 for a leaf).
 * Cycles are cut: a ticket already on the current path is not followed again.
 * @param {number} n
 * @param {Map<number, number[]>} graph
 * @returns {{ dependents: number, chain: number }}
 */
export function score(n, graph) {
  const reached = new Set();
  const stack = [n];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const next of graph.get(cur) ?? []) {
      if (next !== n && !reached.has(next)) {
        reached.add(next);
        stack.push(next);
      }
    }
  }

  const onPath = new Set([n]);
  const depthMemo = new Map();
  const depth = (node) => {
    if (depthMemo.has(node)) {
      return depthMemo.get(node);
    }
    onPath.add(node);
    let best = 0;
    for (const next of graph.get(node) ?? []) {
      if (!onPath.has(next)) {
        best = Math.max(best, 1 + depth(next));
      }
    }
    onPath.delete(node);
    depthMemo.set(node, best);
    return best;
  };

  return { dependents: reached.size, chain: depth(n) };
}

/**
 * Sort the numbers of `group` by dependents (desc), then chain (desc).
 * The sort is stable, so ties keep the input order.
 * @param {number[]} group
 * @param {Map<number, number[]>} graph
 * @returns {number[]}
 */
export function rankGroup(group, graph) {
  const scored = group.map((n) => ({ n, ...score(n, graph) }));
  scored.sort((a, b) => b.dependents - a.dependents || b.chain - a.chain);
  return scored.map((s) => s.n);
}
