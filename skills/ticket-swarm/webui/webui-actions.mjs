// The actions of the Web UI: each one is a `swarm.mjs` command, or the fix of a health check. Checks every
// argument of a request.
import { availableParallelism } from 'node:os';
import { DEBUG_ROLES } from '../runner/debug.mjs';
import { EFFORTS, MODELS } from '../runner/ladder.mjs';
import { MAX_SLOTS } from '../runner/lockrecord.mjs';
import { getProvider, listProviders } from '../providers/index.mjs';
import { needsValue, skillArgs } from './v2/fix.mjs';

const DEFAULT_SLOTS_MAX = 8;
/** Keeps a command line under the limit of Windows. */
const TEXT_MAX = 8000;

/**
 * The highest slot count the Web UI sets: `swarm.slotsMax` of the board config.
 * @param {{ swarm?: { slotsMax?: number } } | null | undefined} cfg
 */
export const slotsMax = (cfg) => cfg?.swarm?.slotsMax ?? DEFAULT_SLOTS_MAX;

/** Bad input; the message is for the owner. */
export class ActionError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ActionError';
  }
}

function ticketArg({ n }, run) {
  if (!Number.isInteger(n) || !run.tickets.includes(n)) {
    throw new ActionError(`Ticket ${String(n)} is not in the run.`);
  }
  return String(n);
}

/** Allowed model names for Provider `id` (else the active one): canonical tiers plus mapped model IDs. */
export function allowedModels(cfg, id) {
  const provider = getProvider(cfg, id);
  const mapped = MODELS.map((tier) => provider.mapModel(tier, cfg));
  return [...new Set([...MODELS, ...mapped])];
}

/** Canonical tier for a model choice (tier name or a mapped model ID of Provider `id`); null if invalid. */
export function resolveModelChoice(value, cfg, id) {
  if (MODELS.includes(value)) {
    return value;
  }
  const provider = getProvider(cfg, id);
  for (const tier of MODELS) {
    if (provider.mapModel(tier, cfg) === value) {
      return tier;
    }
  }
  return null;
}

/** `['--model', tier]` for an optional model tier or provider model name; nothing when omitted. */
function modelArg(args, cfg, id) {
  const value = args.model;
  if (value === undefined || value === null || value === '') {
    return [];
  }
  const tier = resolveModelChoice(value, cfg, id);
  if (!tier) {
    throw new ActionError(`The model must be one of ${allowedModels(cfg, id).join(', ')}.`);
  }
  return ['--model', tier];
}

/** `[flag, value]` for an optional value from `list`; nothing when it is not given. */
function choiceArg(args, name, list) {
  const value = args[name];
  if (value === undefined || value === null || value === '') {
    return [];
  }
  if (!list.includes(value)) {
    throw new ActionError(`The ${name} must be one of ${list.join(', ')}.`);
  }
  return [`--${name}`, value];
}

/** An optional true or false. */
function flagArg(args, name) {
  if (![undefined, true, false].includes(args[name])) {
    throw new ActionError(`The ${name} flag must be true or false.`);
  }
  return Boolean(args[name]);
}

/** A free text of the owner. One that starts like an option would change how `swarm.mjs` reads the command. */
function textArg(value, name) {
  if (typeof value !== 'string' || value.length > TEXT_MAX || value.includes('\0')) {
    throw new ActionError(`The ${name} must be a text of at most ${TEXT_MAX} characters.`);
  }
  const text = value.trim();
  if (text.startsWith('--')) {
    throw new ActionError(`The ${name} must not start with "--".`);
  }
  return text;
}

