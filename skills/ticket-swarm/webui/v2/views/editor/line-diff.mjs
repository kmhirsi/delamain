const MOST_EDITS = 600;

function furthest(v, k, d) {
  const down = k === -d || (k !== d && v.get(k - 1) < v.get(k + 1));
  return down ? v.get(k + 1) : v.get(k - 1) + 1;
}

function traceOf(a, b) {
  let v = new Map([[1, 0]]);
  const trace = [];
  for (let d = 0; d <= Math.min(a.length + b.length, MOST_EDITS); d++) {
    trace.push(v);
    const next = new Map(v);
    for (let k = -d; k <= d; k += 2) {
      let x = furthest(next, k, d);
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) {
        x += 1;
      }
      next.set(k, x);
      if (x >= a.length && x - k >= b.length) {
        return { trace, d };
      }
    }
    v = next;
  }
  return null;
}

function editsOf(a, b) {
  const found = traceOf(a, b);
  if (!found) {
    return [{ from: 0, to: a.length, at: 0, until: b.length }];
  }
  const edits = [];
  let x = a.length;
  let y = b.length;
  for (let d = found.d; d > 0; d--) {
    const v = found.trace[d];
    const k = x - y;
    const down = k === -d || (k !== d && v.get(k - 1) < v.get(k + 1));
    const before = down ? k + 1 : k - 1;
    const fromX = v.get(before);
    const fromY = fromX - before;
    edits.push(
      down
        ? { from: fromX, to: fromX, at: fromY, until: fromY + 1 }
        : { from: fromX, to: fromX + 1, at: fromY, until: fromY },
    );
    x = fromX;
    y = fromY;
  }
  return edits.toReversed();
}

function joined(edits) {
  const hunks = [];
  for (const edit of edits) {
    const last = hunks.at(-1);
    if (last && last.to === edit.from && last.until === edit.at) {
      last.to = edit.to;
      last.until = edit.until;
    } else {
      hunks.push({ ...edit });
    }
  }
  return hunks;
}

export function diffLines(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    head += 1;
  }
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) {
    tail += 1;
  }
  const edits = editsOf(a.slice(head, a.length - tail), b.slice(head, b.length - tail));
  return joined(edits)
    .filter(({ from, to, at, until }) => to > from || until > at)
    .map(({ from, to, at, until }) => ({ from: from + head, to: to + head, at: at + head, until: until + head }));
}

export const kindOfHunk = ({ from, to, at, until }) => {
  if (from === to) {
    return 'added';
  }
  return at === until ? 'removed' : 'changed';
};
