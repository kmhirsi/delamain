import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cheapRun } from '../../health/index.mjs';

export const MODEL = 'tier2';
const CODEBOOK = path.join(import.meta.dirname, 'passport-codebook.md');
const TIMEOUT_MS = 10 * 60e3;
const FIELD = /^\*\*(?<name>\w+)\*\*\s*\((?<shape>[^)]+)\)[.:]?\s*(?<rest>.*)$/u;
const SHOWN = /^- (?:Rule|Tie-break|Two kinds|Product in a package|Single system|None):/u;
const ROWS = { devices: 'Used on', os: 'Operating system', ships: 'Ships as' };
const ORDER = ['devices', 'os', 'cpu', 'runtime', 'ships'];

export const readingPath = (root) => path.join(root, '.claude', 'swarm', 'passport-model.json');

export function fieldsOf(text) {
  const fields = [];
  let field = null;
  for (const line of text.split(/\r?\n/u)) {
    const found = FIELD.exec(line);
    if (found) {
      const { name, shape } = found.groups;
      field = { name, header: line, lines: [], set: shape === 'set' };
      fields.push(field);
    } else if (field && SHOWN.test(line)) {
      field.lines.push(line);
    }
  }
  return fields.filter((one) => one.lines.length > 0);
}

const strings = () => ({ type: 'array', items: { type: 'string' } });

const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

export function passportQuestion(text = readFileSync(CODEBOOK, 'utf8')) {
  const fields = fieldsOf(text);
  const prompt = [
    'Read this repository (it is the current folder). Answer only from its files.',
    `Fill each field below by its rule, with a value from the field's list. If no listed value fits, answer "Other: " and your own words.`,
    'For each field, give in evidence the repo paths of the files that prove your answer.',
    '',
    fields.flatMap((one) => [one.header, ...one.lines]).join('\n'),
  ].join('\n');
  const answer = Object.fromEntries(fields.map((one) => [one.name, one.set ? strings() : { type: 'string' }]));
  const evidence = object(Object.fromEntries(fields.map((one) => [one.name, strings()])));
  return { prompt, schema: object({ ...answer, evidence }), names: fields.map((one) => one.name) };
}

export function readModelPassport(root) {
  try {
    const reading = JSON.parse(readFileSync(readingPath(root), 'utf8'));
    return reading?.answer && typeof reading.answer === 'object' ? reading : null;
  } catch {
    return null;
  }
}

const running = new Map();

export function modelPassportRun({ root, sha, run = cheapRun }) {
  const key = path.resolve(root);
  if (!running.has(key)) {
    running.set(
      key,
      readOnce({ root, sha, run }).finally(() => running.delete(key)),
    );
  }
  return running.get(key);
}

async function readOnce({ root, sha, run }) {
  const { prompt, schema, names } = passportQuestion();
  const out = await run({
    root,
    prompt,
    schema: JSON.stringify(schema),
    model: MODEL,
    timeoutMs: TIMEOUT_MS,
  });
  if (out.status === 'fail' || typeof out.kind !== 'string' || !out.kind.trim()) {
    throw new Error(`The model gave no passport. ${out.detail ?? ''}`.trim());
  }
  const answer = Object.fromEntries(names.map((name) => [name, out[name]]));
  const reading = { sha, model: MODEL, costUsd: out.costUsd ?? 0, ranAt: out.at, answer, evidence: out.evidence ?? {} };
  const file = readingPath(root);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(reading, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
  return reading;
}

const listOf = (value) => (Array.isArray(value) ? value : [value]).filter((one) => typeof one === 'string' && one);

export function withModel(passport, reading, head) {
  if (!reading) {
    return passport;
  }
  const { answer, evidence } = reading;
  const source = (field) => listOf(evidence?.[field]).join(', ') || 'the repo';
  const rowOf = (id) => ({
    id,
    label: passport.targets.find((row) => row.id === id)?.label ?? ROWS[id],
    values: listOf(answer[id]).map((value) => ({ value, proof: 'model', source: source(id) })),
  });
  const read = new Set(Object.keys(ROWS).filter((id) => Array.isArray(answer[id])));
  const ids = [...new Set([...ORDER, ...passport.targets.map((row) => row.id)])];
  const targets = ids
    .map((id) => (read.has(id) ? rowOf(id) : passport.targets.find((row) => row.id === id)))
    .filter((row) => row && row.values.length > 0);
  const about = typeof answer.about === 'string' && answer.about.trim();
  return {
    ...passport,
    kind: answer.kind || passport.kind,
    ...(about && { about, aboutSource: `a model reading of ${source('about')}` }),
    targets,
    model: {
      model: reading.model,
      costUsd: reading.costUsd,
      at: reading.ranAt,
      sha: reading.sha,
      fresh: head !== null && reading.sha === head,
      scriptKind: passport.kind,
    },
  };
}
