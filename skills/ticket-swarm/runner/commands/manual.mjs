// The commands of manual mode: the owner drives a run with them, from the CLI or from the Web UI.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { getIssue, gh } from '../../../update-gh-board/board.mjs';
import { choiceFile, choiceOf } from '../ladder/backup.mjs';
import { debug } from './debug.mjs';
import { readJson, runnerLive } from '../files.mjs';
import { TIERS, STOPPED, tierKey } from '../ladder/ladder.mjs';
import { MAX_SLOTS, testSlots } from './lockrecord.mjs';
import { optimizerRows, readEvents } from '../optimizer/optimizer-events.mjs';
import { opt } from './options.mjs';
import { ALL, clearPause, readPauseFile, writePause } from '../pause/pause.mjs';
import { restart } from './restart.mjs';
import { setUnitLine } from '../run-files/text.mjs';
import { listProviders } from '../../providers/index.mjs';

const stateDir = (root) => path.join(root, '.claude', 'swarm');

/** Ask the runner of run `key` to start no new ticket: it takes the file at its next queue scan. */
export function requestDrain(root, key) {
  const dir = stateDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${key}.drain.json`), JSON.stringify({ t: new Date().toISOString() }));
}

/** Ask the runner of run `key` to run `k` tickets at once: it takes the file within a few seconds. */
export function requestSlots(root, key, k) {
  const dir = stateDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${key}.slots.json`), JSON.stringify({ slots: k }));
}

/** Ask the runner of run `key` to run the gates of #`n` with `value` test files at once (a number, or `default`). */
export function requestTestJobs(root, key, n, value) {
  const dir = stateDir(root);
  mkdirSync(dir, { recursive: true });
  const jobs = value === 'default' || value === null ? null : Number(value);
  writeFileSync(path.join(dir, `${key}.jobs-${n}.json`), JSON.stringify({ jobs }));
}

/**
 * Ask the runner of run `key` for another priority Provider (`priority`), backup switch (`backup`) or optimizer
 * switch (`optimizer`): it applies them from the next ticket attempt. A run that is not live takes them when it starts. Returns all that is pending.
 * @param {string} root
 * @param {string} key
 * @param {{ priority?: string, backup?: boolean, optimizer?: boolean }} change
 */
export function requestProvider(root, key, { priority, backup, optimizer }) {
  const dir = stateDir(root);
  mkdirSync(dir, { recursive: true });
  const file = choiceFile(dir, key);
  const request = {
    ...readJson(file),
    ...(priority !== undefined && { priority }),
    ...(backup !== undefined && { backup }),
    ...(optimizer !== undefined && { optimizer }),
  };
  writeFileSync(file, JSON.stringify(request));
  return request;
}

function provider(cfg, [key, ...a]) {
  const dir = stateDir(cfg.root);
  const state = key ? readJson(path.join(dir, `${key}.json`)) : null;
  if (!state && !(key && runnerLive(readJson(path.join(dir, `${key}.alive`))))) {
    throw new Error('provider needs the key of a run, like: provider p115 --backup');
  }
  const priority = a.includes('--priority') ? opt(a, '--priority') : undefined;
  if (a.includes('--priority') && !listProviders().includes(priority)) {
    const known = listProviders().join(', ');
    throw new Error(`provider: --priority "${priority}" is not one of ${known}; --priority must be one of these`);
  }
  if (a.includes('--backup') && a.includes('--no-backup')) {
    throw new Error('provider: pass --backup or --no-backup, not both');
  }
  let backup = a.includes('--backup') ? true : undefined;
  backup = a.includes('--no-backup') ? false : backup;
  const changes = priority !== undefined || backup !== undefined;
  const request = changes ? requestProvider(cfg.root, key, { priority, backup }) : readJson(choiceFile(dir, key));
  const choice = choiceOf(state, request);
  const on = choice.backup ?? cfg.swarm?.backup ?? false;
  const when = changes ? ': applies from the next ticket attempt' : '';
  console.log(`${key}: priority ${choice.priority ?? 'repo default'}, backup ${on ? 'on' : 'off'}${when}`);
}

