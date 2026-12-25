import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { configPath, loadConfig, refuseSharedText } from '../../../update-gh-board/board.mjs';
import { claudeProvider, getProvider, providerEnv } from '../../providers/index.mjs';
import { SELF } from '../../runner/interface-commands.mjs';
import { startLimits, toArgv } from './webui-actions.mjs';
import { answerJob } from './webui-answer.mjs';
import { readJson, runKeys, runnerLive } from '../../runner/interface-files.mjs';
import { clearBoardItems } from '../model/webui-github.mjs';
import { ActionError, guard, readBody, RefusalError, reply } from './webui-http.mjs';
import { agentBin } from '../orchestrators/webui-procs.mjs';
import { claudeBin } from '../model/webui-providers.mjs';

const OUT_MAX = 20_000;
const BOARD_READS = new Set(['show', 'json', 'issue']);
const BOARD = path.join(import.meta.dirname, '..', '..', '..', 'update-gh-board', 'board.mjs');

function terminalProgram(root, [id, ...args]) {
  const bin = agentBin(root, id);
  const env = providerEnv(getProvider({}, id));
  const options = { stdio: 'ignore', ...(env && { env }) };
  return process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/c', 'start', '', bin, ...args], options]
    : ['x-terminal-emulator', ['-e', bin, ...args], options];
}

function shellOptions(command) {
  const env = /^agy(?:\s|$)/u.test(command) ? providerEnv(getProvider({}, 'antigravity')) : undefined;
  return { shell: true, ...(env && { env }) };
}

function program(root, argv) {
  const [first, ...rest] = argv;
  if (first === 'terminal') {
    return terminalProgram(root, rest);
  }
  if (first === 'shell') {
    return [rest[0], [], shellOptions(rest[0])];
  }
  if (first === 'claude') {
    const env = providerEnv(claudeProvider);
    return [claudeBin(root), rest, env && { env }];
  }
  if (first === 'gh') {
    refuseSharedText(root, rest);
    return ['gh', rest];
  }
  const env = { ...process.env, SWARM_WEBUI: '1' };
  return [process.execPath, first === 'board.mjs' ? [BOARD, ...rest] : [SELF, ...argv], { env }];
}

export const swarmExec = (root) => async (argv, onOut) =>
  new Promise((resolve) => {
    const [file, args, options] = program(root, argv);
    const stdio = ['ignore', 'pipe', 'pipe'];
    const child = spawn(file, args, { stdio, ...options, cwd: root, windowsHide: true });
    let out = '';
    const take = (chunk) => {
      out = (out + chunk).slice(-OUT_MAX);
      onOut?.(chunk);
    };
    for (const stream of [child.stdout, child.stderr].filter(Boolean)) {
      stream.setEncoding('utf8');
      stream.on('data', take);
    }
    child.on('error', (error) => resolve({ code: 1, out: `${out}${error.message}` }));
    child.on('close', (code) => {
      if (argv[0] === 'human' || (argv[0] === 'board.mjs' && !BOARD_READS.has(argv[1]))) {
        clearBoardItems();
      }
      resolve({ code: code ?? 1, out });
    });
  });

function boardConfig(root) {
  try {
    return loadConfig(root);
  } catch {
    return readJson(configPath(root)) ?? {};
  }
}

async function fixJob(root, body, health) {
  const argv = toArgv(body, await health(), boardConfig(root));
  const { action, id } = body;
  return { key: null, action, kind: `${action}/${id}`, n: null, runs: [argv], log: { id, argv } };
}

const blockingFails = (checks) => checks.filter((c) => c.blocking && c.status === 'fail');

async function startFails({ health, own, override, recheck }) {
  const failsOf = (found) => ({
    checks: blockingFails((found?.checks ?? []).filter((c) => !own.some((o) => o.id === c.id))),
    warnings: (found?.warnings ?? []).filter((w) => w.blocking),
  });
  let saved = failsOf(await health());
  if (recheck && override !== true && saved.checks.length + saved.warnings.length > 0) {
    try {
      const fresh = await recheck();
      saved = fresh ? failsOf(fresh) : saved;
    } catch (error) {
      console.error(`health not checked again: ${error.message}`);
    }
  }
  return [...saved.checks, ...blockingFails(own), ...saved.warnings];
}

async function startJob(root, body, { health, start, startChecks, recheck }) {
  if (body.override !== undefined && typeof body.override !== 'boolean') {
    throw new RefusalError(400, 'The override flag must be true or false.');
  }
  const { parent, model, provider, backup, optimizer, note } = body;
  if (backup !== undefined && typeof backup !== 'boolean') {
    throw new RefusalError(400, 'The backup flag must be true or false.');
  }
  if (optimizer !== undefined && typeof optimizer !== 'boolean') {
    throw new RefusalError(400, 'The optimizer flag must be true or false.');
  }
  const { slots, runs } = startLimits(body.limits, boardConfig(root));
  const own = await startChecks(parent, provider);
  const failed = await startFails({ health, own, override: body.override, recheck });
  if (failed.length > 0 && body.override !== true) {
    throw new RefusalError(
      409,
      `Start is off: the blocking check "${failed[0].title}" fails. Delegate anyway to override.`,
    );
  }
  start(parent, model, provider, backup, { optimizer, note, slots });
  const overrode = failed.length > 0 && body.override === true;
  const log = {
    parent,
    model,
    ...(provider && { provider }),
    ...(backup !== undefined && { backup }),
    ...(optimizer !== undefined && { optimizer }),
    ...(body.limits && { limits: body.limits }),
    ...(note && { note }),
    ...(overrode ? { override: true, checks: failed.map((c) => c.id) } : {}),
  };
  return { key: null, action: 'start', kind: `start/${String(parent)}`, n: null, runs, log };
}

