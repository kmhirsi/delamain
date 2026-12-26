import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { getIssue, gh } from '../../../update-gh-board/board.mjs';
import { choiceFile, choiceOf } from '../ladder/backup.mjs';
import { debug } from './debug.mjs';
import { dismissFlaky, fileFlakyIssues, openFlaky, readFlaky } from '../merge/flaky.mjs';
import { readJson, runnerLive } from '../files.mjs';
import { TIERS, STOPPED, tierKey } from '../ladder/ladder.mjs';
import { MAX_AGENTS, MAX_SLOTS, maxTestFiles, runName, testSlots } from './lockrecord.mjs';
import { optimizerRows, readEvents } from '../optimizer/optimizer-events.mjs';
import { opt } from './options.mjs';
import { machinesCommand } from '../machines/machines-command.mjs';
import { ALL, clearPause, expired, pausedKeys, readPauseFile, writePause } from '../pause/pause.mjs';
import { restart } from './restart.mjs';
import { setUnitLine } from '../run-files/text.mjs';
import { listProviders } from '../../providers/index.mjs';

const stateDir = (root) => path.join(root, '.claude', 'swarm');

export function requestDrain(root, key) {
  const dir = stateDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${key}.drain.json`), JSON.stringify({ t: new Date().toISOString() }));
}

export function requestSlots(root, key, k) {
  const dir = stateDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${key}.slots.json`), JSON.stringify({ slots: k }));
}

export function requestTestJobs(root, key, n, value) {
  const dir = stateDir(root);
  mkdirSync(dir, { recursive: true });
  const jobs = value === 'default' || value === null ? null : Number(value);
  writeFileSync(path.join(dir, `${key}.jobs-${n}.json`), JSON.stringify({ jobs }));
}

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

function requestResume(cfg, { command, key, n }, request) {
  const dir = stateDir(cfg.root);
  const T = readJson(path.join(dir, `${key}.json`))?.tickets[n];
  if (!T || !STOPPED.has(T.phase)) {
    throw new Error(`${command}: #${n} in ${key} is not a stopped ticket`);
  }
  writeFileSync(path.join(dir, `${key}.retry-${n}.json`), JSON.stringify(request));
  return T;
}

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

function split(cfg, [key, n]) {
  requestResume(cfg, { command: 'split', key, n }, { model: null, split: true });
  console.log(`#${n}: the runner starts the optimizer on its next queue scan`);
  const alive = readJson(path.join(stateDir(cfg.root), `${key}.alive`));
  if (!runnerLive(alive)) {
    restart(cfg, [key]);
  }
}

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

function writeLimits(cfg, change) {
  const file = path.join(stateDir(cfg.root), 'test-slots.json');
  mkdirSync(stateDir(cfg.root), { recursive: true });
  writeFileSync(file, JSON.stringify({ ...readJson(file), ...change }));
}

function slots(cfg, [key, count]) {
  const k = Number(count);
  if (key === '--all') {
    if (!Number.isInteger(k) || k < 1 || k > MAX_AGENTS) {
      throw new Error(`slots --all must be a whole number from 1 to ${MAX_AGENTS}`);
    }
    writeLimits(cfg, { agents: k });
    console.log(`all runs together: ${k} agents at once; a running agent is not stopped`);
    return;
  }
  if (!key || !(k > 0)) {
    throw new Error('slots needs a run key and a number, like: slots p115 3');
  }
  requestSlots(cfg.root, key, k);
  console.log(`${key}: ${k} slots within a few seconds; a new run uses swarm.slots or --slots`);
}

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

export function flakyIssueCreator(cfg, run = gh) {
  return ({ title, body, labels }) => {
    for (const label of labels) {
      run(['label', 'create', label, '--repo', cfg.repo, '--force'], { root: cfg.root });
    }
    const args = ['issue', 'create', '--repo', cfg.repo, '--title', title, '--body', body];
    const url = run([...args, ...labels.flatMap((label) => ['--label', label])], { root: cfg.root });
    return Number(String(url).trim().split('/').pop());
  };
}

