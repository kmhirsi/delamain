// The control API of the Web UI: `POST /action` runs a `swarm.mjs` command, with no shell.
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { configPath, loadConfig } from '../../update-gh-board/board.mjs';
import { claudeProvider } from '../providers/claude.mjs';
import { getProvider, providerEnv } from '../providers/index.mjs';
import { SELF } from '../runner/agents.mjs';
import { ActionError, toArgv } from './webui-actions.mjs';
import { answerJob } from './webui-answer.mjs';
import { readJson, runKeys, runnerLive } from '../runner/files.mjs';
import { clearBoardItems } from './webui-github.mjs';
import { agentBin, claudeBin } from './webui-procs.mjs';

/** @typedef {(argv: string[], onOut?: (text: string) => void) => Promise<{ code: number, out: string }>} Exec */

const BODY_MAX = 64 * 1024;
const OUT_MAX = 20_000;
const BOARD_READS = new Set(['show', 'json', 'issue']);
const BOARD = path.join(import.meta.dirname, '..', '..', 'update-gh-board', 'board.mjs');

/** A request that runs nothing, with its HTTP status. */
class RefusalError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'RefusalError';
    this.status = status;
  }
}

/** A new terminal window that runs the CLI of Provider `id` with `args`. Its output is not read. */
function terminalProgram(root, [id, ...args]) {
  const bin = agentBin(root, id);
  const env = providerEnv(getProvider({}, id));
  const options = { stdio: 'ignore', ...(env && { env }) };
  return process.platform === 'win32'
    ? ['cmd.exe', ['/d', '/c', 'start', '', bin, ...args], options]
    : ['x-terminal-emulator', ['-e', bin, ...args], options];
}

/** The options of a shell run of `command`: the Antigravity Provider's env when it runs `agy`. */
function shellOptions(command) {
  const env = /^agy(?:\s|$)/u.test(command) ? providerEnv(getProvider({}, 'antigravity')) : undefined;
  return { shell: true, ...(env && { env }) };
}

/** The `[program, args, options]` of an `argv` of `toArgv`, or of a `terminal` one. */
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
    return ['gh', rest];
  }
  // A runner that the Web UI starts is no terminal orchestrator's: its heartbeat says so.
  const env = { ...process.env, SWARM_WEBUI: '1' };
  return [process.execPath, first === 'board.mjs' ? [BOARD, ...rest] : [SELF, ...argv], { env }];
}

/**
 * Run `node swarm.mjs <argv>` in `root`; an `argv` that starts with `board.mjs` runs that script, one with
 * `shell` runs a command line, one with `claude` runs Claude, one with `gh` runs the GitHub CLI, and one
 * with `terminal` opens a Provider's CLI in a new terminal window.
 * `onOut` gets the output as it arrives.
 * @returns {Exec}
 */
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
      // Also after a failed command, which may have written a part.
      if (argv[0] === 'board.mjs' && !BOARD_READS.has(argv[1])) {
        clearBoardItems();
      }
      resolve({ code: code ?? 1, out });
    });
  });

export async function readBody(req, max = BODY_MAX) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) {
      throw new RefusalError(413, 'The request is too long.');
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RefusalError(400, 'The request is no JSON.');
  }
}

/** Only the page of this server may act: a browser sends the origin of the page, and a page cannot fake it. */
export function guard(req, origin) {
  if (req.headers.origin !== origin) {
    throw new RefusalError(403, 'Only the Web UI page can run an action.');
  }
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RefusalError(415, 'The request must be JSON.');
  }
}

function boardConfig(root) {
  try {
    return loadConfig(root);
  } catch {
    // A root with no board config has the default limits; minimal configs still carry swarm settings.
    return readJson(configPath(root)) ?? {};
  }
}

/** The job of a health fix: it needs no run. */
async function fixJob(root, body, health) {
  const argv = toArgv(body, await health(), boardConfig(root));
  const { action, id } = body;
  return { key: null, action, kind: `${action}/${id}`, n: null, runs: [argv], log: { id, argv } };
}

