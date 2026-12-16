export const SIZES = {
  narrow: { base: { work: 70, merge: 56, gates: 54, review: 68, land: 40 }, char: 6.5, first: 20, gap: 12 },
  wide: { base: { work: 110, merge: 100, gates: 96, review: 112, land: 70 }, char: 7, first: 50, gap: 34 },
};
const HEIGHT = 112;
const ROW = 34;
const MARK = 14;
const ORB = 28;

function widthOf(parts, size) {
  return Math.max(
    ...parts.map(({ id, kind, roles }) => {
      const agents = kind === 'work' || kind === 'review';
      const name = id.length * size.char + (agents ? ORB : MARK);
      const more = kind === 'review' ? Math.max(roles.length - 1, 0) : 0;
      return Math.max(size.base[kind], name) + more * ORB;
    }),
  );
}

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