const ACTIONS = {
  retry: ({ key, args, run, cfg }) => ['retry', key, ticketArg(args, run), ...modelArg(args, cfg, run.provider)],
  split: ({ key, args, run }) => ['split', key, ticketArg(args, run)],
  undo: ({ key, args, run }) => {
    const n = ticketArg(args, run);
    if (typeof args.id !== 'string' || !/^\w[\w-]*$/u.test(args.id)) {
      throw new ActionError('No such optimizer answer.');
    }
    return ['undo', key, n, args.id];
  },
  slots: ({ key, args, run, cfg }) => {
    if (!run.live) {
      throw new ActionError('Only a live run can change its slots.');
    }
    const max = slotsMax(cfg);
    if (!Number.isInteger(args.k) || args.k < 1 || args.k > max) {
      throw new ActionError(`The slots must be a number from 1 to ${max}.`);
    }
    return ['slots', key, String(args.k)];
  },
  testJobs: ({ key, args, run }) => {
    const n = ticketArg(args, run);
    const value = args.value ?? args.jobs;
    const cpus = availableParallelism();
    if (value !== 'default' && (!Number.isInteger(value) || value < 1 || value > cpus)) {
      throw new ActionError(`The test files at once must be a number from 1 to ${cpus}, or default.`);
    }
    return ['test-jobs', key, n, String(value)];
  },
  testSlots: ({ args }) => {
    const { gates, files } = args;
    if (gates === undefined && files === undefined) {
      throw new ActionError('Give the gates or the files.');
    }
    const argv = ['test-slots'];
    if (gates !== undefined) {
      if (!Number.isInteger(gates) || gates < 1 || gates > MAX_SLOTS) {
        throw new ActionError(`The gates must be a number from 1 to ${MAX_SLOTS}.`);
      }
      argv.push('--gates', String(gates));
    }
    if (files !== undefined) {
      const cpus = availableParallelism();
      if (files !== 'default' && (!Number.isInteger(files) || files < 1 || files > cpus)) {
        throw new ActionError(`The files must be a number from 1 to ${cpus}, or default.`);
      }
      argv.push('--files', String(files));
    }
    return argv;
  },
  provider: ({ key, args }) => {
    const { priority, backup } = args;
    if (![undefined, true, false].includes(backup)) {
      throw new ActionError('The backup flag must be true or false.');
    }
    if (priority === undefined && backup === undefined) {
      throw new ActionError('Name a priority Provider or the backup switch.');
    }
    const flag = backup ? '--backup' : '--no-backup';
    return ['provider', key, ...choiceArg(args, 'priority', listProviders()), ...(backup === undefined ? [] : [flag])];
  },
  drain: ({ key, run }) => {
    if (!run.live) {
      throw new ActionError('Only a live run can drain.');
    }
    return ['drain', key];
  },
  pause: ({ key, args }) => ['pause', key, ...(flagArg(args, 'now') ? ['--now'] : [])],
  resume: ({ key, args }) => ['resume', flagArg(args, 'all') ? '--all' : key],
  restart: ({ key, run }) => {
    if (run.live) {
      throw new ActionError('The runner of this run is live.');
    }
    return ['restart', key];
  },
  catchup: ({ key, args }) => {
    const parent = /^p(?<n>\d+)(?:-catchup)?$/u.exec(key)?.groups.n;
    if (!parent) {
      throw new ActionError('Only the run of a parent ticket can catch up.');
    }
    const note = textArg(args.note ?? '', 'note');
    return ['catchup', parent, ...(note ? ['--note', note] : [])];
  },
  gc: ({ args }) => {
    const dry = flagArg(args, 'dry');
    const { only } = args;
    if (only !== undefined && (typeof only !== 'string' || !/^\w[\w/-]*$/u.test(only))) {
      throw new ActionError('No such worktree or branch.');
    }
    return ['gc', ...(dry ? ['--dry'] : []), ...(only ? ['--only', only] : [])];
  },
  debug: ({ key, args, run, cfg }) => {
    const n = ticketArg(args, run);
    const prompt = textArg(args.prompt, 'prompt');
    if (!prompt) {
      throw new ActionError('Write what the agent must do.');
    }
    return [
      'debug',
      key,
      n,
      '--prompt',
      prompt,
      ...choiceArg(args, 'role', DEBUG_ROLES),
      ...modelArg(args, cfg, run.provider),
      ...choiceArg(args, 'effort', EFFORTS),
    ];
  },
};

/**
 * The fix of the check `id`: `['shell', <command>]`, or `[<provider>, ...]` for a skill. Only the registry
 * gives the command: the request names the check and nothing else.
 * @param {unknown} id
 * @param {import('../health/index.mjs').Health | null} health
 * @param {{ swarm?: { provider?: string, modelMap?: Record<string, string> } } | null | undefined} cfg
 */
function healthFix(id, health, cfg) {
  const check = health?.checks.find((c) => c.id === id);
  if (!check) {
    throw new ActionError('No such health check.');
  }
  const { command, skill } = check.fix ?? {};
  if (command) {
    if (needsValue(command)) {
      throw new ActionError(`Fill in the <values> and run it yourself: ${command}`);
    }
    return ['shell', command];
  }
  if (skill) {
    const provider = getProvider(cfg);
    return [provider.id, ...skillArgs(skill)];
  }
  throw new ActionError('This check has no fix to run.');
}

/**
 * The arguments of `swarm.mjs` for a Web UI request; for `health-fix`, the fix of the check `req.id`, and `run`
 * is then the result of the health checks.
 * Only `gc` and `health-fix` take no run `key`.
 * @param {{ key?: string | null, action: string, id?: string, args?: Record<string, unknown> }} req
 * @param {{ tickets: number[], live: boolean, provider?: string } | import('../health/index.mjs').Health | null} run
 * @param {{ swarm?: { slotsMax?: number, provider?: string, modelMap?: Record<string, string> } }} cfg
 * @returns {string[]}
 */
export function toArgv(req, run, cfg) {
  const { key, action, args } = req ?? {};
  if (action === 'health-fix') {
    return healthFix(req.id, run, cfg);
  }
  const noRun = key === null && (action === 'gc' || action === 'testSlots');
  if (!noRun && (typeof key !== 'string' || !/^\w[\w-]*$/u.test(key))) {
    throw new ActionError('No such run.');
  }
  if (typeof action !== 'string' || !Object.hasOwn(ACTIONS, action)) {
    throw new ActionError(`Unknown action "${action}".`);
  }
  if (args !== undefined && (args === null || typeof args !== 'object' || Array.isArray(args))) {
    throw new ActionError('The arguments must be an object.');
  }
  return ACTIONS[action]({ key, args: args ?? {}, run, cfg });
}
