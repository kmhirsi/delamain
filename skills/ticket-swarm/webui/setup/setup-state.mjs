import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';
import { MAP_DOC } from '../../health/architecture-record.mjs';
import { MAP_PLACEHOLDER } from '../../health/architecture/map-reader.mjs';
import { readMark } from '../../../update-gh-board/private-mark.mjs';
import { partsOf } from './setup-repair.mjs';

export const STEPS = [
  { id: 'who', name: 'Who sees it', what: 'Just you, or the whole team' },
  { id: 'health', name: 'Health', what: 'Can agents work here?' },
  { id: 'map', name: 'Architecture', what: 'The parts of the code' },
  { id: 'stories', name: 'UX', what: 'What people do in it' },
  { id: 'ui', name: 'UI', what: 'How it looks' },
  { id: 'rules', name: 'Rules', what: 'What must pass before a change lands' },
  { id: 'board', name: 'Board', what: 'Where the tickets live' },
  { id: 'build', name: 'First feature', what: 'Say what you want to build' },
];

const STORIES_DOC = 'docs/STORIES.md';
export const BOARD_DOC = 'docs/agents/board.json';
const RECORDED = 'webui-data.json';
export const SPEC_DOC = 'docs/design/design-spec.json';

const fileOf = (root) => path.join(root, '.claude', 'swarm', 'setup.json');
const EMPTY = { mode: 'stop', who: null, steps: {}, rules: null };

const checksAt = (root) => boardAt(root)?.swarm?.checks?.length ?? 0;

export function readState(root) {
  try {
    const state = JSON.parse(readFileSync(fileOf(root), 'utf8'));
    return { ...EMPTY, ...state, steps: { ...state.steps } };
  } catch {
    return null;
  }
}

