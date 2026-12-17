import { readFileSync } from 'node:fs';
import path from 'node:path';

const FILE = path.join(import.meta.dirname, '..', 'codebook.md');
const FIELD = /^\*\*(?<name>\w+)\*\*\s*\((?<shape>[^)]+)\)[.:]?\s*(?<rest>.*)$/u;
const SHOWN =
  /^- (?:Rule|Tie-break|Two kinds|Single system|None|Shows its screens|Frontend and backend|Static site|Install procedure|Host|Containers):/u;

function valuesOf(shape, rest) {
  if (shape === 'one sentence') {
    return { type: 'text' };
  }
  if (shape === 'set of repo paths') {
    return { type: 'paths' };
  }
  const list = rest.replace(/^[A-Z][\w ]*:\s*/u, '').replace(/\.$/u, '');
  const values = list.includes(',') ? list.split(/,\s*/u) : null;
  return { type: shape === 'set' ? 'set' : 'one', values };
}

export function codebookOf(text = readFileSync(FILE, 'utf8')) {
  const axes = {};
  let axis = null;
  let field = null;
  for (const line of text.split(/\r?\n/u)) {
    const heading = /^## (?<name>.+)$/u.exec(line);
    if (heading) {
      axis = { name: heading.groups.name, intro: [], fields: [] };
      axes[heading.groups.name.toLowerCase()] = axis;
      field = null;
      continue;
    }
    if (!axis) {
      continue;
    }
    const found = FIELD.exec(line);
    if (found) {
      const { name, shape, rest } = found.groups;
      field = { name, header: line, lines: [], ...valuesOf(shape, rest) };
      axis.fields.push(field);
      continue;
    }
    if (field && SHOWN.test(line)) {
      field.lines.push(line);
    }
  }
  return axes;
}

const strings = () => ({ type: 'array', items: { type: 'string' } });

function schemaOf(field) {
  if (field.type === 'one' || field.type === 'text') {
    return { type: 'string' };
  }
  return strings();
}

const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

export function questionOf(axisName, { book = codebookOf() } = {}) {
  const axis = book[axisName];
  const fields = axis.fields.filter((one) => one.lines.length > 0);
  const rules = fields.flatMap((one) => [one.header, ...one.lines]).join('\n');
  const prompt = [
    'Read this repository (it is the current folder). Answer only from its files.',
    `Fill each field below by its rule, with a value from the field's list. If no listed value fits, answer "Other: " and your own words.`,
    'For each field, give in evidence the repo paths of the files that prove your answer.',
    '',
    rules,
  ].join('\n');
  const answer = Object.fromEntries(fields.map((one) => [one.name, schemaOf(one)]));
  const evidence = object(Object.fromEntries(fields.map((one) => [one.name, strings()])));
  return { prompt, schema: object({ ...answer, evidence }), fields: fields.map((one) => one.name) };
}
