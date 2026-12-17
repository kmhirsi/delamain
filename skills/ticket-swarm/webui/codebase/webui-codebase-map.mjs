import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isSource, MAP_DOC } from '../../health/architecture-record.mjs';
import { cheapestModel, cheapRun, configOf, goneOf, ownSkills, readMap, skillText } from '../../health/index.mjs';
import { getProvider } from '../../providers/index.mjs';
import { sh } from '../../runner/interface-processes.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { draftOf } from './webui-codebase-draft.mjs';
import { joined, settleRuns, withRun } from './webui-codebase-runs.mjs';

const SKILL = 'map-codebase';
const MODES = new Set(['first', 'update']);
const TIMEOUT_MS = 20 * 60e3;
const SCHEMA = { type: 'object', properties: { map: { type: 'string' } }, required: ['map'] };

const proposals = new Map();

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

const quiet = { step() {}, note() {}, model() {}, onOut: undefined };

function readWords(text, tracked) {
  const sources = plural(tracked.filter(isSource).length, 'source file');
  return text === null
    ? `${sources} · no map yet`
    : `${sources} · ${plural(readMap(text, tracked).parts.length, 'part')} on the current map`;
}

function checkWords(after, tracked) {
  const gaps = gapWords(readMap(after, tracked).unmapped.filter(isSource), goneOf(after, tracked));
  return gaps ? `Still: ${gaps}` : 'Every file on a part, every named file exists';
}

async function propose({ root, mode, run, record = quiet }) {
  record.step('read');
  const text = mapText(root);
  const tracked = await trackedOf(root);
  const cfg = configOf(root);
  record.note('read', readWords(text, tracked));
  let prompt;
  let model = 'tier3';
  if (mode === 'first') {
    record.step('gaps');
    prompt = firstPrompt(text, tracked);
  } else {
    if (text === null) {
      throw new Error(`There is no ${MAP_DOC} to update: write the map first.`);
    }
    const unmapped = readMap(text, tracked).unmapped.filter(isSource);
    const gone = goneOf(text, tracked);
    record.step('gaps', gapWords(unmapped, gone) || 'Every file is on a part and every named file exists');
    if (unmapped.length === 0 && gone.length === 0) {
      return null;
    }
    prompt = updatePrompt(text, unmapped, gone);
    model = cheapestModel(getProvider(cfg));
  }
  const skill = ownSkills(root).map ?? SKILL;
  if (!skillText(root, skill)) {
    throw new Error(`The skill "${skill}" has no SKILL.md.`);
  }
  record.model(model);
  record.step('agent');
  const answer = await run({
    root,
    cfg,
    prompt,
    skill,
    model,
    schema: SCHEMA,
    timeoutMs: TIMEOUT_MS,
    onOut: record.onOut,
  });
  record.step('check');
  if (answer.status === 'fail' || typeof answer.map !== 'string' || !answer.map.trim()) {
    throw new Error(`The run gave no map. ${answer.detail ?? ''}`.trim());
  }
  const lines = `${answer.map.replaceAll('\r\n', '\n').trimEnd()}\n`;
  const after = text?.includes('\r\n') ? lines.replaceAll('\n', '\r\n') : lines;
  record.note('check', checkWords(after, tracked));
  return { before: text, after, diff: await diffOf(text, after), cost: answer.costUsd ?? 0 };
}

export async function mapRun({ root, mode, dryRun, run = cheapRun, draw = (drafted) => draftOf(root, drafted) }) {
  const key = `${path.resolve(root)}\n${mode}`;
  if (dryRun) {
    return joined(key, () =>
      withRun(root, { kind: 'map', mode }, async (record) => {
        const proposal = await propose({ root, mode, run, record });
        if (!proposal) {
          proposals.delete(key);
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
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const { mode, dryRun } = (await readBody(req)) ?? {};
      if (!MODES.has(mode) || typeof dryRun !== 'boolean') {
        reply(res, 400, { error: 'Send a mode (first or update) and dryRun.' });
        return;
      }
      reply(res, 200, await mapRun({ root, mode, dryRun, run, draw }));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
