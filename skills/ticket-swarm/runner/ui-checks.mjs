// The runner's checks of a UI check (SPEC 5.13): `present`, `absent` and `layout` judged from `probe.json`, with no agent.
// `look` checks are left to the reviewer, and `waived` checks are not judged.

/** The input of the probe: one key (`<check id>.a` or `.b`) for each selector of the checks. None for `look` checks. */
export function probeSelectors(checks) {
  const out = {};
  for (const check of checks ?? []) {
    if (check.kind === 'look') {
      continue;
    }
    for (const side of ['a', 'b']) {
      if (check[side]) {
        out[`${check.id}.${side}`] = check[side];
      }
    }
  }
  return out;
}

/** Two boxes whose tops differ by at most this many px are one row; the same tolerance is used for the edges. */
const TOLERANCE = 2;

const boxesOf = (probe, key) => probe?.[key]?.boxes ?? [];
const overflowOf = (probe, key) => probe?.[key]?.overflow ?? [];
/** The accessible name of box `i` under `key`, when the probe gives one. */
const nameOf = (probe, key, i) => {
  const name = probe?.[key]?.boxes?.[i]?.name;
  return typeof name === 'string' && name !== '' ? name : undefined;
};

/** The rows of `boxes`: the indexes of each row, top to bottom. A box joins a row when its top is within the tolerance of the row's top. */
function rowsOf(boxes) {
  const order = boxes.map((_, i) => i).toSorted((p, q) => boxes[p].y - boxes[q].y || p - q);
  const rows = [];
  for (const i of order) {
    const last = rows.at(-1);
    if (last && boxes[i].y <= boxes[last[0]].y + TOLERANCE) {
      last.push(i);
    } else {
      rows.push([i]);
    }
  }
  return rows;
}

const bottom = (box) => box.y + box.height;
const right = (box) => box.x + box.width;

/** True when the boxes overlap with some area. Touching edges do not overlap. */
const overlaps = (p, q) => p.x < right(q) && q.x < right(p) && p.y < bottom(q) && q.y < bottom(p);

/** True when box `p` lies within box `q`, with the tolerance on each edge. */
const within = (p, q) =>
  p.x >= q.x - TOLERANCE &&
  p.y >= q.y - TOLERANCE &&
  right(p) <= right(q) + TOLERANCE &&
  bottom(p) <= bottom(q) + TOLERANCE;

/** `: "x" verb "y"` when both names are known, else nothing (the count alone is said). */
function pairText(ctx, i, j, verb) {
  const first = nameOf(ctx.probe, ctx.keyA, i);
  const second = nameOf(ctx.probe, ctx.keyB, j);
  return first !== undefined && second !== undefined ? `: "${first}" ${verb} "${second}"` : '';
}

