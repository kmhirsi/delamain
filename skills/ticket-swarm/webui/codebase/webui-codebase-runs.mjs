import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { renameRetry } from '../../runner/interface-files.mjs';
import { configOf } from '../../health/index.mjs';
import { getProvider } from '../../providers/index.mjs';
import { processAlive } from '../../runner/files.mjs';
import { guard, readBody, reply } from '../server/webui-http.mjs';
import { readPart } from '../model/webui-transcripts.mjs';

const KEEP = 20;
const SHOWN = 10;
const FEED_MOST = 40;
const STREAM_TAIL = 2 * 1024 * 1024;
const KINDS = new Set(['map', 'stories']);
const VIEWS = { map: 'codebase', stories: 'codebase', passport: 'home' };
const RECENT_MS = 10 * 60e3;
const alive = new Set();
const controllers = new Map();

const AGENT = {
  map: {
    first: 'Reads the code and groups it into parts and areas',
    update: 'Opens the files the map misses and places each in a part and area',
  },
  stories: {
    first: 'Reads the code behind each surface and writes a story for what a user does there',
    update: 'Reads the code behind each gap and fixes or adds the stories',
  },
};

const SHARDS = {
  gaps: ['gaps', 'Cut the repo into shards', 'A script groups the source files by folder, 40 to 80 to a shard'],
  agent: [
    'agent',
    'Cheap runs map the shards',
    'Tier 1 runs place each shard file in an area; one Tier 2 run names the parts',
  ],
  check: ['check', 'Check and repair', 'Update runs on Tier 1 place the files the shards missed, at most twice'],
};

const PLANS = {
  map: (mode, revise, way) => [
    ['read', 'Read the codebase', 'The tracked files and the current map'],
    mode === 'first'
      ? way === 'shards'
        ? SHARDS.gaps
        : ['gaps', 'Plan the first map', 'There is no map yet: the agent writes it whole']
      : ['gaps', 'Find what the map misses', 'Files on no part, and named files that are gone'],
    mode === 'first' && way === 'shards' ? SHARDS.agent : ['agent', 'Agent explores the repo', AGENT.map[mode]],
    mode === 'first' && way === 'shards'
      ? SHARDS.check
      : ['check', 'Check the answer', 'Every file on one part, every named file exists'],
    ['draw', 'Draw the draft', 'New and changed parts marked on the map'],
    ['review', 'Your review', 'Accept or discard'],
  ],
  stories: (mode, revise) => [
    revise
      ? ['read', 'Read your remark', 'Your words, the draft and the agent notes on it']
      : ['read', 'Read the docs and the app', 'The map, the stories and the places a walk of the app reached'],
    ...(revise
      ? []
      : [
          mode === 'first'
            ? ['gaps', 'Plan the first stories', 'There are no stories yet: the agent writes them whole']
            : ['gaps', 'Find the gaps', 'Surfaces with no story, and steps that are broken'],
        ]),
    revise
      ? ['agent', 'Agent redrafts', 'Applies your remark to the draft and changes nothing else']
      : ['agent', 'Agent explores the repo', AGENT.stories[mode]],
    ['check', 'Check the answer', 'A whole stories doc came back, with notes to check'],
    ['draw', 'Draw the draft', 'New and changed stories traced on the map'],
    ['review', 'Your review', 'Accept, ask for changes, or discard'],
  ],
  passport: () => [
    ['read', 'Read the question', 'The passport codebook and what the script found'],
    ['agent', 'A Tier 2 model reads the repo', 'Opens the files that say what the repo is and where it runs'],
    ['check', 'Check the answer', 'Every field answered from its list, with files as proof'],
    ['save', 'Save the passport', 'Kept with the commit it read'],
  ],
};

const TITLES = {
  map: { first: 'Writing the map', update: 'Updating the map' },
  stories: { first: 'Writing the stories', update: 'Updating the stories', revise: 'Redrafting the stories' },
  passport: { first: 'Reading the passport', update: 'Reading the passport again' },
};

const dirOf = (root) => path.join(root, '.claude', 'swarm', 'discovery');
const fileOf = (root, id, ext) => path.join(dirOf(root), `${id}.${ext}`);
let last = 0;
const now = () => {
  last = Math.max(Date.now(), last + 1);
  return new Date(last).toISOString();
};

