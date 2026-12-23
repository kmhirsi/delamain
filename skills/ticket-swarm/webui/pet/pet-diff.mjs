const CELLS_MAX = 400_000;
const LINES_MAX = 400;

const split = (text) => (text === '' ? [] : String(text).replaceAll('\r\n', '\n').replace(/\n$/u, '').split('\n'));

function table(a, b) {
  const width = b.length + 1;
  const cells = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      cells[i * width + j] =
        a[i] === b[j]
          ? cells[(i + 1) * width + j + 1] + 1
          : Math.max(cells[(i + 1) * width + j], cells[i * width + j + 1]);
    }
  }
  return (i, j) => cells[i * width + j];
}

function middleOps(a, b) {
  if (a.length * b.length > CELLS_MAX) {
    return [...a.map((line) => ['-', line]), ...b.map((line) => ['+', line])];
  }
  const at = table(a, b);
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      ops.push([' ', a[i]]);
      i += 1;
      j += 1;
    } else if (at(i + 1, j) >= at(i, j + 1)) {
      ops.push(['-', a[i]]);
      i += 1;
    } else {
      ops.push(['+', b[j]]);
      j += 1;
    }
  }
  return [...ops, ...a.slice(i).map((line) => ['-', line]), ...b.slice(j).map((line) => ['+', line])];
}

const same = (lines) => lines.map((line) => [' ', line]);

function opsOf(a, b) {
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) {
    head += 1;
  }
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) {
    tail += 1;
  }
  return [
    ...same(a.slice(0, head)),
    ...middleOps(a.slice(head, a.length - tail), b.slice(head, b.length - tail)),
    ...same(a.slice(a.length - tail)),
  ];
}

function hunksOf(ops, context) {
  const changed = ops.map(([mark]) => mark !== ' ');
  const hunks = [];
  let oldLine = 1;
  let newLine = 1;
  let open = null;
  let quiet = 0;
  for (const [at, [mark, line]] of ops.entries()) {
    const near = changed.slice(at, at + context + 1).some(Boolean);
    if (!open && near) {
      open = { old: oldLine, new: newLine, lines: [] };
      quiet = 0;
    }
    if (open) {
      open.lines.push(`${mark}${line}`);
      quiet = mark === ' ' ? quiet + 1 : 0;
      if (quiet >= context && !near) {
        hunks.push(open);
        open = null;
      }
    }
    oldLine += mark === '+' ? 0 : 1;
    newLine += mark === '-' ? 0 : 1;
  }
  return open ? [...hunks, open] : hunks;
}

function capped(hunks, max) {
  const kept = [];
  let left = max;
  for (const hunk of hunks) {
    if (left <= 0) {
      break;
    }
    kept.push(hunk.lines.length > left ? { ...hunk, lines: hunk.lines.slice(0, left) } : hunk);
    left -= hunk.lines.length;
  }
  return kept;
}

function summed(hunks, max) {
  const all = hunks.flatMap((hunk) => hunk.lines);
  const added = all.filter((line) => line.startsWith('+')).length;
  const removed = all.filter((line) => line.startsWith('-')).length;
  return { added, removed, hunks: capped(hunks, max), cut: all.length > max };
}

export function lineDiff(before, after, { context = 3, max = LINES_MAX, numbered = true } = {}) {
  const hunks = hunksOf(opsOf(split(before ?? ''), split(after ?? '')), context);
  return summed(numbered ? hunks : hunks.map((hunk) => ({ old: null, new: null, lines: hunk.lines })), max);
}

export function newFile(content, { max = LINES_MAX } = {}) {
  const lines = split(content ?? '');
  return summed([{ old: null, new: 1, lines: lines.map((line) => `+${line}`) }], max);
}

export function fromPatch(patch, { max = LINES_MAX } = {}) {
  const hunks = (Array.isArray(patch) ? patch : [])
    .filter((hunk) => Array.isArray(hunk?.lines))
    .map((hunk) => ({
      old: Number(hunk.oldStart) || null,
      new: Number(hunk.newStart) || null,
      lines: hunk.lines.map(String).filter((line) => !line.startsWith('\\')),
    }));
  return summed(hunks, max);
}