function terminalJob(body, terminal) {
  const chat = typeof body.chat === 'string' ? body.chat : '';
  const command = terminal(chat);
  if (!command) {
    throw new RefusalError(400, 'This chat cannot open in a terminal.');
  }
  const argv = ['terminal', ...command];
  return {
    key: null,
    action: 'terminal',
    kind: `terminal/${chat}`,
    n: null,
    runs: [argv],
    log: { chat, argv },
  };
}

async function ownJob(root, body, { health, start, startChecks, recheck, terminal }) {
  if (body?.action === 'terminal') {
    return terminalJob(body, terminal);
  }
  if (body?.action === 'health-fix') {
    return fixJob(root, body, health);
  }
  return body?.action === 'start' ? startJob(root, body, { health, start, startChecks, recheck }) : null;
}

async function parse(root, req, tools) {
  const body = await readBody(req);
  const own = await ownJob(root, body, tools);
  if (own) {
    return own;
  }
  const key = typeof body?.key === 'string' && /^\w[\w-]*$/u.test(body.key) ? body.key : null;
  if (key && body.action === 'answer') {
    return answerJob(root, body);
  }
  if (body?.key === null && body.action === 'gc') {
    const argv = toArgv(body, null, boardConfig(root));
    return { key: null, action: 'gc', kind: 'gc', n: null, runs: [argv], log: { argv } };
  }
  if (body?.key === null && body.action === 'flaky') {
    const argv = toArgv(body, null, boardConfig(root));
    return { key: null, action: 'flaky', kind: 'flaky', n: null, runs: [argv], log: { argv } };
  }
  if (body?.key === null && body.action === 'testSlots') {
    const argv = toArgv(body, null, boardConfig(root));
    return { key: null, action: 'testSlots', kind: 'testSlots', n: null, runs: [argv], log: { argv } };
  }
  const dir = path.join(root, '.claude', 'swarm');
  const state = key && readJson(path.join(dir, `${key}.json`));
  const known = ['land', 'human'].includes(body?.action) || (body?.action === 'restart' && runKeys(dir).includes(key));
  if (!key || (!state && !known)) {
    throw new RefusalError(400, 'No such run.');
  }
  const run = {
    tickets: Object.keys(state?.tickets ?? {}).map(Number),
    live: runnerLive(readJson(path.join(dir, `${key}.alive`))),
    provider: state?.provider,
  };
  const argv = toArgv(body, run, boardConfig(root));
  const { action } = body;
  const n = ['retry', 'split', 'undo', 'debug', 'human'].includes(action) ? Number(argv[2]) : null;
  return { key, action, kind: `${key}/${action}`, n, runs: [argv], log: { argv } };
}

export async function refreshRoute({ req, res, origin }, { refreshAll, readState }) {
  try {
    guard(req, origin);
    await refreshAll();
    reply(res, 200, readState());
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

function logAction(root, key, line) {
  const dir = path.join(root, '.claude', 'swarm');
  mkdirSync(dir, { recursive: true });
  const name = key === null ? 'actions.jsonl' : `${key}.actions.jsonl`;
  appendFileSync(path.join(dir, name), `${JSON.stringify(line)}\n`);
}

async function runAll(exec, runs, output) {
  const add = (text) => {
    output.out = (output.out + text).slice(-OUT_MAX);
    output.changed();
  };
  for await (const argv of runs) {
    const before = output.out;
    const { code, out } = await exec(argv, add);
    if (out !== undefined && out !== null) {
      output.out = `${before}${out}`.slice(-OUT_MAX);
    }
    if (code !== 0) {
      return code;
    }
  }
  return 0;
}

async function perform({ root, exec, publish, running }, job, id) {
  const { key, action, n } = job;
  const event = { id, key, action, n, t: new Date().toISOString() };
  const output = { out: '' };
  const send = (code) => publish({ ...event, done: code !== null, code, out: output.out });
  output.changed = () => send(null);
  send(null);
  let code = 0;
  try {
    code = await runAll(exec, job.runs, output);
    if (code === 0) {
      job.done?.();
    }
  } catch (error) {
    code = 1;
    output.out = `${output.out}${error.message}`;
  }
  try {
    logAction(root, key, { t: event.t, action, ...job.log, code });
  } catch (error) {
    output.out = `${output.out}\nThe action log was not written: ${error.message}`;
  }
  running.delete(job.kind);
  send(code);
}

export function control({ root, exec = swarmExec(root), publish, health, start, ...optional }) {
  const { startChecks = async () => [], recheck, terminal = () => null } = optional;
  const running = new Set();
  let count = 0;

  return async (req, res, origin) => {
    try {
      guard(req, origin);
      const job = await parse(root, req, { health, start, startChecks, recheck, terminal });
      if (running.has(job.kind)) {
        throw new RefusalError(409, `A ${job.action} action${job.key ? ' of this run' : ''} still runs.`);
      }
      running.add(job.kind);
      reply(res, 202, { argv: job.runs[0] ?? [] });
      void perform({ root, exec, publish, running }, job, `${Date.now()}-${++count}`);
    } catch (error) {
      const status = error.status ?? (error instanceof ActionError ? 400 : 500);
      reply(res, status, { error: error.message });
    }
  };
}