function flakyCommand(cfg, a) {
  if (a.includes('--dismiss')) {
    console.log(`flaky: ${dismissFlaky(cfg.root)} files dismissed until they are flaky again`);
    return;
  }
  if (a.includes('--issues')) {
    const opened = fileFlakyIssues(cfg.root, flakyIssueCreator(cfg));
    for (const { file, issue } of opened) {
      console.log(`flaky: #${issue} ${file}`);
    }
    if (opened.length === 0) {
      console.log('flaky: no open flaky test');
    }
    return;
  }
  const open = openFlaky(readFlaky(cfg.root));
  if (a.includes('--json')) {
    console.log(JSON.stringify(open));
    return;
  }
  for (const f of open) {
    console.log(`${f.file}: ${f.hits} hits, last ${f.last}, tickets ${f.tickets.map((n) => `#${n}`).join(' ')}`);
  }
  if (open.length === 0) {
    console.log('flaky: no open flaky test');
  }
}

function gatesAsked(limits, a) {
  const run = a.includes('--run') ? opt(a, '--run') : null;
  if (run !== null && (!/^[a-z]\w*(?:-\w+)*$/u.test(run) || !a.includes('--gates'))) {
    throw new Error('test-slots: --run needs a run key and --gates, like: test-slots --run p115 --gates 2');
  }
  if (!a.includes('--gates')) {
    return null;
  }
  const raw = opt(a, '--gates');
  const { [runName(run)]: _own, ...others } = limits.runs ?? {};
  if (run !== null && raw === 'default') {
    return { runs: others };
  }
  const k = Number(raw);
  if (!Number.isInteger(k) || k < 1 || k > MAX_SLOTS) {
    throw new Error(`test-slots: --gates must be a whole number from 1 to ${MAX_SLOTS}`);
  }
  return run === null ? { gates: k } : { runs: { ...others, [runName(run)]: k } };
}

function testSlotsCommand(cfg, a) {
  const file = path.join(stateDir(cfg.root), 'test-slots.json');
  const next = { ...readJson(file) };
  const gates = gatesAsked(next, a);
  let changed = gates !== null;
  Object.assign(next, gates);
  if (a.includes('--files')) {
    const raw = opt(a, '--files');
    const most = maxTestFiles();
    const m = Number(raw);
    if (raw === 'default') {
      delete next.files;
    } else if (!/^\d+$/u.test(String(raw)) || m < 1 || m > most) {
      throw new Error(`test-slots: --files must be a whole number from 1 to ${most}, or default`);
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

function pauseTarget(cmd, target) {
  if (target === '--all') {
    return ALL;
  }
  if (!/^[a-z]\w*(?:-\w+)*$/u.test(target ?? '')) {
    throw new Error(`${cmd} needs a run key or --all, like: ${cmd} p115`);
  }
  return target;
}

const setter = (env = process.env) => (env.SWARM_ASK_KEY ? 'orchestrator' : 'user');

const ownersPause = (dir, key) =>
  (key === ALL ? pausedKeys(dir) : [key, ALL]).some((k) => {
    const held = readPauseFile(dir, k);
    return held?.by === 'user' && !expired(held, new Date());
  });

function pause(cfg, [target, ...a]) {
  const key = pauseTarget('pause', target);
  const until = opt(a, '--until');
  if (a.includes('--until') && Number.isNaN(Date.parse(until))) {
    throw new Error('pause: --until needs an ISO time, like 2027-01-31T14:00:00Z');
  }
  const by = setter();
  if (by === 'orchestrator' && ownersPause(stateDir(cfg.root), key)) {
    console.log(`${target}: the owner has paused it already; that pause stays`);
    return;
  }
  const request = {
    mode: a.includes('--now') ? 'hard' : 'soft',
    until: until ? new Date(until).toISOString() : null,
    reason: opt(a, '--reason', `paused by the ${by === 'user' ? 'owner' : 'orchestrator'}`),
    by,
  };
  writePause(stateDir(cfg.root), key, request);
  const what = request.mode === 'hard' ? 'running agents are cut' : 'running agents finish their run';
  console.log(`${target}: ${request.mode} pause; ${what} (a live run takes it within a second)`);
}

function resume(cfg, [target]) {
  const key = pauseTarget('resume', target);
  const dir = stateDir(cfg.root);
  if (setter() === 'orchestrator' && ownersPause(dir, key)) {
    throw new Error(
      `${target}: the owner paused it, and only the owner resumes it. Start nothing and end your turn; a message tells you when it goes on.`,
    );
  }
  for (const k of key === ALL ? [ALL, ...pausedKeys(dir)] : [key]) {
    clearPause(dir, k);
  }
  const held = key !== ALL && readPauseFile(dir, ALL);
  console.log(held ? `${target}: still paused by --all; run: resume --all` : `${target}: resumed`);
}

function unit(cfg, [n, name]) {
  if (!(Number(n) > 0) || !name) {
    throw new Error('unit needs an issue number and a unit name or "default", like: unit 12 ui');
  }
  const { body } = getIssue(cfg, Number(n));
  const dir = mkdtempSync(path.join(tmpdir(), 'swarm-unit-'));
  try {
    const file = path.join(dir, 'body.md');
    writeFileSync(file, setUnitLine(body, name === 'default' ? null : name));
    gh(['issue', 'edit', String(n), '--repo', cfg.repo, '--body-file', file], { root: cfg.root });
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
  flaky: flakyCommand,
  machines: machinesCommand,
  'test-jobs': testJobsCommand,
  provider,
  pause,
  resume,
  restart,
  debug,
};
