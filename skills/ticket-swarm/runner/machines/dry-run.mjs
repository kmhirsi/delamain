import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { commonDir } from '../commands/lockrecord.mjs';
import { holders } from '../commands/slot-queue.mjs';
import { readJson } from '../files.mjs';
import { loopWhile } from '../loop/loop-while.mjs';
import { lineSplitter, parseProgress } from '../merge/gate-progress.mjs';
import { failedTestFiles, gateTail } from '../merge/gates.mjs';
import { setupOf } from './pool.mjs';
import { runRemote } from './remote-run.mjs';
import { gitAt } from './snapshot.mjs';
import { scanKey, sshDial } from './ssh.mjs';
import { findMachine, markUp, MAX_GATES, patchMachine, repoKey, seatDir, writeTrial } from './store.mjs';

export const STEPS = ['connect', 'setup', 'failures', 'tests', 'many'];
const WAIT_MS = 60 * 60e3;
const LIMIT_MS = 2 * 60 * 60e3;
const PROOF_CODE = 7;
const GAIN = 0.95;

const swarmOf = (cwd) => readJson(path.join(path.dirname(commonDir(cwd)), 'docs', 'agents', 'board.json'))?.swarm ?? {};

export function gateCommand(cwd) {
  const swarm = swarmOf(cwd);
  const whole = (swarm.rerun ?? []).find((c) => !c.includes('{'));
  return whole ?? (swarm.checks ?? []).at(-1) ?? null;
}

export const seatsFor = (tries) => {
  const passed = tries.filter((t) => t.ok);
  const single = passed[0]?.ms ?? Infinity;
  const best = passed.reduce((a, b) => (b.ms / b.n < (a.ms / a.n) * GAIN ? b : a), { n: 1, ms: single });
  return best.n;
};

class TrialError extends Error {}

function tracker(id, home, now) {
  const trial = { pid: process.pid, state: 'run', step: 0, startedAt: now(), gates: [] };
  const save = () => writeTrial(id, trial, home);
  save();
  return {
    trial,
    set(change) {
      Object.assign(trial, change, { at: now() });
      save();
    },
  };
}

function countTo(track, index, now) {
  let last = 0;
  const gate = { done: 0, total: 0, startedAt: now() };
  track.trial.gates[index] = gate;
  return lineSplitter((line) => {
    const event = parseProgress(line);
    if (event) {
      Object.assign(gate, event.total && { total: event.total }, event.done && { done: event.done });
      if (now() - last >= 1000) {
        last = now();
        track.set({});
      }
    }
  });
}

async function connect(machine, { home, dial, scan, waitMs }) {
  const until = Date.now() + waitMs;
  let hostKey = null;
  for await (const _ of loopWhile(() => !hostKey && Date.now() < until)) {
    hostKey = await scan(machine);
    if (!hostKey) {
      await sleep(3000);
    }
  }
  if (!hostKey) {
    throw new TrialError('It never showed up. Run the command on it, then try again.');
  }
  if (machine.hostKey && machine.hostKey !== hostKey) {
    throw new TrialError(
      'It now has another key than the one Delamain knows. If you set it up again, remove it and add it again.',
    );
  }
  const known = patchMachine(machine.id, () => ({ hostKey }), home);
  const { cpus, memoryGb, arch } = JSON.parse(await dial(known, home).call(['limits']));
  return patchMachine(machine.id, () => ({ cpus, memoryGb, arch }), home);
}

const lostOne = (error) => {
  if (error instanceof TrialError || error.name === 'MachineError') {
    return { code: 1, testMs: 0 };
  }
  throw error;
};

const lateText = (ms, { done = 0, total = 0 } = {}) =>
  `The tests were not done after ${Math.round(ms / 60e3)} minutes${total > 0 ? `: ${done} of ${total}` : ''}.`;

const LACKS = /(?<name>[\w.+-]+): (?:command )?not found\s*$/mu;

function whyOf(result, testMs, gate) {
  if (result.kind === 'timeout') {
    return lateText(testMs, gate);
  }
  const lacks = result.code === 127 ? LACKS.exec(result.out)?.groups.name : null;
  return lacks
    ? `The tests need ${lacks}, which the container does not have. Name it in swarm.machine: a language in "tools", a Debian package in "packages".`
    : 'The tests do not pass on it.';
}

