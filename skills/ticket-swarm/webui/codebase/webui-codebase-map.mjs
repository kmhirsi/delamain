import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isSource, MAP_DOC } from '../../health/architecture-record.mjs';
import { cheapRun, configOf, goneOf, ownSkills, readMap, skillText } from '../../health/index.mjs';
import { MAP_PLACEHOLDER } from '../../health/architecture/map-reader.mjs';
import { sh } from '../../runner/interface-processes.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { draftOf } from './webui-codebase-draft.mjs';
import { keptDrafts } from './webui-codebase-kept.mjs';
import { joined, settleRuns, withRun } from './webui-codebase-runs.mjs';
import { LINES_MAX } from './webui-codebase-lines.mjs';
import { isMapSource, shardMap } from './webui-codebase-shards.mjs';

const SKILL = 'map-codebase';
const MODES = new Set(['first', 'update']);
const WAYS = new Set(['single', 'shards']);
const REPAIRS = 2;
const TIMEOUT_MS = 20 * 60e3;
const SCHEMA = { type: 'object', properties: { map: { type: 'string' } }, required: ['map'] };

const proposals = keptDrafts('map');

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function gapWords(unmapped, gone) {
  const words = [
    unmapped.length > 0 ? `${plural(unmapped.length, 'file')} on no part` : '',
    gone.length > 0 ? `${plural(gone.length, 'named file')} ${gone.length === 1 ? 'is' : 'are'} gone` : '',
  ].filter(Boolean);
  return words.join(' · ');
}

