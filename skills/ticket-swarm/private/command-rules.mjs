import { namesOf } from './shell-words.mjs';

const GIT_VALUES = new Set([
  '-C',
  '-c',
  '--git-dir',
  '--work-tree',
  '--namespace',
  '--config-env',
  '--super-prefix',
  '--attr-source',
]);
const GH_VALUES = new Set(['-R', '--repo', '--hostname']);
const NPM_VALUES = new Set(['-C', '--prefix', '-w', '--workspace', '--loglevel']);
const NPM_WORDS = { t: 'test', tst: 'test', 'run-script': 'run', rum: 'run', urn: 'run' };
const SWARMS = new Set(['swarm.mjs', 'cli.mjs', 'delamain']);
const PARENT_BRANCH = /^(?:refs\/heads\/)?parent\/\d+$/u;
const PR_READS = new Set(['view', 'list', 'checks', 'diff', 'status', 'create']);

function positionals(args, values) {
  const found = [];
  for (let at = 0; at < args.length; at++) {
    if (values.has(args[at])) {
      at++;
    } else if (!args[at].startsWith('-')) {
      found.push({ word: args[at], at });
    }
  }
  return found;
}

function aliasOf(args, sub) {
  const set = args.flatMap((arg, at) => (args[at - 1] === '-c' ? [arg] : []));
  const own = set.find((text) => text.toLowerCase().startsWith(`alias.${sub?.toLowerCase()}=`));
  return own?.slice(own.indexOf('=') + 1).replace(/^!\s*(?:git\s+)?/u, '') ?? null;
}

export function gitCall(args) {
  const [first] = positionals(args, GIT_VALUES);
  const rest = first ? args.slice(first.at + 1) : [];
  const words = (aliasOf(args, first?.word) ?? first?.word ?? '').split(/[\s,]+/u);
  return { sub: words[0] === 'send-pack' ? 'push' : words[0], raw: words[0], rest: [...words.slice(1), ...rest] };
}

const hasShort = (args, letter) => args.some((arg) => new RegExp(`^-[a-zA-Z]*${letter}`, 'u').test(arg));

const hasLong = (args, name) => args.some((arg) => arg.length > 3 && name.startsWith(arg.split('=')[0]));

function gitFlag(flag, args) {
  if (flag === '-D') {
    const deletes = hasShort(args, 'd') || hasLong(args, '--delete');
    return hasShort(args, 'D') || (deletes && (hasShort(args, 'f') || hasLong(args, '--force')));
  }
  return flag.startsWith('--') ? hasLong(args, flag) : args.includes(flag);
}

function callAt(tokens, at) {
  const args = tokens.slice(at + 1);
  for (const name of namesOf(tokens[at])) {
    if (name === 'git' || name === 'git-push' || name === 'git-send-pack') {
      return { program: 'git', ...gitCall(name === 'git' ? args : [name.slice(4), ...args]) };
    }
    if (name === 'gh') {
      return { program: 'gh', words: positionals(args, GH_VALUES).map(({ word }) => word) };
    }
    if (name === 'npm') {
      const locked = tokens.slice(0, at).some((token) => token === 'lock');
      const words = positionals(args, NPM_VALUES).map(({ word }) => NPM_WORDS[word] ?? word);
      return locked ? null : { program: 'npm', words };
    }
  }
  return null;
}

const programRule =
  ([program, ...words]) =>
  (call) => {
    if (call.program !== program) {
      return false;
    }
    return program === 'git'
      ? call.sub === words[0] && words.slice(1).every((flag) => gitFlag(flag, call.rest))
      : words.every((word, at) => call.words[at] === word);
  };

const escaped = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

const slashed = (text) => text.replaceAll('\\', '/');

function lineRule(command) {
  const body = slashed(command.replaceAll('"', '')).split('*').map(escaped).join('.*');
  return new RegExp(`(?:^| )${body}`, 'isu');
}

function ruleOf(entry) {
  const command = /^Bash\((?<command>.*?)(?::\*)?\)$/su.exec(entry).groups.command;
  const words = command.split(' ');
  const simple = ['git', 'gh', 'npm'].includes(words[0]);
  return { command, simple, holds: simple ? programRule(words) : lineRule(command) };
}

function isParentPush({ raw, rest }) {
  const names = rest.filter((arg) => !['-u', '--set-upstream'].includes(arg));
  return raw === 'push' && names.length === 2 && names[0] === 'origin' && PARENT_BRANCH.test(names[1]);
}

const FOR_ORCHESTRATOR = {
  'git push': isParentPush,
  'git worktree': ({ rest }) => rest[0] === 'list',
  'gh pr': ({ words }) => PR_READS.has(words[1]),
  'gh issue edit': () => true,
};

export const isExcused = (command) => Object.hasOwn(FOR_ORCHESTRATOR, command);

export const commandOf = (entry) => ruleOf(entry).command;

export function brokenRule(commands, entries, { orchestrator = false } = {}) {
  const rules = entries.filter((entry) => entry.startsWith('Bash(')).map(ruleOf);
  const calls = commands.flatMap((tokens) => tokens.map((_, at) => callAt(tokens, at)).filter(Boolean));
  const simple = rules.find(
    ({ command, simple: named, holds }) =>
      named && calls.some((call) => holds(call) && !(orchestrator && FOR_ORCHESTRATOR[command]?.(call))),
  );
  if (simple) {
    return simple.command;
  }
  const lines = commands
    .filter((tokens) => tokens.some((token) => namesOf(token).some((name) => SWARMS.has(name))))
    .map((tokens) => slashed(tokens.join(' ')));
  return rules.find(({ simple: named, holds }) => !named && lines.some((line) => holds.test(line)))?.command ?? null;
}