const tailOf = (text) => text.trim().split(/\r?\n/u).slice(-12).join('\n');

export async function dryRun({
  id,
  cwd,
  home,
  dial = sshDial,
  scan = scanKey,
  waitMs = WAIT_MS,
  testMs = LIMIT_MS,
  now = Date.now,
}) {
  const found = findMachine(id, home);
  if (!found) {
    throw new Error(`There is no machine ${id}.`);
  }
  const repo = repoKey(cwd);
  const cmd = gateCommand(cwd);
  const track = tracker(id, home, now);
  const sha = await gitAt(cwd, ['rev-parse', 'HEAD']);
  const setup = await setupOf(cwd, sha);
  const step = (name, change = {}) => track.set({ step: STEPS.indexOf(name), gates: [], ...change });
  try {
    if (!cmd) {
      throw new TrialError('This repo has no test command. Set swarm.checks first.');
    }
    if (['gate', 'quick'].some((kind) => holders(seatDir(id, kind, home), 16).some(Boolean))) {
      throw new TrialError('It is running tests now. Try again when it is free.');
    }
    const machine = await connect(found, { home, dial, scan, waitMs });
    const line = dial(machine, home);
    const go = async (command, { n = 0, limitMs = testMs } = {}) => {
      let out = '';
      const count = countTo(track, n, now);
      const job = { cwd, repo, sha, cmd: command, jobs: machine.cpus, seat: `${hostname()}-trial-${n}`, limitMs };
      const result = await runRemote(
        line,
        { ...job, ...setup },
        {
          onOut: (chunk) => {
            out += chunk;
            count(chunk);
          },
        },
      );
      if (result.kind === 'machine' || result.kind === 'left') {
        throw new TrialError(`${result.why ?? 'It lost the run.'}\n${tailOf(out)}`.trim());
      }
      return { ...result, out };
    };
    const suite = async (options) => {
      const first = await go(cmd, options);
      const files = first.kind === 'timeout' ? [] : failedTestFiles(first.out, cwd);
      const { retest } = swarmOf(cwd);
      if (first.code === 0 || files.length === 0 || !retest) {
        return { ...first, files };
      }
      const again = await go(`${retest} ${files.map((f) => `"${f}"`).join(' ')}`, options);
      return again.code === 0 ? { ...first, code: 0, files } : { ...first, files: failedTestFiles(again.out, cwd) };
    };
    step('setup');
    await go('exit 0');
    step('failures');
    const failing = await go(`exit ${PROOF_CODE}`);
    if (failing.code !== PROOF_CODE) {
      throw new TrialError('A command that fails did not come back as a failure.');
    }
    step('tests');
    const first = await suite();
    if (first.code !== 0) {
      const why = whyOf(first, testMs, track.trial.gates[0]);
      track.set({ files: first.files.slice(0, 50) });
      throw new TrialError(`${why}\n${gateTail(first.out)}`.trim());
    }
    const tries = [{ n: 1, ms: first.testMs, ok: true }];
    step('many', { tries });
    for await (const n of loopWhile((i) => i < MAX_GATES - 1)) {
      const count = n + 2;
      const each = tries.at(-1).ms / (count - 1);
      const limitMs = Math.round(each * count);
      track.set({ gates: [] });
      const all = await Promise.all(Array.from({ length: count }, (_, k) => suite({ n: k, limitMs }).catch(lostOne)));
      const ms = Math.max(...all.map((r) => r.testMs));
      tries.push({ n: count, ms, ok: all.every((r) => r.code === 0) });
      track.set({ tries });
      if (seatsFor(tries) !== count) {
        break;
      }
    }
    const gates = seatsFor(tries);
    const gateMs = tries.find((t) => t.n === gates).ms;
    const quick = Math.max(1, Math.floor(machine.cpus / 4));
    const result = { ok: true, cmd, gateMs, gates, quick, sha, at: now() };
    patchMachine(id, (m) => ({ repos: { ...m.repos, [repo]: result } }), home);
    markUp(id, home);
    track.set({ state: 'done', gates: [] });
    return result;
  } catch (error) {
    if (!(error instanceof TrialError) && error.name !== 'MachineError') {
      track.set({ state: 'fail', why: `The dry run broke: ${error.message}` });
      throw error;
    }
    const [why, ...detail] = error.message.split('\n');
    track.set({ state: 'fail', why, detail: detail.join('\n') });
    return null;
  }
}