function save(root, record) {
  mkdirSync(dirOf(root), { recursive: true });
  const file = fileOf(root, record.id, 'json');
  writeFileSync(`${file}.tmp`, `${JSON.stringify(record, null, 2)}\n`);
  renameRetry(`${file}.tmp`, file);
}

function readRecord(file) {
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'));
    return record && typeof record.id === 'string' && Array.isArray(record.steps) ? record : null;
  } catch {
    return null;
  }
}

export function readRuns(root) {
  let names;
  try {
    names = readdirSync(dirOf(root)).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
  return names
    .map((name) => readRecord(path.join(dirOf(root), name)))
    .filter(Boolean)
    .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
}

function prune(root) {
  for (const old of readRuns(root).slice(KEEP)) {
    rmSync(fileOf(root, old.id, 'json'), { force: true });
    rmSync(fileOf(root, old.id, 'jsonl'), { force: true });
  }
}

function stamped(line, at) {
  if (!line.startsWith('{')) {
    return line;
  }
  try {
    const event = JSON.parse(line);
    return event && typeof event === 'object' && !event.timestamp ? JSON.stringify({ ...event, timestamp: at }) : line;
  } catch {
    return line;
  }
}

function streamWriter(file) {
  let rest = '';
  const write = (lines) => {
    if (lines.length > 0) {
      const at = now();
      appendFileSync(file, lines.map((line) => `${stamped(line, at)}\n`).join(''));
    }
  };
  return {
    onOut: (chunk) => {
      const lines = `${rest}${chunk}`.split(/\r?\n/u);
      rest = lines.pop();
      write(lines.filter(Boolean));
    },
    flush: () => {
      write(rest ? [rest] : []);
      rest = '';
    },
  };
}

function settled(record, outcome) {
  const at = now();
  return {
    ...record,
    status: outcome,
    endedAt: at,
    steps: record.steps.map((one) => (one.id === 'review' ? { ...one, state: 'done', endedAt: at } : one)),
  };
}

export function settleRuns(root, kind, outcome) {
  for (const record of readRuns(root).filter((one) => one.kind === kind && one.status === 'review')) {
    save(root, settled(record, outcome));
  }
}

const closeStep = (one, state, at) => (one.state === 'running' ? { ...one, state, endedAt: at } : one);

export function startRun(root, { kind, mode, revise = false, model, way = 'single', plan = false }) {
  settleRuns(root, kind, revise ? 'revised' : 'discarded');
  const id = `${now().replaceAll(/[:.]/gu, '-')}-${kind}-${randomUUID().slice(0, 6)}`;
  const cfg = configOf(root);
  let record = {
    id,
    kind,
    mode,
    revise,
    way,
    plan,
    title: TITLES[kind][revise ? 'revise' : mode],
    startedAt: now(),
    endedAt: null,
    status: 'running',
    pid: process.pid,
    model: model ?? null,
    provider: getProvider(cfg).id,
    costUsd: 0,
    tools: 0,
    error: null,
    steps: PLANS[kind](mode, revise, way).map(([step, name, what]) => ({
      id: step,
      name,
      what,
      detail: '',
      state: 'next',
      startedAt: null,
      endedAt: null,
    })),
  };
  save(root, record);
  alive.add(id);
  const controller = new AbortController();
  controllers.set(id, controller);
  prune(root);
  const update = (next) => {
    record = next;
    save(root, record);
  };
  const writer = streamWriter(fileOf(root, id, 'jsonl'));
  return {
    id,
    signal: controller.signal,
    step(step, detail = '') {
      const at = now();
      update({
        ...record,
        steps: record.steps.map((one) =>
          one.id === step
            ? { ...one, state: 'running', startedAt: at, detail: detail || one.detail }
            : closeStep(one, 'done', at),
        ),
      });
    },
    note(step, detail) {
      update({ ...record, steps: record.steps.map((one) => (one.id === step ? { ...one, detail } : one)) });
    },
    model(name) {
      update({ ...record, model: name });
    },
    progress(share, costUsd = record.costUsd) {
      update({ ...record, share, costUsd });
    },
    onOut: writer.onOut,
    end(status, { costUsd = record.costUsd, error = null } = {}) {
      writer.flush();
      alive.delete(id);
      controllers.delete(id);
      const at = now();
      const { tools, tokens, files } = liveOf(root, record);
      const steps = record.steps.map((one) => {
        if (status === 'review' && one.id === 'review') {
          return { ...one, state: 'waiting', startedAt: at };
        }
        if (one.state === 'running') {
          return {
            ...one,
            state: status === 'failed' || status === 'stopped' ? 'failed' : 'done',
            endedAt: at,
            ...(error ? { detail: error } : {}),
          };
        }
        return one.state === 'next' && status !== 'review' ? { ...one, state: 'skipped' } : one;
      });
      update({
        ...record,
        status,
        costUsd,
        tools,
        tokens,
        files,
        error,
        steps,
        endedAt: status === 'review' ? null : at,
      });
      return record;
    },
  };
}

export async function withRun(root, options, act) {
  const run = startRun(root, options);
  try {
    const result = await act(run);
    run.end(result.nothing ? 'nothing' : 'review', { costUsd: result.cost ?? 0 });
    return result;
  } catch (error) {
    const stop = run.signal.aborted;
    run.end(stop ? 'stopped' : 'failed', { error: stop ? 'Stopped.' : error.message });
    throw error;
  }
}

export function stopRun(id) {
  const controller = controllers.get(id);
  controller?.abort();
  return Boolean(controller);
}

const VERBS = {
  Read: 'reads',
  Grep: 'searches',
  Glob: 'lists',
  Bash: 'runs',
  LS: 'lists',
  WebFetch: 'fetches',
  StructuredOutput: 'answers',
};

function verbOf(name = '') {
  if (/search/iu.test(name)) {
    return 'searches';
  }
  return VERBS[name] ?? (/read|view/iu.test(name) ? 'reads' : 'uses');
}

function relative(root, file) {
  if (typeof file !== 'string' || !file) {
    return null;
  }
  const full = path.resolve(root, file);
  const rel = path.relative(root, full);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel.replaceAll('\\', '/') : null;
}

const HOP = /^cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*&&\s*/u;

function commandOf(command) {
  return typeof command === 'string' ? command.replace(HOP, '') : undefined;
}

function feedRow(root, message) {
  if (message.kind === 'assistant') {
    return { t: message.t, verb: 'thinks', text: message.text.trim().slice(0, 400) };
  }
  const input = message.tool?.input ?? {};
  const file = relative(root, input.file_path ?? input.path ?? input.notebook_path);
  const query = input.pattern ?? input.query ?? commandOf(input.command);
  let text = file ?? (message.tool?.name === 'StructuredOutput' ? 'with the draft' : message.text);
  if (query && file) {
    text = `"${String(query).slice(0, 80)}" in ${file}`;
  } else if (query) {
    text = `"${String(query).slice(0, 100)}"`;
  }
  return { t: message.t, verb: verbOf(message.tool?.name), text, ...(file ? { file } : {}) };
}

function tokensOf(turn) {
  if (!turn) {
    return null;
  }
  return { input: turn.input + turn.cacheRead + turn.cacheWrite, output: turn.output };
}

function liveOf(root, record) {
  const kept = {
    costUsd: record.costUsd,
    tools: record.tools,
    tokens: record.tokens ?? null,
    files: record.files ?? 0,
    now: null,
    feed: [],
  };
  const text = readPart(fileOf(root, record.id, 'jsonl'), STREAM_TAIL);
  if (!text) {
    return kept;
  }
  let adapter;
  try {
    adapter = getProvider(configOf(root), record.provider);
  } catch {
    return kept;
  }
  const stream = adapter.readStream(text);
  const tools = Object.values(stream.tools ?? {}).reduce((sum, n) => sum + n, 0);
  const costUsd = adapter.costOf(stream, record.model ?? '', configOf(root))?.usd ?? record.costUsd;
  const rows = adapter
    .readTranscript(text)
    .messages.filter((one) => one.kind === 'tool' || (one.kind === 'assistant' && one.text.trim()))
    .map((one) => feedRow(root, one));
  const files = new Set(rows.filter((row) => row.verb === 'reads' && row.file).map((row) => row.file)).size;
  return {
    costUsd: Math.max(costUsd ?? 0, record.costUsd ?? 0),
    tools: Math.max(tools, record.tools ?? 0),
    tokens: tokensOf(stream.turn) ?? kept.tokens,
    files: Math.max(files, kept.files),
    now: rows.at(-1) ?? null,
    feed: rows.slice(-FEED_MOST),
  };
}

const running = (record) =>
  record.pid === process.pid ? alive.has(record.id) : Number.isInteger(record.pid) && processAlive(record.pid);

function stopped(root, record) {
  if (record.status !== 'running' || running(record)) {
    return record;
  }
  const at = now();
  const next = {
    ...record,
    status: 'stopped',
    endedAt: at,
    steps: record.steps.map((one) =>
      one.state === 'next' ? { ...one, state: 'skipped' } : closeStep(one, 'failed', at),
    ),
  };
  save(root, next);
  return next;
}

export function runsOf(root) {
  return readRuns(root)
    .filter((record) => KINDS.has(record.kind))
    .map((record) => stopped(root, record))
    .slice(0, SHOWN)
    .map((record) => Object.assign(record, { here: record.pid === process.pid }))
    .map((record, at) => {
      if (at > 0 && record.status !== 'running') {
        return record;
      }
      const live = liveOf(root, record);
      return Object.assign(record, live, { costUsd: record.status === 'running' ? live.costUsd : record.costUsd });
    });
}

export function codebaseRunsRead({ root }) {
  return ({ res }) => {
    try {
      reply(res, 200, { runs: runsOf(root) });
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
}

function endOf(record) {
  return record.endedAt ?? record.steps.find((one) => one.id === 'review')?.startedAt ?? null;
}

export function jobsOf(root, { at = Date.now() } = {}) {
  return readRuns(root)
    .map((record) => stopped(root, record))
    .filter((record) => {
      const end = endOf(record);
      return record.status === 'running' || (end !== null && at - Date.parse(end) < RECENT_MS);
    })
    .map((record) => {
      const live = record.status === 'running' ? liveOf(root, record) : null;
      return {
        id: record.id,
        kind: record.kind,
        title: record.title,
        plan: record.plan === true,
        view: VIEWS[record.kind] ?? 'codebase',
        model: record.model,
        status: record.status,
        startedAt: record.startedAt,
        endedAt: endOf(record),
        costUsd: live?.costUsd ?? record.costUsd ?? 0,
        tools: live?.tools ?? record.tools ?? 0,
        tokens: live?.tokens ?? record.tokens ?? null,
        files: live?.files ?? record.files ?? 0,
        now: live?.now ?? null,
        step: record.steps.find((one) => one.state === 'running')?.name ?? null,
        error: record.error,
        here: record.pid === process.pid,
      };
    });
}

export function jobsRead({ root }) {
  return ({ res }) => {
    try {
      reply(res, 200, { jobs: jobsOf(root) });
    } catch (error) {
      reply(res, 500, { error: error.message });
    }
  };
}

export function jobsStopRoute({ root }) {
  return async (req, res) => {
    try {
      guard(req);
      const { id } = (await readBody(req)) ?? {};
      if (typeof id !== 'string' || !stopRun(id)) {
        reply(res, 404, { error: 'No running job here has that id.' });
        return;
      }
      reply(res, 200, { jobs: jobsOf(root) });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}

export function codebaseRunsRoute({ root }) {
  return async (req, res) => {
    try {
      guard(req);
      const { discard } = (await readBody(req)) ?? {};
      if (!KINDS.has(discard)) {
        reply(res, 400, { error: 'Send the kind of draft to discard: map or stories.' });
        return;
      }
      settleRuns(root, discard, 'discarded');
      reply(res, 200, { runs: runsOf(root) });
    } catch (error) {
      reply(res, error.status ?? 500, { error: error.message });
    }
  };
}

const flying = new Map();

export function joined(key, act) {
  if (!flying.has(key)) {
    flying.set(
      key,
      act().finally(() => flying.delete(key)),
    );
  }
  return flying.get(key);
}
