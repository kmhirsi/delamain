// The geometry of the round flow, in drawing units. The page scales the units with the width.

/**
 * `base` is the least width of a node of each kind, `char` that of one letter of its name; `first` is the gap
 * after the workers.
 */
export const SIZES = {
  narrow: { base: { work: 70, merge: 56, gates: 54, review: 68, land: 40 }, char: 6.5, first: 20, gap: 12 },
  wide: { base: { work: 110, merge: 100, gates: 96, review: 112, land: 70 }, char: 7, first: 50, gap: 34 },
};
const HEIGHT = 112;
/** The distance of two worker rows. */
const ROW = 34;
/** The room in a node beside its name: for its mark, and also for one orb. */
const MARK = 14;
const ORB = 28;

/** The width of a column of nodes: its kind's, or what the longest name and the orbs need. */
function widthOf(parts, size) {
  return Math.max(
    ...parts.map(({ id, kind, roles }) => {
      const agents = kind === 'work' || kind === 'review';
      const name = id.length * size.char + (agents ? ORB : MARK);
      // The reviewers of a stage show their orbs side by side.
      const more = kind === 'review' ? Math.max(roles.length - 1, 0) : 0;
      return Math.max(size.base[kind], name) + more * ORB;
    }),
  );
}

/**
 * The place of each node: the workers one below the other, then each part in a row. `parts` are
 * `{ id, kind, roles }`.
 */
export function layoutOf(workers, parts, size) {
  const height = HEIGHT + ROW * Math.max(workers.length - 2, 0);
  const middle = height / 2;
  const column = widthOf(workers, size);
  const places = workers.map((part, i) => ({
    ...part,
    x: 0,
    w: column,
    y: middle + (i - (workers.length - 1) / 2) * ROW,
  }));
  let width = column;
  for (const [i, part] of parts.entries()) {
    const x = width + (i === 0 ? size.first : size.gap);
    const w = widthOf([part], size);
    places.push({ ...part, x, w, y: middle });
    width = x + w;
  }
  return { width, height, middle, places, count: workers.length };
}