/** Each relation: the found text when it fails, or undefined when it passes. */
const RELATIONS = {
  'same-row'(a, _b, ctx) {
    const rows = rowsOf(a);
    if (rows.length <= 1) {
      return undefined;
    }
    const first = nameOf(ctx.probe, ctx.keyA, rows[0][0]);
    const second = nameOf(ctx.probe, ctx.keyA, rows[1][0]);
    if (first && second) {
      return `Found ${rows.length} rows: "${second}" wraps under "${first}"`;
    }
    return `Found ${rows.length} rows`;
  },
  above(a, b, ctx) {
    const bad = [];
    a.forEach((p, i) => {
      const j = b.findIndex((q) => bottom(p) > q.y + TOLERANCE);
      if (j >= 0) {
        bad.push([i, j]);
      }
    });
    if (bad.length === 0) {
      return undefined;
    }
    const [i, j] = bad[0];
    return `Found ${bad.length} of ${a.length} boxes not above the boxes of "b"${pairText(ctx, i, j, 'is not above')}`;
  },
  inside(a, b, ctx) {
    const bad = [];
    a.forEach((p, i) => {
      if (!b.some((q) => within(p, q))) {
        bad.push(i);
      }
    });
    if (bad.length === 0) {
      return undefined;
    }
    const i = bad[0];
    const container = Math.max(
      0,
      b.findIndex((q) => overlaps(a[i], q)),
    );
    return `Found ${bad.length} of ${a.length} boxes outside the boxes of "b"${pairText(ctx, i, container, 'sticks out of')}`;
  },
  'no-overflow'(a, _b, ctx) {
    const overflow = overflowOf(ctx.probe, ctx.keyA);
    const bad = [];
    a.forEach((_, i) => {
      if (overflow[i]) {
        bad.push(i);
      }
    });
    if (bad.length === 0) {
      return undefined;
    }
    const name = nameOf(ctx.probe, ctx.keyA, bad[0]);
    return `Found ${bad.length} of ${a.length} boxes overflowing${name !== undefined ? `: "${name}"` : ''}`;
  },
  'no-overlap'(a, b, ctx) {
    const pairs = [];
    a.forEach((p, i) => {
      b.forEach((q, j) => {
        if (overlaps(p, q)) {
          pairs.push([i, j]);
        }
      });
    });
    if (pairs.length === 0) {
      return undefined;
    }
    const [i, j] = pairs[0];
    const names = pairText(ctx, i, j, 'overlaps');
    return `Found ${pairs.length} overlapping pairs of "a" and "b" boxes${names}`;
  },
  'min-size'(a, _b, ctx) {
    const { width, height } = ctx.check.min;
    const bad = [];
    a.forEach((p, i) => {
      if (p.width < width || p.height < height) {
        bad.push(i);
      }
    });
    if (bad.length === 0) {
      return undefined;
    }
    const name = nameOf(ctx.probe, ctx.keyA, bad[0]);
    return `Found ${bad.length} of ${a.length} boxes smaller than ${width}x${height}${name !== undefined ? `: "${name}"` : ''}`;
  },
};

/** The found text of one layout check, or undefined when it passes. */
function judgeLayout(check, probe) {
  const keyA = `${check.id}.a`;
  const keyB = `${check.id}.b`;
  const a = boxesOf(probe, keyA);
  const b = boxesOf(probe, keyB);
  if (a.length === 0) {
    return 'No element matches "a"';
  }
  const needsB = check.relation === 'above' || check.relation === 'inside' || check.relation === 'no-overlap';
  if (needsB && b.length === 0) {
    return 'No element matches "b"';
  }
  return RELATIONS[check.relation](a, b, { check, probe, keyA, keyB });
}

/** The state of one check, with what was found when it fails. */
function judgeOne(check, probe) {
  if (check.waived) {
    return { state: 'waived' };
  }
  if (check.kind === 'look') {
    return { state: 'look' };
  }
  if (check.kind === 'present' || check.kind === 'absent') {
    const count = boxesOf(probe, `${check.id}.a`).length;
    if (check.kind === 'present') {
      return count > 0 ? { state: 'pass', judge: 'DOM' } : { state: 'fail', judge: 'DOM', found: 'No element matches' };
    }
    return count === 0
      ? { state: 'pass', judge: 'DOM' }
      : { state: 'fail', judge: 'DOM', found: `Found ${count} matching elements` };
  }
  if (check.kind === 'layout') {
    const found = judgeLayout(check, probe);
    return found === undefined ? { state: 'pass', judge: 'DOM boxes' } : { state: 'fail', judge: 'DOM boxes', found };
  }
  return { state: 'fail', found: `Unknown kind "${check.kind}"` };
}

/**
 * Judge the `present`, `absent` and `layout` checks against `probe` (the output of `probeSelectors`' keys, measured).
 * Returns one result per check, in the order of `checks`.
 */
export function judgeChecks(checks, probe) {
  const results = [];
  for (const check of checks ?? []) {
    const { state, found, judge } = judgeOne(check, probe);
    const result = { id: check.id, kind: check.kind, text: check.text, state };
    if (found !== undefined) {
      result.found = found;
    }
    if (judge !== undefined) {
      result.judge = judge;
    }
    results.push(result);
  }
  return results;
}
