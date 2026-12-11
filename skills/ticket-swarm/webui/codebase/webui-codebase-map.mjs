// `POST /codebase/map`: Write the map and Update the map (SPEC 5.10). A read-only agent answers with the new text of
// the map doc; a dry run returns its diff and cost and writes nothing, and a run with no dry run writes the doc.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isSource, MAP_DOC } from '../../health/architecture/architecture.mjs';
import { configOf, goneOf, readMap } from '../../health/index.mjs';
import { cheapestModel, cheapRun, skillText } from '../../health/context/probe.mjs';
import { ownSkills } from '../../health/context/review.mjs';
import { getProvider } from '../../providers/index.mjs';
import { sh } from '../../runner/interface-processes.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';

const SKILL = 'map-codebase';
const MODES = new Set(['first', 'update']);
/** A first map reads the whole repo, so it has more time than a health probe. */
const TIMEOUT_MS = 20 * 60e3;
const SCHEMA = { type: 'object', properties: { map: { type: 'string' } }, required: ['map'] };

/** The proposal of the last dry run of each repo and mode: what Accept writes. */
const proposals = new Map();

/** The map doc of `root`, or null. */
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

/** The unified diff of the map doc from `before` (null: no doc) to `after`, made outside the repo. */
async function diffOf(before, after) {
  const dir = mkdtempSync(path.join(tmpdir(), 'delamain-map-'));
  try {
    for (const [side, text] of [
      ['a', before ?? ''],
      ['b', after],
    ]) {
      mkdirSync(path.join(dir, side, 'docs'), { recursive: true });
      writeFileSync(path.join(dir, side, MAP_DOC), text.replaceAll('\r\n', '\n'));
    }
    const args = ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--no-color', '--no-ext-diff', '--no-prefix'];
    const r = await sh('git', [...args, `a/${MAP_DOC}`, `b/${MAP_DOC}`], { cwd: dir });
    // `git diff --no-index` ends with 1 when the files differ.
    if (r.code !== 0 && r.code !== 1) {
      throw new Error('git cannot compare the two maps.');
    }
    return r.out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** One agent run for the map: its new text and its cost, or null when an update has nothing to place or remove. */
async function propose({ root, mode, run }) {
  const text = mapText(root);
  const tracked = await trackedOf(root);
  const cfg = configOf(root);
  let prompt;
  let model = 'opus';
  if (mode === 'first') {
    prompt = firstPrompt(text, tracked);
  } else {
    if (text === null) {
      throw new Error(`There is no ${MAP_DOC} to update: write the map first.`);
    }
    const unmapped = readMap(text, tracked).unmapped.filter(isSource);
    const gone = goneOf(text, tracked);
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
  const answer = await run({ root, cfg, prompt, skill, model, schema: SCHEMA, timeoutMs: TIMEOUT_MS });
  if (answer.status === 'fail' || typeof answer.map !== 'string' || !answer.map.trim()) {
    throw new Error(`The run gave no map. ${answer.detail ?? ''}`.trim());
  }
  const lines = `${answer.map.replaceAll('\r\n', '\n').trimEnd()}\n`;
  const after = text?.includes('\r\n') ? lines.replaceAll('\n', '\r\n') : lines;
  return { before: text, after, diff: await diffOf(text, after), cost: answer.costUsd ?? 0 };
}

/**
 * Write the map (`first`, on Opus) or Update the map (`update`, on the cheapest model). With `dryRun` it returns the
 * diff of the map doc and the cost, and writes nothing. Without it, it writes the proposal of the last dry run with no
 * new run; it refuses (409) when there is none or the doc changed since.
 * @param {{ root: string, mode: 'first' | 'update', dryRun: boolean, run?: (options: object) => Promise<any> }} options
 * @returns {Promise<{ diff: string, cost: number }>}
 */
export async function mapRun({ root, mode, dryRun, run = cheapRun }) {
  const key = `${path.resolve(root)}\n${mode}`;
  if (dryRun) {
    const proposal = await propose({ root, mode, run });
    if (!proposal) {
      proposals.delete(key);
      return { diff: '', cost: 0 };
    }
    proposals.set(key, proposal);
    return { diff: proposal.diff, cost: proposal.cost };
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
  return { diff: kept.diff, cost: kept.cost };
}

/**
 * The handler of `POST /codebase/map` with `{ mode, dryRun }` for the repo `root`.
 * @param {{ root: string, run?: (options: object) => Promise<any> }} options
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function codebaseMapRoute({ root, run }) {
  return async (req, res) => {
    try {
      guard(req, `http://127.0.0.1:${req.socket.localPort}`);
      const { mode, dryRun } = (await readBody(req)) ?? {};
      if (!MODES.has(mode) || typeof dryRun !== 'boolean') {
        reply(res, 400, { error: 'Send a mode (first or update) and dryRun.' });
        return;
      }
      reply(res, 200, await mapRun({ root, mode, dryRun, run }));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
