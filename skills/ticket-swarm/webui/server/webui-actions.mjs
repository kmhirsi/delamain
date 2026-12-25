import { availableParallelism } from 'node:os';
import { DEBUG_ROLES, MAX_AGENTS, MAX_SLOTS, maxTestFiles } from '../../runner/interface-files.mjs';
import { EFFORTS } from '../../runner/interface-ladder.mjs';
import { getProvider, listProviders } from '../../providers/index.mjs';
import { needsValue, skillArgs } from './webui-fix.mjs';
import { slotsMax } from '../model/webui-agents.mjs';
import { ActionError } from './webui-http.mjs';
import { allowedModels, resolveModelChoice } from '../model/webui-providers.mjs';

const TEXT_MAX = 8000;

function ticketArg({ n }, run) {
  if (!Number.isInteger(n) || !run.tickets.includes(n)) {
    throw new ActionError(`Ticket ${String(n)} is not in the run.`);
  }
  return String(n);
}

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

function flagArg(args, name) {
  if (![undefined, true, false].includes(args[name])) {
    throw new ActionError(`The ${name} flag must be true or false.`);
  }
  return Boolean(args[name]);
}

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

function slotsArg(k, cfg) {
  const max = slotsMax(cfg);
  if (!Number.isInteger(k) || k < 1 || k > max) {
    throw new ActionError(`The slots must be a number from 1 to ${max}.`);
  }
  return k;
}

const FEATURE_KEY = /^p\d+$/u;
const REPO_ACTIONS = new Set(['gc', 'testSlots', 'agentSlots', 'flaky']);

export const ofRepo = (body) => body?.key === null && REPO_ACTIONS.has(body.action);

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
    if (!run.live && !FEATURE_KEY.test(key)) {
      throw new ActionError('Only a live run or a feature can change its slots.');
    }
    return ['slots', key, String(slotsArg(args.k, cfg))];
  },
  agentSlots: ({ args: { k } }) => {
    if (!Number.isInteger(k) || k < 1 || k > MAX_AGENTS) {
      throw new ActionError(`The agents must be a number from 1 to ${MAX_AGENTS}.`);
    }
    return ['slots', '--all', String(k)];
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
    const { gates, files, run } = args;
    if (gates === undefined && files === undefined) {
      throw new ActionError('Give the gates or the files.');
    }
    if (run !== undefined && (typeof run !== 'string' || !FEATURE_KEY.test(run) || gates === undefined)) {
      throw new ActionError('The run must be the key of a feature, with its gates.');
    }
    const argv = ['test-slots', ...(run === undefined ? [] : ['--run', run])];
    if (gates !== undefined) {
      if (!Number.isInteger(gates) || gates < 1 || gates > MAX_SLOTS) {
        throw new ActionError(`The gates must be a number from 1 to ${MAX_SLOTS}.`);
      }
      argv.push('--gates', String(gates));
    }
    if (files !== undefined) {
      const most = maxTestFiles();
      if (files !== 'default' && (!Number.isInteger(files) || files < 1 || files > most)) {
        throw new ActionError(`The files must be a number from 1 to ${most}, or default.`);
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
  land: ({ key, args }) => {
    const parent = /^p(?<n>\d+)$/u.exec(key)?.groups.n;
    if (!parent) {
      throw new ActionError('Only a parent ticket can land.');
    }
    return ['automerge', parent, '--detach', ...(flagArg(args, 'merge') ? ['--on'] : [])];
  },
  human: ({ key, args }) => {
    const parent = /^p(?<n>\d+)$/u.exec(key)?.groups.n;
    if (!parent || !['approve', 'back'].includes(args.answer)) {
      throw new ActionError('Approve the ticket of a parent, or send it back.');
    }
    if (!Number.isInteger(args.n) || args.n < 1) {
      throw new ActionError(`Ticket ${String(args.n)} is not a ticket.`);
    }
    const note = textArg(args.note ?? '', 'note');
    if (args.answer === 'back' && !note) {
      throw new ActionError('Say what is wrong.');
    }
    return ['human', parent, String(args.n), `--${args.answer}`, ...(note ? ['--note', note] : [])];
  },
  flaky: ({ args }) => {
    const issues = flagArg(args, 'issues');
    const dismiss = flagArg(args, 'dismiss');
    if (issues === dismiss) {
      throw new ActionError('Open issues or dismiss, one of the two.');
    }
    return ['flaky', issues ? '--issues' : '--dismiss'];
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

function healthFix({ id, provider }, health, cfg) {
  const check = health?.checks.find((c) => c.id === id && (!provider || c.provider === provider));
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
    return [getProvider(cfg).id, ...skillArgs(skill)];
  }
  throw new ActionError('This check has no fix to run.');
}

export function toArgv(req, run, cfg) {
  const { key, action, args } = req ?? {};
  if (action === 'health-fix') {
    return healthFix(req, run, cfg);
  }
  if (!ofRepo(req) && (typeof key !== 'string' || !/^\w[\w-]*$/u.test(key))) {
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

export function startLimits(parent, limits, cfg) {
  if (limits === undefined) {
    return { runs: [] };
  }
  if (limits === null || typeof limits !== 'object' || Array.isArray(limits)) {
    throw new ActionError('The limits must be an object.');
  }
  const { slots, gates, files } = limits;
  const tests = [gates !== undefined && { gates, run: `p${parent}` }, files !== undefined && { files }].filter(Boolean);
  return {
    ...(slots !== undefined && { slots: slotsArg(slots, cfg) }),
    runs: tests.map((args) => ACTIONS.testSlots({ args })),
  };
}
