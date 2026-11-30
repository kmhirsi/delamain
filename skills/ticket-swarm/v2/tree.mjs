// The design tree of a plan session (SPEC 5.5): where each decision goes, and what a changed answer opens again.
// Pure: no DOM.

/** The column of each decision: one after the last of the decisions it depends on. A cycle ends at its start. */
function columns(parents) {
  const found = new Map();
  const visiting = new Set();
  const column = (id) => {
    if (!found.has(id)) {
      visiting.add(id);
      const before = parents.get(id).filter((p) => !visiting.has(p));
      found.set(id, Math.max(-1, ...before.map((p) => column(p))) + 1);
      visiting.delete(id);
    }
    return found.get(id);
  };
  for (const id of parents.keys()) {
    column(id);
  }
  return found;
}

/**
 * The row of each decision in its column, near the rows of the decisions it depends on. Columns are centred on each
 * other, so the rows of two columns compare by their distance from the middle.
 */
function rows(parents, column) {
  const row = new Map();
  const middle = new Map();
  const last = Math.max(-1, ...column.values());
  for (let c = 0; c <= last; c += 1) {
    const ids = [...parents.keys()].filter((id) => column.get(id) === c);
    const weight = (id) => {
      const placed = parents.get(id).filter((p) => middle.has(p));
      return placed.reduce((sum, p) => sum + middle.get(p), 0) / Math.max(1, placed.length);
    };
    for (const [i, id] of ids.toSorted((a, b) => weight(a) - weight(b)).entries()) {
      row.set(id, i);
      middle.set(id, i - (ids.length - 1) / 2);
    }
  }
  return row;
}

/**
 * The layout of the tree. Each node is its decision with a `column` and a `row` (from 0); each edge goes from a
 * decision to one that names it in `after`. `reopens(id)` gives the ids of the decisions after `id`, also through
 * other decisions: a changed answer of `id` opens them again.
 * @param {{ id: string, after?: string[] }[]} decisions
 */
export function treeLayout(decisions) {
  const known = new Set(decisions.map((d) => d.id));
  const parents = new Map(
    decisions.map((d) => [d.id, [...new Set(d.after)].filter((p) => p !== d.id && known.has(p))]),
  );
  const column = columns(parents);
  const row = rows(parents, column);
  const edges = [...parents].flatMap(([to, list]) => list.map((from) => ({ from, to })));
  const reopens = (id) => {
    const found = new Set([id]);
    // A set also visits what is added during the loop.
    for (const from of found) {
      for (const edge of edges) {
        if (edge.from === from) {
          found.add(edge.to);
        }
      }
    }
    return decisions.map((d) => d.id).filter((other) => other !== id && found.has(other));
  };
  const nodes = decisions.map((d) => ({ ...d, column: column.get(d.id), row: row.get(d.id) }));
  return { nodes, edges, reopens };
}
