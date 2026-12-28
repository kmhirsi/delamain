import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { MAP_DOC } from '../../health/architecture-record.mjs';
import { cheapestModel, cheapRun, configOf, ownSkills, skillText } from '../../health/index.mjs';
import { getProvider } from '../../providers/index.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { codebaseOf } from './webui-codebase.mjs';
import { draftOf } from './webui-codebase-draft.mjs';
import { CONTRACTS_ASK, CONTRACTS_SCHEMA, newContracts, withContracts } from './webui-codebase-contracts.mjs';
import { diffOf } from './webui-codebase-map.mjs';
import { keptDrafts } from './webui-codebase-kept.mjs';
import { joined, settleRuns, withRun } from './webui-codebase-runs.mjs';

export const STORIES_DOC = 'docs/STORIES.md';
export const GAP_KINDS = new Set(['surface-no-story', 'story-step-broken', 'story-no-path']);

const SKILL = 'map-codebase';
const MODES = new Set(['first', 'update']);
const TIMEOUT_MS = 20 * 60e3;
const REMARK_MOST = 4000;
const PLACES_MOST = 150;
const SCHEMA = {
  type: 'object',
  properties: { stories: { type: 'string' }, notes: { type: 'string' }, contracts: CONTRACTS_SCHEMA },
  required: ['stories', 'notes'],
};

const proposals = keptDrafts('stories');

const quiet = { step() {}, note() {}, model() {}, onOut: undefined, signal: undefined };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const storyCount = (text) => (text ?? '').split(/\r?\n/u).filter((line) => /^###\s/u.test(line)).length;

function textOf(root, file) {
  try {
    return readFileSync(path.join(root, file), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  }
}

const docOf = (file, text) => (text === null ? [] : [`<doc path="${file}">`, text, '</doc>']);

const listed = (title, rows) => (rows.length > 0 ? [title, ...rows.map((row) => `- ${row}`)] : []);

export function placesOf(root) {
  let read;
  try {
    read = JSON.parse(readFileSync(path.join(root, '.claude', 'journeys', 'map.json'), 'utf8'));
  } catch {
    return [];
  }
  const map = Object.values(read?.maps ?? {}).find((one) => !one?.absent && (one?.places ?? []).length > 0);
  return (map?.places ?? [])
    .filter((place) => !place.absent)
    .slice(0, PLACES_MOST)
    .map(
      (place) =>
        `${place.id}: ${place.name ?? place.id} (${place.kind ?? 'view'}${place.in ? `, in ${place.in}` : ''})`,
    );
}

const ANSWER = [
  `Write no file. This run writes the stories doc, and adds to the map doc only the contracts you answer with.`,
  `Answer in \`stories\` with the full new text of ${STORIES_DOC}.`,
  'Answer in `notes` with what the owner should check, in short lines: each story with no path in the code, each place of the running app that no story reaches, and each guess you made.',
  CONTRACTS_ASK,
];

const PLACES = 'The places a walk of the running app reached (id: name (kind, in)):';

function firstPrompt({ map, stories, places }) {
  return [
    `Mode: First stories. Write ${STORIES_DOC} of this repo as the skill above says: at least one story for each surface on the map, and steps that name the files that do the work.`,
    'Use the places of the running app below as evidence of what a user can do. Name a story for what the user does, not for a place.',
    ...ANSWER,
    ...listed(PLACES, places),
    ...docOf(MAP_DOC, map),
    ...docOf(STORIES_DOC, stories),
  ].join('\n');
}

function updatePrompt({ map, stories, places, gaps }) {
  return [
    `Mode: Update. Only close the gaps listed below in ${STORIES_DOC}: add a story for each surface that has none, and for each step that is broken name the right file, give the contract of a link that is no import, or empty it.`,
    'Keep every other story and every other line as it is, word for word.',
    ...ANSWER,
    ...listed('The gaps:', gaps),
    ...listed(PLACES, places),
    ...docOf(MAP_DOC, map),
    ...docOf(STORIES_DOC, stories),
  ].join('\n');
}

function revisePrompt({ map, places, draft, notes, remark }) {
  return [
    `Mode: Revise. The owner read your draft of ${STORIES_DOC} and asks for changes. Apply the remark to the draft, and change nothing else.`,
    'If the remark asks for something the code does not do, keep the story with no steps and say so in `notes`.',
    ...ANSWER,
    '<remark>',
    remark,
    '</remark>',
    ...(notes ? ['Your notes on the draft:', notes] : []),
    ...docOf(`${STORIES_DOC} (your draft)`, draft),
    ...listed(PLACES, places),
    ...docOf(MAP_DOC, map),
  ].join('\n');
}

async function gapsOf(root, snapshotOf) {
  const snapshot = await snapshotOf(root);
  return (snapshot.findings ?? []).filter((one) => GAP_KINDS.has(one.kind)).map((one) => one.text);
}

const asText = (text, like) => {
  const lines = `${text.replaceAll('\r\n', '\n').trimEnd()}\n`;
  return like?.includes('\r\n') ? lines.replaceAll('\n', '\r\n') : lines;
};

async function ask({ root, prompt, model, run, record = quiet }) {
  const cfg = configOf(root);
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
    role: 'mapper',
    onOut: record.onOut,
    signal: record.signal,
  });
  record.step('check');
  if (answer.status === 'fail' || typeof answer.stories !== 'string' || !answer.stories.trim()) {
    throw new Error(`The run gave no stories. ${answer.detail ?? ''}`.trim());
  }
  const notes = String(answer.notes ?? '').trim();
  record.note(
    'check',
    `${plural(storyCount(answer.stories), 'story', 'stories')}${notes ? ' · with notes to check' : ''}`,
  );
  const isFile = (file) => typeof file === 'string' && existsSync(path.join(root, file));
  const contracts = newContracts(textOf(root, MAP_DOC), answer.contracts, isFile);
  return { stories: answer.stories, notes, contracts, cost: answer.costUsd ?? 0 };
}

