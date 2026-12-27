import path from 'node:path';
import { ALL, clearPause, expired, readPauseFile } from '../../runner/interface-decisions.mjs';
import { logLines, readText } from '../../runner/interface-files.mjs';
import { readPart } from '../model/webui-transcripts.mjs';
import { NOTICE } from './webui-procs.mjs';

const TURN_END_MS = 30e3;
const TAIL = 64 * 1024;
const CUTS_MAX = 20;

const swarmDir = (root) => path.join(root, '.claude', 'swarm');

export function ownersPause(root, parent, now = new Date()) {
  const held = [`p${parent}`, ALL]
    .map((key) => readPauseFile(swarmDir(root), key))
    .filter((pause) => pause?.by === 'user' && !expired(pause, now));
  if (held.length === 0) {
    return null;
  }
  return {
    id: held.map((pause) => pause.t ?? 'set').join(' '),
    mode: held.some((pause) => pause.mode === 'hard') ? 'hard' : 'soft',
  };
}

export const STOPPED_TOO = 'stopped with its orchestrator';

export function liftStopped(root, parent) {
  if (readPauseFile(swarmDir(root), `p${parent}`)?.reason === STOPPED_TOO) {
    clearPause(swarmDir(root), `p${parent}`);
  }
}

const WHAT = {
  hard: 'Agents and test runs were stopped where they were; their work is kept.',
  soft: 'Running agents finish their run, and no new one starts.',
};

export const pausedMessage = (parent, mode) =>
  `${NOTICE} the owner paused #${parent}. ${WHAT[mode]} This is no failure: stop your watch, start nothing, ` +
  'do not resume the run, and end your turn with one line on where you are. A message tells you when it goes on.';

export function cutLines(root, parent) {
  const lines = logLines(readText(path.join(swarmDir(root), `p${parent}.log`)));
  const from = lines.findLastIndex(({ text }) => text.startsWith('PAUSED '));
  return from === -1
    ? []
    : lines
        .slice(from)
        .filter(({ text }) => text.includes('cut by the pause'))
        .map(({ ticket, text }) => `- ${ticket ? `#${ticket} ` : ''}${text}`)
        .slice(-CUTS_MAX);
}

export const resumedMessage = (parent, cuts) =>
  [
    `${NOTICE} the owner resumed #${parent}. A live runner goes on by itself: read \`delamain swarm status p${parent}\`, ` +
      'restart it if its process is gone, and watch it again.',
    ...(cuts.length > 0 ? ['The pause cut:', ...cuts] : []),
  ].join('\n');

function wordsOf(line) {
  try {
    const { type, message } = JSON.parse(line);
    return type === 'user' && typeof message?.content === 'string' ? message.content : null;
  } catch {
    return null;
  }
}

const lastWords = (root, record) =>
  readPart(path.resolve(root, record.stream), TAIL, false)
    .split('\n')
    .filter((line) => line.includes('"type":"user"'))
    .map(wordsOf)
    .findLast(Boolean) ?? '';

function attempt(record, job) {
  try {
    job();
    return true;
  } catch (error) {
    console.error(`pause of #${record.parent}: ${error.message}`);
    return false;
  }
}

function note({ store }, { parent }, pauseTold) {
  store.put({ ...store.get(parent), pauseTold });
}

function tellPaused(ctx, record, pause, now) {
  const { root, procs } = ctx;
  const { parent, pauseTold } = record;
  if (pauseTold?.id !== pause.id) {
    if (!pauseTold && !['live', 'idle'].includes(procs.state(record))) {
      return;
    }
    if (procs.busy(record)) {
      attempt(record, () => procs.send(parent, pausedMessage(parent, pause.mode)));
    }
    note(ctx, record, { id: pause.id, at: now.getTime(), over: false });
    return;
  }
  if (pause.mode !== 'hard' || pauseTold.over || now.getTime() - pauseTold.at < TURN_END_MS) {
    return;
  }
  const late = procs.busy(record) && lastWords(root, record).startsWith(NOTICE);
  const cut = !late || attempt(record, () => procs.interrupt(parent));
  note(ctx, record, { ...pauseTold, over: true, ...(!cut && { deaf: true }) });
}

export function tellPauses(ctx, now = new Date()) {
  const { root, store, procs } = ctx;
  for (const record of store.all()) {
    if (record.stopped || record.ended) {
      continue;
    }
    const pause = ownersPause(root, record.parent, now);
    if (pause) {
      tellPaused(ctx, record, pause, now);
    } else if (record.pauseTold) {
      const { pauseTold: _, ...rest } = record;
      store.put(rest);
      attempt(record, () => procs.send(record.parent, resumedMessage(record.parent, cutLines(root, record.parent))));
    }
  }
}
