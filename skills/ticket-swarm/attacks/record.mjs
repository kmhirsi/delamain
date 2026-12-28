import { createHash } from 'node:crypto';
import { THREAT_DOC, hashOf, parseThreats, placed } from '../health/architecture/threat-model.mjs';
import { languageById, languageFor } from './languages.mjs';

export const ATTACK_FOLDER = 'docs/agents/attacks';
const ATTACK_MAX = 200_000;
const ATTACK_MIN = 40;
const LINE_MAX = 400;

export const digestOf = (text) => createHash('sha256').update(text).digest('hex');

const fail = (error) => ({ ok: false, error });
const oneLine = (value) => (typeof value === 'string' ? value.replaceAll(/\s+/gu, ' ').trim().slice(0, LINE_MAX) : '');

export const attackFile = (threat, language) => `${ATTACK_FOLDER}/${threat}${languageById(language).end}.txt`;

export function modelIn(tree) {
  const { model, errors } = tree.has(THREAT_DOC) ? parseThreats(tree.textOf(THREAT_DOC)) : { errors: ['none'] };
  return errors.length > 0 ? null : model;
}

export function targetOf(model, id, tree) {
  const threat = model?.threats.find((one) => one.id === id);
  if (!threat) {
    return fail('Give "threat" as the id of a threat in the threat model.');
  }
  if (threat.state !== 'guarded' || !threat.guard) {
    return fail(`The threat "${threat.id}" has no guard, so there is nothing to attack.`);
  }
  const { problem } = placed(threat.guard, tree);
  if (problem) {
    return fail(`The guard cannot be found: ${problem}`);
  }
  const language = languageFor(threat.guard.file, tree);
  return language
    ? { ok: true, threat, language }
    : fail(`Delamain cannot run an attack on ${threat.guard.file}: it knows JavaScript, Python, Go, Rust, C and C++.`);
}

export function readAttack(input, tree) {
  const target = targetOf(modelIn(tree), input?.threat, tree);
  if (!target.ok) {
    return target;
  }
  const said = Object.fromEntries(['rule', 'varies', 'misses'].map((key) => [key, oneLine(input[key])]));
  const lacks = Object.keys(said).filter((key) => !said[key]);
  if (lacks.length > 0) {
    return fail(`Say ${lacks.map((key) => `"${key}"`).join(' and ')} in one plain sentence each.`);
  }
  const { attack } = input;
  if (typeof attack !== 'string' || attack.trim().length < ATTACK_MIN || attack.length > ATTACK_MAX) {
    return fail(`Give the whole file in "attack", at most ${ATTACK_MAX} characters.`);
  }
  if (!attack.includes('HOLDS') || !attack.includes('BROKEN')) {
    return fail('The attack must print HOLDS with the number of tries, or BROKEN with the input.');
  }
  return { ok: true, ...target, ...said, attack, programs: input.programs === true };
}

export const recordOf = (
  { threat, language, attack, rule, varies, misses, programs },
  { tree, at, provider = null },
) => ({
  at,
  provider,
  guard: { file: threat.guard.file, hash: hashOf(tree.textOf(threat.guard.file) ?? '') },
  language: language.id,
  rule,
  varies,
  misses,
  programs,
  allowed: null,
  attack,
  sabotages: null,
  mends: [],
  result: null,
});

export const isRecord = (one) =>
  typeof one?.attack === 'string' && typeof one.guard?.file === 'string' && languageById(one.language) !== null;

const isSame = (file, hash, tree) => tree.has(file) && hashOf(tree.textOf(file) ?? '') === hash;

export const restsOf = (files, guard, tree) =>
  files.filter((file) => file !== guard).map((file) => ({ file, hash: hashOf(tree.textOf(file) ?? '') }));

export function attackAt(record, threat, { tree, phase = null }) {
  const { at, guard, language, rule, varies, misses, mends, sabotages, attack, file = null, rests, result } = record;
  const place = result?.hole?.at;
  const faulty = typeof place?.file === 'string' ? place : null;
  const spoken = languageById(language);
  const marks = [
    guard,
    ...(faulty ? [faulty] : []),
    ...(Array.isArray(rests) ? rests : []),
    ...(file === null ? [] : [{ file, hash: hashOf(attack) }]),
  ];
  const moved = threat?.guard?.file === guard.file ? [] : [guard.file];
  const changed = [
    ...new Set([...moved, ...marks.filter((one) => !isSame(one.file, one.hash, tree)).map((one) => one.file)]),
  ];
  const {
    state,
    tries = null,
    seconds = null,
    missed = null,
    input = null,
    note = null,
    told = null,
  } = result ?? {
    state: 'stopped',
  };
  return {
    at,
    state: phase ? 'running' : state,
    phase,
    language: spoken.name,
    lock: record.programs ? (spoken.unlocked ?? spoken.lock) : spoken.lock,
    programs: Boolean(record.programs),
    ...(state === 'asks' && !phase ? { attack, hash: digestOf(attack) } : {}),
    unlocked: spoken.unlocked ?? null,
    rule,
    varies,
    misses,
    tries,
    seconds,
    missed: missed ? (sabotages?.[missed]?.what ?? null) : null,
    without: missed,
    input,
    plain: result?.hole?.input?.trim() || null,
    note,
    told,
    mends,
    file: file !== null && tree.has(file) ? file : null,
    changed: phase || ['stopped', 'asks'].includes(state) ? [] : changed,
  };
}
