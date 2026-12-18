import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TIERS, dataDir } from './arms.mjs';
import { codebookOf } from './codebook.mjs';
import { judgeAbout, judgeClaim, judgeMaps, shaOrder } from './judge.mjs';
import { armScore, fieldScore, mapScore, repoScore, scoredFields, trackedOf } from './score.mjs';

const STUDY = path.resolve(import.meta.dirname, '..');
const ARMS = ['script', ...TIERS];
const CLAIM_AXES = ['passport', 'ux', 'ui'];
const key = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase();
const listOf = (value) =>
  Array.isArray(value) ? value : value === undefined || value === null || value === '' ? [] : [value];
const NEVER = '\u0000';
const blank = (value) => listOf(value).length === 0 || (typeof value === 'string' && value.trim() === '');
const read = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

export const truthOf = (repo) => read(path.join(STUDY, 'truth', `${repo}.json`));
const cloneOf = (repo) => path.join(dataDir(), 'clones', repo);
const runOf = (axis, repo, arm) => read(path.join(dataDir(), 'runs', axis, `${repo}--${arm}--1.json`));

function axisTruth(axis, truth) {
  if (axis === 'ux') {
    return { class: truth.ux.class };
  }
  return truth[axis];
}

const failed = (result) => result.status === 'fail' || (result.orders ?? []).some((one) => one.status === 'fail');