async function propose({ root, mode, run, snapshotOf, record = quiet }) {
  record.step('read');
  const stories = textOf(root, STORIES_DOC);
  const base = { map: textOf(root, MAP_DOC), stories, places: placesOf(root) };
  record.note(
    'read',
    [
      base.map === null ? 'no map' : 'the map',
      stories === null ? 'no stories yet' : plural(storyCount(stories), 'story', 'stories'),
      plural(base.places.length, 'place'),
    ].join(' · '),
  );
  let prompt;
  let model = 'tier3';
  if (mode === 'first') {
    record.step('gaps');
    prompt = firstPrompt(base);
  } else {
    if (stories === null) {
      throw new Error(`There is no ${STORIES_DOC} to update: write the stories first.`);
    }
    const gaps = await gapsOf(root, snapshotOf);
    record.step('gaps', gaps.length > 0 ? plural(gaps.length, 'gap') : 'No gaps: every surface has a story');
    if (gaps.length === 0) {
      return null;
    }
    prompt = updatePrompt({ ...base, gaps });
    model = cheapestModel(getProvider(configOf(root)));
  }
  const answer = await ask({ root, prompt, model, run, record });
  const after = asText(answer.stories, stories);
  return { before: stories, after, model, notes: answer.notes, contracts: answer.contracts, cost: answer.cost };
}

async function revise({ root, kept, remark, run, record = quiet }) {
  record.step('read', `"${remark.length > 120 ? `${remark.slice(0, 117)}…` : remark}"`);
  const prompt = revisePrompt({
    map: textOf(root, MAP_DOC),
    places: placesOf(root),
    draft: kept.after,
    notes: kept.notes,
    remark,
  });
  const answer = await ask({ root, prompt, model: kept.model, run, record });
  return {
    ...kept,
    after: asText(answer.stories, kept.before),
    notes: answer.notes,
    contracts: [...(kept.contracts ?? []), ...answer.contracts],
    cost: kept.cost + answer.cost,
  };
}

const conflict = (message) => Object.assign(new Error(message), { status: 409 });

function mapWith(map, contracts) {
  const fresh = newContracts(map, contracts, () => true);
  return fresh.length > 0 ? withContracts(map, fresh) : null;
}

async function shown(root, proposal, draw = null) {
  const map = textOf(root, MAP_DOC);
  const linked = mapWith(map, proposal.contracts ?? []);
  const diffs = [
    await diffOf(proposal.before, proposal.after, STORIES_DOC),
    linked === null ? '' : await diffOf(map, linked, MAP_DOC),
  ];
  return {
    diff: diffs.filter(Boolean).join('\n'),
    cost: proposal.cost,
    notes: proposal.notes,
    ...(draw ? { draft: await draw({ file: STORIES_DOC, before: proposal.before, after: proposal.after }) } : {}),
  };
}

export const storiesDraft = (root, mode = 'first') => proposals.get(`${path.resolve(root)}\n${mode}`) ?? null;

export async function storiesRun({
  root,
  mode,
  dryRun,
  remark = '',
  run = cheapRun,
  snapshotOf = codebaseOf,
  draw = (doc) => draftOf(root, doc),
}) {
  const key = `${path.resolve(root)}\n${mode}`;
  const kept = proposals.get(key);
  if (kept && (remark || !dryRun) && kept.before !== textOf(root, STORIES_DOC)) {
    proposals.delete(key);
    throw conflict(`${STORIES_DOC} changed since this draft: run it again.`);
  }
  if (dryRun) {
    if (remark && !kept) {
      throw conflict('There is no draft to change: run it again.');
    }
    return joined(`${key}\n${remark}`, () =>
      withRun(root, { kind: 'stories', mode, revise: Boolean(remark) }, async (record) => {
        const proposal = remark
          ? await revise({ root, kept, remark, run, record })
          : await propose({ root, mode, run, snapshotOf, record });
        if (!proposal) {
          proposals.delete(key);
          return { diff: '', cost: 0, notes: '', nothing: true };
        }
        proposals.set(key, proposal);
        record.step('draw');
        return shown(root, proposal, draw);
      }),
    );
  }
  if (!kept) {
    throw conflict('There is no draft to accept: run it again.');
  }
  mkdirSync(path.dirname(path.join(root, STORIES_DOC)), { recursive: true });
  const answer = await shown(root, kept);
  writeFileSync(path.join(root, STORIES_DOC), kept.after);
  const linked = mapWith(textOf(root, MAP_DOC), kept.contracts ?? []);
  if (linked !== null) {
    writeFileSync(path.join(root, MAP_DOC), linked);
  }
  proposals.delete(key);
  settleRuns(root, 'stories', 'accepted');
  return answer;
}

export function codebaseStoriesRoute({ root, run, snapshotOf, draw }) {
  return async (req, res) => {
    try {
      guard(req);
      const { mode, dryRun, remark = '' } = (await readBody(req)) ?? {};
      const words = typeof remark === 'string' ? remark.trim() : null;
      if (!MODES.has(mode) || typeof dryRun !== 'boolean' || words === null || words.length > REMARK_MOST) {
        reply(res, 400, {
          error: `Send a mode (first or update), dryRun, and a remark of at most ${REMARK_MOST} characters.`,
        });
        return;
      }
      if (words && !dryRun) {
        reply(res, 400, { error: 'A remark asks for a new draft: send it with dryRun.' });
        return;
      }
      reply(res, 200, await storiesRun({ root, mode, dryRun, remark: words, run, snapshotOf, draw }));
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}