const blockingFails = (checks) => checks.filter((c) => c.blocking && c.status === 'fail');

/**
 * The blocking checks that fail for a start. `own` are the checks of the Provider, run now. The saved health
 * result can be out of date: when it would refuse the start, `recheck` gives a fresh one to judge.
 */
async function startFails({ health, own, override, recheck }) {
  // A check of the selected Provider replaces the one of the repo default; a blocking warning refuses too.
  const failsOf = (found) => ({
    checks: blockingFails((found?.checks ?? []).filter((c) => !own.some((o) => o.id === c.id))),
    warnings: (found?.warnings ?? []).filter((w) => w.blocking),
  });
  let saved = failsOf(await health());
  if (recheck && override !== true && saved.checks.length + saved.warnings.length > 0) {
    try {
      const fresh = await recheck();
      // With no fresh result, the saved one decides.
      saved = fresh ? failsOf(fresh) : saved;
    } catch (error) {
      console.error(`health not checked again: ${error.message}`);
    }
  }
  return [...saved.checks, ...blockingFails(own), ...saved.warnings];
}

/**
 * The job of a start: the orchestrator of the parent starts. A blocking check that fails turns Start off, unless
 * the request sets `override: true`; the override goes to the log. `provider` picks the Provider, and
 * `startChecks` runs the checks of that one.
 */
async function startJob(body, { health, start, startChecks, recheck }) {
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
  const own = await startChecks(parent, provider);
  const failed = await startFails({ health, own, override: body.override, recheck });
  if (failed.length > 0 && body.override !== true) {
    throw new RefusalError(
      409,
      `Start is off: the blocking check "${failed[0].title}" fails. Delegate anyway to override.`,
    );
  }
  start(parent, model, provider, backup, { optimizer, note });
  const overrode = failed.length > 0 && body.override === true;
  const log = {
    parent,
    model,
    ...(provider && { provider }),
    ...(backup !== undefined && { backup }),
    ...(optimizer !== undefined && { optimizer }),
    ...(note && { note }),
    ...(overrode ? { override: true, checks: failed.map((c) => c.id) } : {}),
  };
  return { key: null, action: 'start', kind: `start/${String(parent)}`, n: null, runs: [], log };
}

/** The job of "Open in terminal" for the chat `body.chat`. */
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

/** The job of a health fix, a start or a terminal, or null for any other request. */
async function ownJob(root, body, { health, start, startChecks, recheck, terminal }) {
  if (body?.action === 'terminal') {
    return terminalJob(body, terminal);
  }
  if (body?.action === 'health-fix') {
    return fixJob(root, body, health);
  }
  return body?.action === 'start' ? startJob(body, { health, start, startChecks, recheck }) : null;
}

/** The job of a request: the commands that it stands for, run one after the other. */
async function parse(root, req, tools) {
  const body = await readBody(req);
  const own = await ownJob(root, body, tools);
  if (own) {
    return own;
  }
  const key = typeof body?.key === 'string' && /^\w[\w-]*$/u.test(body.key) ? body.key : null;
  // A question can wait before its run has a state file.
  if (key && body.action === 'answer') {
    return answerJob(root, body);
  }
  // The clean up of the stale items needs no run.
  if (body?.key === null && body.action === 'gc') {
    const argv = toArgv(body, null, boardConfig(root));
    return { key: null, action: 'gc', kind: 'gc', n: null, runs: [argv], log: { argv } };
  }
  // The gates setting belongs to the machine, not to a run.
  if (body?.key === null && body.action === 'testSlots') {
    const argv = toArgv(body, null, boardConfig(root));
    return { key: null, action: 'testSlots', kind: 'testSlots', n: null, runs: [argv], log: { argv } };
  }
  const dir = path.join(root, '.claude', 'swarm');
  const state = key && readJson(path.join(dir, `${key}.json`));
  // A runner can die before it writes its state file.
  if (!state && !(body?.action === 'restart' && runKeys(dir).includes(key))) {
    throw new RefusalError(400, 'No such run.');
  }
  const run = {
    tickets: Object.keys(state?.tickets ?? {}).map(Number),
    live: runnerLive(readJson(path.join(dir, `${key}.alive`))),
    provider: state?.provider,
  };
  const argv = toArgv(body, run, boardConfig(root));
  const { action } = body;
  const n = ['retry', 'split', 'undo', 'debug'].includes(action) ? Number(argv[2]) : null;
  return { key, action, kind: `${key}/${action}`, n, runs: [argv], log: { argv } };
}