/** Leave `request` for the runner of a stopped ticket. Returns the state of the ticket. */
function requestResume(cfg, { command, key, n }, request) {
  const dir = stateDir(cfg.root);
  const T = readJson(path.join(dir, `${key}.json`))?.tickets[n];
  if (!T || !STOPPED.has(T.phase)) {
    throw new Error(`${command}: #${n} in ${key} is not a stopped ticket`);
  }
  // A request file, not a state edit: a live runner would overwrite the edit. The runner applies it on load or at its next queue scan.
  writeFileSync(path.join(dir, `${key}.retry-${n}.json`), JSON.stringify(request));
  return T;
}

/** Mark a stopped ticket to resume on the next run, from the branches its stop kept. */
function retry(cfg, [key, n, ...rest]) {
  const given = opt(rest, '--model');
  const model = given ? tierKey(given) : given;
  if (given && !model) {
    throw new Error(`retry: --model must be one of ${TIERS.join(', ')}`);
  }
  const T = requestResume(cfg, { command: 'retry', key, n }, { model: model ?? null });
  console.log(
    `#${n} will resume at round ${T.rounds + 1}${model ? ` from ${model} medium` : ''} on the next queue scan (a run in progress takes it within 2 min)`,
  );
}

/** Run the optimizer on a stopped ticket: its runner does it, so a dead or finished one starts again. */
function split(cfg, [key, n]) {
  requestResume(cfg, { command: 'split', key, n }, { model: null, split: true });
  console.log(`#${n}: the runner starts the optimizer on its next queue scan`);
  const alive = readJson(path.join(stateDir(cfg.root), `${key}.alive`));
  if (!runnerLive(alive)) {
    restart(cfg, [key]);
  }
}

/** Take back an optimizer answer: the runner does it, so a dead or finished one starts again. */
function undo(cfg, [key, n, id]) {
  const dir = stateDir(cfg.root);
  const state = key ? readJson(path.join(dir, `${key}.json`)) : null;
  const rows = state ? optimizerRows(readEvents(dir, key), { key, tickets: state.tickets }) : [];
  const row = rows.find((r) => r.ticket === Number(n) && (id ? r.id === id : r.undo));
  if (!row?.undo) {
    throw new Error(`undo: #${n} in ${key} has no optimizer answer that can be undone`);
  }
  writeFileSync(path.join(dir, `${key}.undo-${n}.json`), JSON.stringify({ id: row.id }));
  console.log(`#${n}: the runner undoes the optimizer ${row.answer} on its next queue scan`);
  if (!runnerLive(readJson(path.join(dir, `${key}.alive`)))) {
    restart(cfg, [key]);
  }
}

function drain(cfg, [key]) {
  const alive = key ? readJson(path.join(stateDir(cfg.root), `${key}.alive`)) : null;
  if (!runnerLive(alive)) {
    throw new Error('drain needs the key of a live run, like: drain p115');
  }
  requestDrain(cfg.root, key);
  console.log(`${key}: no new ticket from the next queue scan (within 2 min); the run ends when its tickets end`);
}

function slots(cfg, [key, count]) {
  const k = Number(count);
  if (!key || !(k > 0)) {
    throw new Error('slots needs a run key and a number, like: slots p115 3');
  }
  // A request file, as for retry: the live runner takes it at its next queue scan.
  requestSlots(cfg.root, key, k);
  console.log(`${key}: ${k} slots within a few seconds; a new run uses swarm.slots or --slots`);
}

/** `test-jobs <key> <n> <m|default>`: set the test files at once for the gates of one ticket. */
function testJobsCommand(cfg, [key, n, value]) {
  const cpus = availableParallelism();
  const m = Number(value);
  if (!key || !/^\d+$/u.test(n ?? '')) {
    throw new Error('test-jobs needs a run key, a ticket and a number or default, like: test-jobs p115 12 1');
  }
  if (value !== 'default' && (!/^\d+$/u.test(value ?? '') || m < 1 || m > cpus)) {
    throw new Error(`test-jobs: the value must be a whole number from 1 to ${cpus}, or default`);
  }
  requestTestJobs(cfg.root, key, n, value);
  console.log(`${key}: #${n} test files at once: ${value}; a live runner takes it within a few seconds`);
}