export function writeState(root, change) {
  const old = readState(root) ?? { ...EMPTY, startedAt: new Date().toISOString(), hadRules: checksAt(root) > 0 };
  const next = { ...old, ...change };
  const file = fileOf(root);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(next, null, 2)}\n`);
  renameRetry(`${file}.tmp`, file);
  return next;
}

export function writeStep(root, id, change) {
  const steps = readState(root)?.steps ?? {};
  return writeState(root, { steps: { ...steps, [id]: { ...steps[id], ...change } } });
}

export function textAt(root, file) {
  try {
    return readFileSync(path.join(root, file), 'utf8');
  } catch {
    return null;
  }
}

export function boardAt(root) {
  try {
    return JSON.parse(textAt(root, BOARD_DOC));
  } catch {
    return null;
  }
}

const seen = new Map();

function once(root, file, read) {
  const full = path.join(root, file);
  const at = statSync(full, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const key = `${full}\n${file}`;
  const kept = seen.get(key);
  if (kept?.at === at) {
    return kept.value;
  }
  const value = at === 0 ? false : read(textAt(root, file) ?? '');
  seen.set(key, { at, value });
  return value;
}

export const hasMap = (root) =>
  once(root, MAP_DOC, (text) => text.trim() !== '' && !text.includes(MAP_PLACEHOLDER) && /^## /mu.test(text));

const hasStories = (root) => once(root, STORIES_DOC, (text) => /^### /mu.test(text));

export function whoOf(root, state = readState(root)) {
  if (readMark(root)) {
    return 'mine';
  }
  return state?.who ?? (existsSync(path.join(root, BOARD_DOC)) ? 'team' : null);
}

export function truthOf(root, state) {
  const board = boardAt(root);
  return {
    who: whoOf(root, state) !== null,
    map: hasMap(root),
    stories: hasStories(root),
    ui: existsSync(path.join(root, SPEC_DOC)),
    rules: state ? state.rules !== null || state.hadRules === true : checksAt(root) > 0,
    board: Number.isInteger(board?.number),
  };
}

function stateOf(id, { truth, kept, running }) {
  if (running) {
    return 'running';
  }
  if (truth[id] || kept?.state === 'done') {
    return 'done';
  }
  return ['skipped', 'review', 'failed'].includes(kept?.state) ? kept.state : 'next';
}

const settled = (step) => step.state === 'done' || step.state === 'skipped';

const isOpen = (state) => Boolean(state) && !state.closed && !state.finishedAt;

export const isRepair = (state) => isOpen(state) && Boolean(state.repair);

export const WHO_WORDS = { mine: 'Just you', team: 'The whole team', here: 'Only on this computer' };

export const whoWords = (root, state) => WHO_WORDS[whoOf(root, state)] ?? null;

function whoPart(root, state) {
  const words = whoWords(root, state);
  return { id: 'who', ok: words !== null, words: words ?? 'Nobody said it yet' };
}

const partsNow = (root, state, health) => [
  whoPart(root, state),
  ...(health?.checks ? partsOf(health) : (state?.repair?.parts ?? [])),
];

function truthNow(root, state, parts) {
  return parts ? Object.fromEntries(parts.map(({ id, ok }) => [id, ok])) : truthOf(root, state);
}

export function stepsOf(root, running = null, health = null) {
  const state = readState(root);
  const parts = isRepair(state) ? partsNow(root, state, health) : null;
  const truth = truthNow(root, state, parts);
  const steps = STEPS.map((step) => {
    const kept = state?.steps[step.id];
    const part = parts?.find((one) => one.id === step.id);
    const { result = null, error = null, ms = null, costUsd = null } = kept ?? {};
    const now = stateOf(step.id, { truth, kept, running: running === step.id });
    const fix = part && !part.ok ? { why: part.words, anew: part.anew } : {};
    return Object.assign({ result: result ?? part?.words ?? null, error, ms, costUsd, state: now, ...fix }, step);
  });
  const at = steps.findIndex((step) => !settled(step));
  return { steps, at: at === -1 ? steps.length - 1 : at };
}

const isRecorded = (root) => existsSync(path.join(root, RECORDED));

const usedBefore = (root) => hasMap(root) || existsSync(path.join(root, BOARD_DOC)) || isRecorded(root);

const nameOf = (id) => STEPS.find((step) => step.id === id).name;

export function repairOffer(root, health) {
  const state = readState(root);
  if (isRecorded(root) || isOpen(state) || (!state && !usedBefore(root))) {
    return null;
  }
  if (!health?.checks) {
    return { reading: true, left: 0, parts: [] };
  }
  const parts = partsNow(root, state, health).map((part) => Object.assign({ name: nameOf(part.id) }, part));
  return { left: parts.filter((part) => !part.ok).length, parts };
}

export function startRepair(root, health) {
  const state = readState(root);
  const parts = partsOf(health);
  const drafts = state?.repair ? Object.entries(state.steps).filter(([, step]) => step.state === 'review') : [];
  const wanted = partsNow(root, state, health)
    .filter((part) => !part.ok)
    .map((part) => part.id);
  return writeState(root, {
    repair: { parts, wanted },
    steps: Object.fromEntries(drafts),
    closed: false,
    finishedAt: null,
    later: false,
  });
}

function repairLeft(state, steps) {
  const { wanted } = state.repair;
  const open = steps.filter((step) => step.id !== 'build' && !settled(step)).map((step) => step.id);
  const skipped = steps.filter((step) => step.id !== 'build' && step.state === 'skipped').map((step) => step.id);
  return { left: open.length, skipped: skipped.length, total: new Set([...open, ...skipped, ...wanted]).size };
}

export function setupBrief(root, running = null, health = null) {
  const state = readState(root);
  if (state?.closed || state?.finishedAt || (!state && usedBefore(root))) {
    return null;
  }
  const { steps, at } = stepsOf(root, running, health);
  const repair = isRepair(state);
  return {
    ...(repair ? { repair: repairLeft(state, steps) } : {}),
    fresh: state === null,
    later: state?.later === true,
    n: at + 1,
    of: steps.length,
    name: steps[at].name,
    state: steps[at].state,
    open: steps.filter((step) => repair || settled(step)).map((step) => step.id),
  };
}
