const NOT_PROPS = new Set([
  'Element',
  'JSX',
  'React',
  'ReactNode',
  'ReactElement',
  'FC',
  'FunctionComponent',
  'Promise',
]);
const LINES_MAX = 40;

export const locationsOf = (found) =>
  [found ?? []].flat().map((one) => ({ uri: one.targetUri ?? one.uri, range: one.targetSelectionRange ?? one.range }));

export const typesIn = (hover, word) => {
  const said = [hover.contents].flat().map((one) => one?.value ?? one);
  const code = /```\w*\n(?<code>[\s\S]*?)```/u.exec(said.join('\n'))?.groups.code ?? '';
  const names = Array.from(code.matchAll(/\b[A-Z]\w*/gu), ([name]) => name);
  return [...new Set(names)].filter((name) => name !== word && !NOT_PROPS.has(name)).slice(0, 4);
};

export const wordFrom = (text, { line }, name) => {
  const rows = text.split('\n');
  const pattern = new RegExp(`\\b${name}\\b`, 'u');
  const at = rows.findIndex((row, i) => i >= line && pattern.test(row));
  return at === -1 ? null : { line: at, character: pattern.exec(rows[at]).index };
};

export const textIn = (text, { start, end }) => {
  const rows = text.split('\n').slice(start.line, end.line + 1);
  return rows.length > LINES_MAX ? [...rows.slice(0, LINES_MAX), '  // …'].join('\n') : rows.join('\n');
};

const PAIRS = { '(': ')', '{': '}', '[': ']', '<': '>' };

function blockFrom(text, start) {
  const open = [];
  for (let at = start; at < text.length; at += 1) {
    const one = text[at];
    if (Object.hasOwn(PAIRS, one)) {
      open.push(PAIRS[one]);
    } else if (one === open.at(-1) && !(one === '>' && text[at - 1] === '=')) {
      open.pop();
      if (open.length === 0 && !'<('.includes(text[at + 1])) {
        return text.slice(start, at + 1);
      }
    }
  }
  return null;
}

const evenly = (code) => {
  const rows = code.split('\n');
  const least = Math.min(...rows.slice(1).map((row) => (row.trim() ? /^\s*/u.exec(row)[0].length : Infinity)));
  return rows.map((row, i) => (i === 0 ? row : row.slice(Number.isFinite(least) ? least : 0))).join('\n');
};

export function componentProps(text) {
  const named = /(?:defineProps\s*<\s*(?<vue>[A-Z]\w*)\s*>|:\s*(?<svelte>[A-Z]\w*)\s*=\s*\$props\(\))/u.exec(
    text,
  )?.groups;
  const name = named?.vue ?? named?.svelte;
  const starts = [
    name ? new RegExp(`(?:interface|type)\\s+${name}\\b`, 'u') : null,
    /defineProps\s*(?=[<(])/u,
    /\bprops\s*:\s*(?=[{[])/u,
  ];
  for (const pattern of starts.filter(Boolean)) {
    const found = pattern.exec(text);
    const open = found ? text.slice(found.index).search(/[<({[]/u) : -1;
    const block = open === -1 ? null : blockFrom(text, found.index + open);
    if (block) {
      return evenly(text.slice(found.index, found.index + open) + block);
    }
  }
  const lets = text.match(/(?:^[ \t]*\/\*\*(?:[^*]|\*(?!\/))*\*\/\s*)?^[ \t]*export let [^\n]+/gmu);
  return lets ? lets.map((one) => one.replace(/^[ \t]+/gmu, '')).join('\n') : null;
}