export function reply(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}

/**
 * `POST /refresh`: `refresh` reads GitHub and git again; the answer is `state()` when it ended. The rule of
 * `POST /action` says who may ask.
 */
export async function refreshRoute({ req, res, origin }, { refreshAll, readState }) {
  try {
    guard(req, origin);
    await refreshAll();
    reply(res, 200, readState());
  } catch (error) {
    reply(res, error.status ?? 500, { error: error.message });
  }
}

/** Append one action to `.claude/swarm/<key>.actions.jsonl`; one with no run goes to `actions.jsonl`. */
function logAction(root, key, line) {
  const dir = path.join(root, '.claude', 'swarm');
  // With no run, the folder may not exist yet.
  mkdirSync(dir, { recursive: true });
  const name = key === null ? 'actions.jsonl' : `${key}.actions.jsonl`;
  appendFileSync(path.join(dir, name), `${JSON.stringify(line)}\n`);
}

/**
 * Run the commands of a job in order; the first that fails ends the job. Returns the exit code.
 * `output` keeps the last `OUT_MAX` characters and calls `output.changed` on each new text.
 */
async function runAll(exec, runs, output) {
  const add = (text) => {
    output.out = (output.out + text).slice(-OUT_MAX);
    output.changed();
  };
  for await (const argv of runs) {
    const before = output.out;
    const { code, out } = await exec(argv, add);
    // The whole output of a command replaces the parts that it streamed.
    if (out !== undefined && out !== null) {
      output.out = `${before}${out}`.slice(-OUT_MAX);
    }
    if (code !== 0) {
      return code;
    }
  }
  return 0;
}

/** Run a job, send its output and its end to `publish`, and log it. */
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

/**
 * The handler of `POST /action`. It answers when the command starts; `publish` gets its output and its end.
 * `health` gives the result of the health checks: a health fix comes from it.
 * `start(parent, model, provider, backup, { optimizer, note })` starts the orchestrator of a parent: the Start action, after `startChecks(parent, provider)`.
 * `recheck()` runs the health checks again and gives their result: a start that the saved result would refuse.
 * `terminal(chat)` gives the `[provider, ...args]` that opens a chat in a terminal: the `terminal` action.
 * @param {{ root: string, exec?: Exec, publish: (event: object) => void,
 *   health: () => Promise<import('../health/index.mjs').Health | null>,
 *   start: (parent: number, model: string | undefined, provider?: string, backup?: boolean,
 *     extra?: { optimizer?: boolean, note?: string }) => unknown,
 *   startChecks?: (parent: number, provider?: string) => Promise<{ id: string, title: string,
 *     status: string, blocking: boolean }[]>,
 *   recheck?: () => Promise<import('../health/index.mjs').Health | null>,
 *   terminal?: (chat: string) => string[] | null }} options
 */
export function control({ root, exec = swarmExec(root), publish, health, start, ...optional }) {
  const { startChecks = async () => [], recheck, terminal = () => null } = optional;
  /** The `<key>/<action>` of each command that runs now. */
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
      // An answer can run no command or several: its argv is the first.
      reply(res, 202, { argv: job.runs[0] ?? [] });
      void perform({ root, exec, publish, running }, job, `${Date.now()}-${++count}`);
    } catch (error) {
      const status = error.status ?? (error instanceof ActionError ? 400 : 500);
      reply(res, status, { error: error.message });
    }
  };
}