/**
 * `test-slots [--gates k] [--files m|default]`: print the live test-slot setting, or set `gates` and `files` and
 * print the new values. `--files default` removes the key; `m` is from 1 to the CPU count.
 */
function testSlotsCommand(cfg, a) {
  const file = path.join(stateDir(cfg.root), 'test-slots.json');
  const next = { ...readJson(file) };
  let changed = false;
  if (a.includes('--gates')) {
    const k = Number(opt(a, '--gates'));
    if (!Number.isInteger(k) || k < 1 || k > MAX_SLOTS) {
      throw new Error(`test-slots: --gates must be a whole number from 1 to ${MAX_SLOTS}`);
    }
    next.gates = k;
    changed = true;
  }
  if (a.includes('--files')) {
    const raw = opt(a, '--files');
    const cpus = availableParallelism();
    const m = Number(raw);
    if (raw === 'default') {
      delete next.files;
    } else if (!/^\d+$/u.test(String(raw)) || m < 1 || m > cpus) {
      throw new Error(`test-slots: --files must be a whole number from 1 to ${cpus}, or default`);
    } else {
      next.files = m;
    }
    changed = true;
  }
  if (changed) {
    mkdirSync(stateDir(cfg.root), { recursive: true });
    writeFileSync(file, JSON.stringify(next));
  }
  console.log(JSON.stringify(testSlots(cfg.root)));
}

/** The pause file name that `<key>|--all` stands for. */
function pauseTarget(cmd, target) {
  if (target === '--all') {
    return ALL;
  }
  if (!/^[a-z]\w*(?:-\w+)*$/u.test(target ?? '')) {
    throw new Error(`${cmd} needs a run key or --all, like: ${cmd} p115`);
  }
  return target;
}

function pause(cfg, [target, ...a]) {
  const key = pauseTarget('pause', target);
  const until = opt(a, '--until');
  if (a.includes('--until') && Number.isNaN(Date.parse(until))) {
    throw new Error('pause: --until needs an ISO time, like 2027-01-31T14:00:00Z');
  }
  const request = {
    mode: a.includes('--now') ? 'hard' : 'soft',
    until: until ? new Date(until).toISOString() : null,
    reason: opt(a, '--reason', 'paused by the owner'),
    by: 'user',
  };
  writePause(stateDir(cfg.root), key, request);
  const what = request.mode === 'hard' ? 'running agents are cut' : 'running agents finish their run';
  console.log(`${target}: ${request.mode} pause; ${what} (a live run takes it within 10 s)`);
}

/** `resume --all` removes every pause file; `resume <key>` that of one run. */
function resume(cfg, [target]) {
  const key = pauseTarget('resume', target);
  const dir = stateDir(cfg.root);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.pause.json')) : [];
  for (const k of key === ALL ? [ALL, ...files.map((f) => f.slice(0, -'.pause.json'.length))] : [key]) {
    clearPause(dir, k);
  }
  const held = key !== ALL && readPauseFile(dir, ALL);
  console.log(held ? `${target}: still paused by --all; run: resume --all` : `${target}: resumed`);
}

/** Set the `Unit:` line of issue `n` to `name`; `default` removes the line. */
function unit(cfg, [n, name]) {
  if (!(Number(n) > 0) || !name) {
    throw new Error('unit needs an issue number and a unit name or "default", like: unit 12 ui');
  }
  const { body } = getIssue(cfg, Number(n));
  const dir = mkdtempSync(path.join(tmpdir(), 'swarm-unit-'));
  try {
    // A file, not an argument: a long issue text does not fit a Windows command line.
    const file = path.join(dir, 'body.md');
    writeFileSync(file, setUnitLine(body, name === 'default' ? null : name));
    gh(['issue', 'edit', String(n), '--repo', cfg.repo, '--body-file', file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  console.log(name === 'default' ? `#${n}: Unit: line removed` : `#${n}: Unit: ${name}`);
}

export const MANUAL_COMMANDS = {
  unit,
  retry,
  split,
  undo,
  drain,
  slots,
  'test-slots': testSlotsCommand,
  'test-jobs': testJobsCommand,
  provider,
  pause,
  resume,
  restart,
  debug,
};