async function cachedJudge(name, make) {
  const file = path.join(dataDir(), 'runs', 'judge', `${name}.json`);
  const hit = read(file);
  if (hit && !failed(hit)) {
    return hit;
  }
  const result = await make();
  if (failed(result)) {
    return result;
  }
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(result, null, 1)}\n`);
  return result;
}

function distinct(values) {
  const seen = new Map();
  for (const one of values) {
    if (!seen.has(key(one)) && key(one) !== '') {
      seen.set(key(one), one);
    }
  }
  return [...seen.values()];
}

function disputed(field, truthValue, answers, root) {
  if (field.type === 'text') {
    return false;
  }
  return answers.some((answer) => {
    const one = fieldScore(field, answer?.[field.name], truthValue, { root });
    return one.score !== 1 && !one.blank;
  });
}

async function adjudicate({ repo, axis, field, truthValue, answers, judge }) {
  const root = cloneOf(repo);
  if (!disputed(field, truthValue, answers, root)) {
    return { truth: truthValue, judged: false };
  }
  const given = answers.flatMap((answer) => listOf(answer?.[field.name]));
  const candidates = distinct([...listOf(truthValue), ...given]);
  if (!judge) {
    return { truth: truthValue, judged: false, pending: candidates };
  }
  const verdict = await cachedJudge(`${repo}--${axis}--${field.name}`, () =>
    judgeClaim({ root, field, candidates, salt: `${repo}${axis}${field.name}` }),
  );
  if (verdict.status !== 'pass') {
    return { truth: truthValue, judged: false, error: verdict.detail, pending: candidates };
  }
  const correct = verdict.correct;
  if (field.type === 'one' && correct.length === 0) {
    return { truth: truthValue, judged: true, correct, kept: 'judge found none correct; raw truth kept' };
  }
  const overruled =
    listOf(truthValue).some((one) => !correct.map(key).includes(key(one))) ||
    correct.some((one) => !listOf(truthValue).map(key).includes(key(one)));
  return { truth: field.type === 'one' ? correct : correct, judged: true, correct, overruled, raw: truthValue };
}

async function aboutVerdicts({ repo, answers, truth, judge }) {
  const out = {};
  for (const [arm, answer] of Object.entries(answers)) {
    const sentence = answer?.about;
    if (!sentence || !judge) {
      out[arm] = undefined;
      continue;
    }
    const verdict = await cachedJudge(`${repo}--about--${arm}`, () =>
      judgeAbout({ root: cloneOf(repo), sentence, note: truth.passport.notes ?? truth.passport.about }),
    );
    out[arm] = verdict.status === 'pass' ? verdict.correct : undefined;
  }
  return out;
}

export async function claimTable(repos, { judge = false, book = codebookOf() } = {}) {
  const rows = [];
  const adjudications = [];
  for (const repo of repos) {
    const truth = truthOf(repo);
    for (const axis of CLAIM_AXES) {
      const answers = Object.fromEntries(ARMS.map((arm) => [arm, runOf(axis, repo, arm)?.answer ?? null]));
      const raw = axisTruth(axis, truth);
      const adjusted = { ...raw };
      const open = new Set();
      for (const field of book[axis].fields) {
        if (!(field.name in raw) || field.type === 'text') {
          continue;
        }
        const one = await adjudicate({
          repo,
          axis,
          field,
          truthValue: raw[field.name],
          answers: Object.values(answers),
          judge,
        });
        adjudications.push({ repo, axis, field: field.name, ...one });
        adjusted[field.name] = one.truth;
        if (one.pending) {
          open.add(field.name);
        }
      }
      const about = axis === 'passport' ? await aboutVerdicts({ repo, answers, truth, judge }) : {};
      for (const arm of ARMS) {
        const run = runOf(axis, repo, arm);
        const options = { root: cloneOf(repo), judged: { about: about[arm] }, book };
        const answer = run?.answer;
        const hangs = (name) => !blank(answer?.[name]);
        const pendingFields = [...open].filter(hangs);
        const aboutOpen = axis === 'passport' && Boolean(answer?.about) && about[arm] === undefined;
        const bound = (resolve, aboutVerdict) => {
          const truthSide = { ...adjusted };
          for (const name of pendingFields) {
            truthSide[name] = resolve(answer[name]);
          }
          return repoScore(axis, answer, truthSide, {
            ...options,
            only: scoredFields(axis, adjusted),
            judged: { about: aboutOpen ? aboutVerdict : about[arm] },
          });
        };
        const scored = {
          pending: [...pendingFields, ...(aboutOpen ? ['about'] : [])],
          low: bound(() => NEVER, false),
          high: bound((given) => given, true),
          raw: repoScore(axis, run?.answer, raw, options),
          adjudicated: repoScore(axis, run?.answer, adjusted, options),
          noLanguages: repoScore(axis, run?.answer, adjusted, { ...options, omit: ['languages'] }),
        };
        rows.push({
          repo,
          axis,
          arm,
          status: run?.status ?? 'missing',
          costUsd: run?.costUsd ?? 0,
          seconds: run?.seconds ?? 0,
          ...scored,
        });
      }
    }
  }
  return { rows, adjudications };
}

const passes = (summary, axis, keyField) =>
  summary.mean >= 0.9 &&
  (axis === 'ux' || summary.under <= 0.1) &&
  (keyField ? (summary.fields[keyField] ?? 0) >= 0.9 : true);

export function decide(rows, { axis, view = 'adjudicated', keyField }) {
  const table = {};
  const relevant = [];
  const bounded = view === 'adjudicated';
  for (const arm of ARMS) {
    const mine = rows.filter((one) => one.axis === axis && one.arm === arm);
    const summary = armScore(mine.map((one) => one[view]));
    if (!summary) {
      continue;
    }
    const cost = mine.reduce((sum, one) => sum + one.costUsd, 0);
    const seconds = mine.reduce((sum, one) => sum + one.seconds, 0);
    if (!bounded) {
      table[arm] = { ...summary, cost, seconds, pass: passes(summary, axis, keyField) };
      continue;
    }
    const low = armScore(mine.map((one) => one.low));
    const high = armScore(mine.map((one) => one.high));
    const lowOk = passes(low, axis, keyField);
    const highOk = passes(high, axis, keyField);
    const pass = lowOk === highOk ? lowOk : 'pending';
    table[arm] = { ...summary, low, high, cost, seconds, pass };
    if (pass === 'pending') {
      for (const one of mine) {
        for (const field of one.pending.filter((name) => name in (one.low?.fields ?? {}))) {
          relevant.push({ repo: one.repo, axis, field, arm });
        }
      }
    }
  }
  const first = ARMS.find((arm) => table[arm]?.pass === true || table[arm]?.pass === 'pending');
  const pick = first === undefined ? 'undetermined' : table[first].pass === true ? first : 'pending judge';
  return { table, pick, relevant };
}

export async function mapTable(repos, { judge = false } = {}) {
  const rows = [];
  const pairs = [];
  for (const repo of repos) {
    const truth = truthOf(repo);
    const tracked = trackedOf(cloneOf(repo));
    for (const tier of TIERS) {
      const run = runOf('arch', repo, tier);
      const text = run?.map ?? null;
      const scored = text ? mapScore(text, tracked, truth.arch) : null;
      rows.push({
        repo,
        arm: tier,
        costUsd: run?.costUsd ?? 0,
        seconds: run?.seconds ?? 0,
        error: run?.error ?? null,
        scored,
      });
    }
    if (!judge) {
      continue;
    }
    const best = runOf('arch', repo, 'tier3')?.map;
    for (const tier of ['tier1', 'tier2']) {
      const other = runOf('arch', repo, tier)?.map;
      if (!best || !other) {
        continue;
      }
      const verdict = await cachedJudge(`${repo}--maps--tier3-${tier}`, () =>
        judgeMaps({ root: cloneOf(repo), left: best, right: other }),
      );
      if (failed(verdict)) {
        continue;
      }
      pairs.push({
        repo,
        tier,
        winner: verdict.winner === 'left' ? 'tier3' : verdict.winner === 'right' ? tier : 'tie',
      });
    }
  }
  return { rows, pairs };
}

export function decideMaps(rows, pairs, repos) {
  const table = {};
  for (const tier of TIERS) {
    const mine = rows.filter((one) => one.arm === tier);
    const scored = mine.map((one) => one.scored).filter(Boolean);
    const mean = (list) => (list.length === 0 ? null : list.reduce((sum, one) => sum + one, 0) / list.length);
    const gate = mine.filter((one) => one.scored?.gate).length / mine.length;
    const gateTwo = mine.filter((one) => one.scored?.gateTwoPercent).length / mine.length;
    const entry = mean(scored.map((one) => one.entry).filter((one) => one !== null));
    const outside = mean(scored.map((one) => one.outside).filter((one) => one !== null));
    const lost =
      tier === 'tier3' ? 0 : pairs.filter((one) => one.tier === tier && one.winner === 'tier3').length / repos.length;
    const cost = mine.reduce((sum, one) => sum + one.costUsd, 0);
    const gone = scored.reduce((sum, one) => sum + one.gone.length, 0);
    table[tier] = {
      gate,
      gateTwo,
      entry,
      outside,
      lost,
      cost,
      gone,
      eligible: gate >= 0.9,
      pass: gate >= 0.9 && (entry ?? 0) >= 0.9 && (outside ?? 0) >= 0.8 && lost <= 0.2,
    };
  }
  const pick = TIERS.find((tier) => table[tier].pass) ?? (table.tier3.eligible ? 'tier3' : 'undetermined');
  return { table, pick };
}

export const KEY_FIELD = { passport: 'kind', ui: 'stack', ux: null };

export { shaOrder };