function mapText(root) {
  try {
    return readFileSync(path.join(root, MAP_DOC), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

async function trackedOf(root) {
  const r = await sh('git', ['-c', 'core.quotepath=off', 'ls-files'], { cwd: root });
  if (r.code !== 0) {
    throw new Error('git cannot list the files of the repo.');
  }
  return r.out.split(/\r?\n/u).filter(Boolean);
}

const listed = (title, files) => (files.length > 0 ? [title, ...files.map((file) => `- ${file}`)] : []);

const doc = (text) => (text === null ? [] : [`<doc path="${MAP_DOC}">`, text, '</doc>']);

const ANSWER = [
  'Write no file. This run writes the map doc only, not the stories doc.',
  `Answer in \`map\` with the full new text of ${MAP_DOC}.`,
];

function firstPrompt(text, tracked) {
  return [
    `Mode: First map. Write ${MAP_DOC} of this repo as the skill above says.`,
    ...ANSWER,
    ...listed('The tracked source files:', tracked.filter(isSource)),
    ...doc(text),
  ].join('\n');
}

function updatePrompt(text, unmapped, gone) {
  return [
    `Mode: Update. Only place or remove the files listed below in ${MAP_DOC}.`,
    'Place each new file in the area that its imports and its top comment point to, and remove each gone path.',
    'Do not rewrite, reorder or reformat any other line.',
    ...ANSWER,
    ...listed('Files not on the map:', unmapped),
    ...listed('Paths the map names that are gone:', gone),
    ...doc(text),
  ].join('\n');
}

export async function diffOf(before, after, file = MAP_DOC) {
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-map-'));
  try {
    for (const [side, text] of [
      ['a', before ?? ''],
      ['b', after],
    ]) {
      mkdirSync(path.dirname(path.join(dir, side, file)), { recursive: true });
      writeFileSync(path.join(dir, side, file), text.replaceAll('\r\n', '\n'));
    }
    const args = ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '--no-ext-diff', '--no-prefix'];
    const r = await sh('git', [...args, `a/${file}`, `b/${file}`], { cwd: dir });
    if (r.code !== 0 && r.code !== 1) {
      throw new Error(`git cannot compare the two versions of ${file}.`);
    }
    return r.out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const quiet = { step() {}, note() {}, model() {}, progress() {}, onOut: undefined, signal: undefined };

function readWords(text, tracked) {
  const sources = plural(tracked.filter(isSource).length, 'source file');
  return text === null || text.includes(MAP_PLACEHOLDER)
    ? `${sources} · no map yet`
    : `${sources} · ${plural(readMap(text, tracked).parts.length, 'part')} on the current map`;
}

function checkWords(after, tracked) {
  const gaps = gapWords(readMap(after, tracked).unmapped.filter(isSource), goneOf(after, tracked));
  return gaps ? `Still: ${gaps}` : 'Every file on a part, every named file exists';
}

async function ask({ root, cfg, run, prompt, model, effort, provider, record }) {
  const skill = ownSkills(root).map ?? SKILL;
  if (!skillText(root, skill)) {
    throw new Error(`The skill "${skill}" has no SKILL.md.`);
  }
  const answer = await run({
    root,
    cfg,
    prompt,
    skill,
    model,
    ...(effort ? { effort } : {}),
    ...(provider ? { provider } : {}),
    schema: SCHEMA,
    timeoutMs: TIMEOUT_MS,
    role: 'mapper',
    onOut: record.onOut,
    signal: record.signal,
  });
  if (answer.status === 'fail' || typeof answer.map !== 'string' || !answer.map.trim()) {
    throw new Error(`The run gave no map. ${answer.detail ?? ''}`.trim());
  }
  return { map: `${answer.map.replaceAll('\r\n', '\n').trimEnd()}\n`, cost: answer.costUsd ?? 0 };
}

const gapsOf = (text, tracked) => ({
  unmapped: readMap(text, tracked).unmapped.filter(isSource),
  gone: goneOf(text, tracked),
});

async function shardsAnswer({ root, cfg, run, tracked, known, record }) {
  record.model('tier1');
  record.step('agent');
  const shards = await shardMap({
    root,
    tracked,
    known,
    run: (options) => run({ ...options, cfg }),
    signal: record.signal,
    onStep: (step, { done, of, costUsd }) => {
      record.note('agent', `${done} of ${of} runs done · last: ${step.name}, ${step.status}`);
      record.progress(done / of, costUsd);
    },
  });
  if (record.signal?.aborted) {
    throw new Error('Stopped.');
  }
  const failed = shards.steps.filter((step) => step.status === 'fail');
  const placing = shards.steps.filter((step) => step.name !== 'top');
  if (placing.length > 0 && placing.every((step) => step.status === 'fail')) {
    throw new Error(`No shard run gave an answer. ${failed[0]?.detail ?? ''}`.trim());
  }
  record.note('agent', `${plural(shards.shards, 'shard')} · ${plural(failed.length, 'run')} failed`);
  return repair({ root, cfg, run, tracked, record }, { map: shards.map, cost: shards.costUsd }, 0);
}

async function repair(context, answer, round) {
  const { root, cfg, run, tracked, record, model = 'tier1', effort, provider } = context;
  const { unmapped, gone } = gapsOf(answer.map, tracked);
  if (round >= REPAIRS || (unmapped.length === 0 && gone.length === 0)) {
    return answer;
  }
  record.step('check', `Repair ${round + 1}: ${gapWords(unmapped, gone)}`);
  const prompt = updatePrompt(answer.map, unmapped, gone);
  const fixed = await ask({ root, cfg, run, prompt, model, effort, provider, record });
  return repair(context, { map: fixed.map, cost: answer.cost + fixed.cost }, round + 1);
}

const hasMap = (text) => text !== null && !text.includes(MAP_PLACEHOLDER);

function draftFor(root, text) {
  const kept = mapDraft(root, 'update');
  return kept && kept.before === text ? kept : null;
}

export async function mapGaps(root) {
  const text = mapText(root);
  if (!hasMap(text)) {
    return { made: false, draft: null, unmapped: [], gone: [] };
  }
  const draft = draftFor(root, text);
  return { made: true, draft, ...gapsOf(draft?.after ?? text, await trackedOf(root)) };
}

export function mapNow(root) {
  const text = mapText(root);
  const draft = draftFor(root, text);
  return { text: draft?.after ?? text, diff: draft?.diff ?? null };
}

async function propose({ root, mode, way = 'single', run, by = {}, whole = false, record = quiet }) {
  record.step('read');
  const text = mapText(root);
  const tracked = await trackedOf(root);
  const cfg = configOf(root);
  record.note('read', readWords(text, tracked));
  const { model = 'tier3', effort, provider } = by;
  let answer;
  if (mode === 'first' && way === 'shards') {
    record.step('gaps');
    const known = text?.includes(MAP_PLACEHOLDER) ? null : text;
    answer = await shardsAnswer({ root, cfg, run, tracked, known, record });
  } else {
    let prompt;
    if (mode === 'first') {
      record.step('gaps');
      prompt = firstPrompt(text, tracked);
    } else {
      if (text === null) {
        throw new Error(`There is no ${MAP_DOC} to update: write the map first.`);
      }
      const base = (whole ? draftFor(root, text)?.after : null) ?? text;
      const { unmapped, gone } = gapsOf(base, tracked);
      record.step('gaps', gapWords(unmapped, gone) || 'Every file is on a part and every named file exists');
      if (unmapped.length === 0 && gone.length === 0) {
        return null;
      }
      prompt = updatePrompt(base, unmapped, gone);
    }
    record.model(model);
    record.step('agent');
    answer = await ask({ root, cfg, run, prompt, model, effort, provider, record });
    if (whole) {
      answer = await repair({ root, cfg, run, tracked, record, model, effort, provider }, answer, 0);
    }
  }
  record.step('check');
  const after = text?.includes('\r\n') ? answer.map.replaceAll('\n', '\r\n') : answer.map;
  record.note('check', checkWords(after, tracked));
  return { before: text, after, diff: await diffOf(text, after), cost: answer.cost };
}

const wayFor = async (root, mode, asked) =>
  mode === 'first' && (await trackedOf(root)).filter(isMapSource).length > LINES_MAX ? 'shards' : asked;

export const mapDraft = (root, mode = 'first') => proposals.get(`${path.resolve(root)}\n${mode}`) ?? null;

export async function mapRun({
  root,
  mode,
  dryRun,
  way: asked = 'single',
  by,
  whole = false,
  run = cheapRun,
  draw = (drafted) => draftOf(root, drafted),
}) {
  const key = `${path.resolve(root)}\n${mode}`;
  if (dryRun) {
    const way = await wayFor(root, mode, asked);
    return joined(key, () =>
      withRun(root, { kind: 'map', mode, way, plan: whole }, async (record) => {
        const proposal = await propose({ root, mode, way, run, by, whole, record });
        if (!proposal) {
          if (!whole) {
            proposals.delete(key);
          }
          return { diff: '', cost: 0, nothing: true };
        }
        proposals.set(key, proposal);
        record.step('draw');
        const draft = await draw({ file: MAP_DOC, before: proposal.before, after: proposal.after });
        return { diff: proposal.diff, cost: proposal.cost, draft };
      }),
    );
  }
  const kept = proposals.get(key);
  if (!kept) {
    throw Object.assign(new Error('There is no diff to accept: run it again.'), { status: 409 });
  }
  if (kept.before !== mapText(root)) {
    proposals.delete(key);
    throw Object.assign(new Error(`${MAP_DOC} changed since this diff: run it again.`), { status: 409 });
  }
  mkdirSync(path.dirname(path.join(root, MAP_DOC)), { recursive: true });
  writeFileSync(path.join(root, MAP_DOC), kept.after);
  proposals.delete(key);
  settleRuns(root, 'map', 'accepted');
  return { diff: kept.diff, cost: kept.cost };
}

export function codebaseMapRoute({ root, run, draw }) {
  return async (req, res) => {
    try {
      guard(req);
      const { mode, dryRun, way = 'single' } = (await readBody(req)) ?? {};
      if (!MODES.has(mode) || typeof dryRun !== 'boolean' || !WAYS.has(way)) {
        reply(res, 400, { error: 'Send a mode (first or update), dryRun, and a way (single or shards) if any.' });
        return;
      }
      reply(res, 200, await mapRun({ root, mode, dryRun, way, run, draw }));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
