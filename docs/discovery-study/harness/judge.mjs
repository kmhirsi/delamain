import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { traceOf } from './arms.mjs';

const DELAMAIN = path.resolve(import.meta.dirname, '..', '..', '..');
const { cheapRun } = await import(pathToFileURL(path.join(DELAMAIN, 'skills/ticket-swarm/health/index.mjs')).href);

export const SEED = 'delamain-2026-12-17';
export const JUDGE = { provider: 'claude', model: 'tier3' };
const RUN_MS = 8 * 60e3;

export const shaOrder = (names, seed = SEED) =>
  [...names].sort((a, b) => {
    const ha = createHash('sha256').update(`${a}${seed}`).digest('hex');
    const hb = createHash('sha256').update(`${b}${seed}`).digest('hex');
    return ha < hb ? -1 : ha > hb ? 1 : 0;
  });

const object = (properties) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

async function ask(root, prompt, schema) {
  const t0 = Date.now();
  let out = '';
  const r = await cheapRun({
    root,
    ...JUDGE,
    prompt,
    schema: JSON.stringify(schema),
    timeoutMs: RUN_MS,
    onOut: (chunk) => {
      out += chunk;
    },
  });
  const { status, detail, findings, costUsd, at, ...answer } = r;
  return { answer, status, detail, costUsd, seconds: (Date.now() - t0) / 1000, trace: traceOf(out, root) };
}

const lettered = (values) => values.map((one, at) => `${String.fromCharCode(65 + at)}. ${one}`).join('\n');

export async function judgeClaim({ root, field, candidates, salt }) {
  const shown = shaOrder(candidates, `${SEED}${salt}`);
  const prompt = [
    'Read this repository (it is the current folder). Answer only from its files.',
    'Below is one field of a description of the repository, with its rule, and candidate answers.',
    'Say which candidates are correct by the rule. More than one may be correct, or none.',
    'For a field that is a list, each candidate is one element: it is correct when that element belongs in the list by the rule.',
    '',
    [field.header, ...field.lines].join('\n'),
    '',
    'Candidates:',
    lettered(shown.map((one) => (Array.isArray(one) ? JSON.stringify(one) : String(one)))),
  ].join('\n');
  const schema = object({ correct: { type: 'array', items: { type: 'string' } }, why: { type: 'string' } });
  const run = await ask(root, prompt, schema);
  const letters = (run.answer.correct ?? []).map((one) => String(one).trim().charCodeAt(0) - 65);
  return { ...run, shown, correct: letters.filter((at) => at >= 0 && at < shown.length).map((at) => shown[at]) };
}

export async function judgeAbout({ root, sentence, note }) {
  const prompt = [
    'Read this repository (it is the current folder), starting with its README.',
    'Is the sentence below a correct description of what this repository is for, and specific to it (not true of most repositories)?',
    `A note on the repository, for reference: ${note}`,
    '',
    `Sentence: ${sentence}`,
  ].join('\n');
  const run = await ask(root, prompt, object({ correct: { type: 'boolean' }, why: { type: 'string' } }));
  return { ...run, correct: run.answer.correct === true };
}

const QUESTION =
  'Which map lets a new engineer find where each feature lives, with fewer wrong statements? Check its claims against the files.';

async function oneOrder(root, first, second) {
  const prompt = [
    'Read this repository (it is the current folder). Below are two architecture maps of it, A and B.',
    QUESTION,
    'Answer A, B or tie.',
    '',
    '=== Map A ===',
    first,
    '',
    '=== Map B ===',
    second,
  ].join('\n');
  const schema = object({ better: { type: 'string', enum: ['A', 'B', 'tie'] }, why: { type: 'string' } });
  return ask(root, prompt, schema);
}

export async function judgeMaps({ root, left, right }) {
  const ab = await oneOrder(root, left, right);
  const ba = await oneOrder(root, right, left);
  // A failed order (a usage limit, a bad answer) has no verdict; two missing verdicts are not a win.
  const costUsd = (ab.costUsd ?? 0) + (ba.costUsd ?? 0);
  if ([ab, ba].some((order) => order.status === 'fail' || !order.answer?.better)) {
    return { status: 'fail', winner: null, orders: [ab, ba], costUsd };
  }
  const flip = { A: 'B', B: 'A', tie: 'tie' };
  const first = ab.answer.better;
  const second = flip[ba.answer.better];
  const winner = first === second && first !== 'tie' ? (first === 'A' ? 'left' : 'right') : 'tie';
  return { winner, orders: [ab, ba], costUsd };
}
