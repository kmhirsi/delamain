// The text of the pipeline file, in the style of Prettier, and the diff of two texts.

/** The print width of the repo formatter. */
const WIDTH = 120;
/** The unchanged lines around a change in a diff. */
const CONTEXT = 3;

const isNested = (v) => typeof v === 'object' && v !== null;
const isFilled = (v) => isNested(v) && Object.keys(v).length > 1;

/** True when Prettier keeps `list` on more than one line: several entries, each with several parts. */
const breaks = (list) => list.length > 1 && list.every((v) => isFilled(v));

/** `value` on one line, or null when the formatter would break it. */
function oneLine(value) {
  if (!isNested(value)) {
    return JSON.stringify(value);
  }
  const array = Array.isArray(value);
  const parts = Object.entries(value).map(([key, v]) => {
    const text = oneLine(v);
    return text === null || array ? text : `${JSON.stringify(key)}: ${text}`;
  });
  if ((array && breaks(value)) || parts.includes(null)) {
    return null;
  }
  if (parts.length === 0) {
    return array ? '[]' : '{}';
  }
  return array ? `[${parts.join(', ')}]` : `{ ${parts.join(', ')} }`;
}

/**
 * The lines of `value`. `at`: its indent, the text before it on its first line, and whether it may stay on one
 * line.
 */
function render(value, { indent, lead, inline }) {
  const flat = inline ? oneLine(value) : null;
  // One more character for the comma.
  if (!isNested(value) || (flat !== null && indent.length + lead.length + flat.length < WIDTH)) {
    return [`${indent}${lead}${flat ?? JSON.stringify(value)}`];
  }
  const array = Array.isArray(value);
  const entries = Object.entries(value);
  if (entries.length === 0) {
    return [`${indent}${lead}${array ? '[]' : '{}'}`];
  }
  const inner = entries.flatMap(([key, v], i) => {
    const before = array ? '' : `${JSON.stringify(key)}: `;
    // The list of the stages always breaks.
    const lines = render(v, { indent: `${indent}  `, lead: before, inline: key !== 'stages' });
    if (i < entries.length - 1) {
      lines[lines.length - 1] += ',';
    }
    return lines;
  });
  return [`${indent}${lead}${array ? '[' : '{'}`, ...inner, `${indent}${array ? ']' : '}'}`];
}

/** The text of a pipeline file that holds `value`. */
export const pipelineText = (value) => `${render(value, { indent: '', lead: '', inline: false }).join('\n')}\n`;

const linesOf = (text) => (text ? text.replace(/\r?\n$/u, '').split(/\r?\n/u) : []);

/** `table[i][k]`: the length of the longest common part of `a` from `i` and `b` from `k`. */
function commonTable(a, b) {
  const table = Array.from({ length: a.length + 1 }, () => Array.from({ length: b.length + 1 }, () => 0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let k = b.length - 1; k >= 0; k--) {
      table[i][k] = a[i] === b[k] ? table[i + 1][k + 1] + 1 : Math.max(table[i + 1][k], table[i][k + 1]);
    }
  }
  return table;
}

/** Each line of `a` and `b` in order: `{ mark, text, a, b }` with the line numbers before it. */
function edits(a, b) {
  const table = commonTable(a, b);
  const out = [];
  let i = 0;
  let k = 0;
  while (i < a.length || k < b.length) {
    if (i < a.length && k < b.length && a[i] === b[k]) {
      out.push({ mark: ' ', text: a[i], a: i++, b: k++ });
    } else if (i < a.length && (k === b.length || table[i + 1][k] >= table[i][k + 1])) {
      out.push({ mark: '-', text: a[i], a: i++, b: k });
    } else {
      out.push({ mark: '+', text: b[k], a: i, b: k++ });
    }
  }
  return out;
}

/** The `[from, to)` parts of `all` that a diff shows. */
function hunks(all) {
  const out = [];
  for (const [i, { mark }] of all.entries()) {
    if (mark === ' ') {
      continue;
    }
    const from = Math.max(i - CONTEXT, 0);
    const to = Math.min(i + CONTEXT + 1, all.length);
    if (out.length > 0 && from <= out.at(-1)[1]) {
      out.at(-1)[1] = to;
    } else {
      out.push([from, to]);
    }
  }
  return out;
}

function hunkLines(part) {
  const range = (side, other) => {
    const count = part.filter((e) => e.mark !== other).length;
    return `${count > 0 ? part[0][side] + 1 : part[0][side]},${count}`;
  };
  return [`@@ -${range('a', '+')} +${range('b', '-')} @@`, ...part.map((e) => `${e.mark}${e.text}`)];
}

/** The unified diff of the file `name` from `before` to `after`; '' when no line changes. */
export function textDiff(name, before, after) {
  const all = edits(linesOf(before), linesOf(after));
  const parts = hunks(all).flatMap(([from, to]) => hunkLines(all.slice(from, to)));
  return parts.length > 0 ? [`--- a/${name}`, `+++ b/${name}`, ...parts, ''].join('\n') : '';
}
