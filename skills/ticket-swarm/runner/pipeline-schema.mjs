// Checks a value against `pipeline.schema.json`: only the JSON schema keywords that file uses.
import { readFileSync } from 'node:fs';

const SCHEMA = JSON.parse(readFileSync(new URL('pipeline.schema.json', import.meta.url), 'utf8'));

export const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
export const fieldOf = (parent, key) => (parent ? `${parent}.${key}` : key);

const TYPES = {
  object: isObject,
  array: Array.isArray,
  string: (v) => typeof v === 'string',
  integer: Number.isInteger,
};

const resolveRef = (s) =>
  s.$ref
    ? s.$ref
        .split('/')
        .slice(1)
        .reduce((at, key) => at[key], SCHEMA)
    : s;

function scalarError(s, v) {
  if (Object.hasOwn(s, 'const') && v !== s.const) {
    return `must be ${JSON.stringify(s.const)}`;
  }
  if (s.enum && !s.enum.includes(v)) {
    return `must be one of: ${s.enum.join(', ')}`;
  }
  if (s.minLength && v.length < s.minLength) {
    return 'must not be empty';
  }
  if (s.pattern && !new RegExp(s.pattern, 'u').test(v)) {
    return 'must start with a letter and hold only letters, digits, "_" and "-"';
  }
  return s.minimum !== undefined && v < s.minimum ? `must be ${s.minimum} or more` : null;
}

// `at` is `{ field, out }`: where the value is, and the list that takes the errors.
function checkArray(s, v, { field, out }) {
  if (v.length < (s.minItems ?? 0)) {
    out.push({ field, message: `needs ${s.minItems} or more entries` });
  }
  if (v.length > (s.maxItems ?? Infinity)) {
    out.push({ field, message: `takes ${s.maxItems} entries at most` });
  }
  for (const [i, item] of v.entries()) {
    check(s.items, item, { field: `${field}[${i}]`, out });
  }
}

function checkObject(s, v, { field, out }) {
  for (const key of s.required ?? []) {
    if (!Object.hasOwn(v, key)) {
      out.push({ field: fieldOf(field, key), message: 'is missing' });
    }
  }
  for (const [key, value] of Object.entries(v)) {
    const known = s.properties && Object.hasOwn(s.properties, key) ? s.properties[key] : s.additionalProperties;
    if (known === false) {
      out.push({ field: fieldOf(field, key), message: 'is not a known field' });
    } else if (known) {
      check(known, value, { field: fieldOf(field, key), out });
    }
  }
}

/** The `oneOf` of this schema is a choice by `kind`. */
function checkKind(choices, v, { field, out }) {
  if (!isObject(v)) {
    out.push({ field, message: 'must be an object' });
    return;
  }
  const all = choices.map((c) => resolveRef(c));
  const found = all.find((c) => c.properties.kind.const === v.kind);
  if (found) {
    check(found, v, { field, out });
  } else {
    const kinds = all.map((c) => c.properties.kind.const).join(', ');
    out.push({ field: fieldOf(field, 'kind'), message: `must be one of: ${kinds}` });
  }
}

function check(schema, v, at) {
  const s = resolveRef(schema);
  const { field, out } = at;
  if (s.oneOf) {
    checkKind(s.oneOf, v, at);
  } else if (s.type && !TYPES[s.type](v)) {
    out.push({ field: field || '(file)', message: `must be of type ${s.type}` });
  } else if (s.type === 'array') {
    checkArray(s, v, at);
  } else if (s.type === 'object') {
    checkObject(s, v, at);
  } else {
    const message = scalarError(s, v);
    if (message) {
      out.push({ field, message });
    }
  }
}

/** The errors of the shape of one stage, with their fields under `field`. */
export function stageErrors(stage, field) {
  const out = [];
  check(SCHEMA.properties.stages.items, stage, { field, out });
  return out;
}

/** The errors of the shape of `value` against the definition `name` (`worker`, `reviewer`, ...). */
export function defErrors(name, value, field) {
  const out = [];
  check(SCHEMA.$defs[name], value, { field, out });
  return out;
}

/** The errors of the shape of `value`, as `[{ field, message }]`. */
export function schemaErrors(value) {
  const out = [];
  check(SCHEMA, value, { field: '', out });
  return out;
}
