import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { namingOf, readMark, refuseSharedText } from '../../update-gh-board/private-mark.mjs';
import { AGENT_DENY, ORCH_DENY } from '../providers/shared.mjs';
import { brokenRule, gitCall } from './command-rules.mjs';
import { ticketRepoOf } from './guards.mjs';
import { ORCHESTRATOR, WORKER } from './guard-kinds.mjs';
import { commandsOf, namesOf } from './shell-words.mjs';

const RULES = { [WORKER]: AGENT_DENY, [ORCHESTRATOR]: ORCH_DENY };

const PR_WRITES = new Set(['create', 'edit', 'comment', 'merge', 'close', 'reopen', 'review', 'ready', 'lock']);
const TICKET_WRITES = new Set(['create', 'edit', 'comment', 'close', 'reopen', 'delete', 'transfer', 'pin']);
const OTHER_WRITES = {
  repo: new Set(['create', 'delete', 'edit', 'fork', 'rename', 'archive', 'sync']),
  release: new Set(['create', 'edit', 'delete', 'upload']),
  run: new Set(['rerun', 'cancel', 'delete']),
  workflow: new Set(['run', 'disable', 'enable']),
};
const FIELD_FLAGS = ['-f', '-F', '--field', '--raw-field', '--input'];

const valueOf = (args, flags) => {
  const at = args.findIndex((arg) => flags.includes(arg));
  if (at >= 0) {
    return args[at + 1] ?? '';
  }
  const joined = args.find((arg) => flags.some((flag) => arg.startsWith(`${flag}=`)));
  return joined?.slice(joined.indexOf('=') + 1) ?? null;
};

function refusedTicketWrite(args, { root, env }) {
  const ticket = ticketRepoOf(root);
  const named = valueOf(args, ['--repo', '-R']);
  const repo = named ?? env.GH_REPO;
  if (!ticket || repo?.toLowerCase() !== ticket.toLowerCase()) {
    return `write tickets to your private repo only: add --repo ${ticket ?? '<your private repo>'}.`;
  }
  try {
    refuseSharedText(root, named ? args : [...args, '--repo', repo]);
    return null;
  } catch (error) {
    return error.message;
  }
}

function refusedApi(args, { root }) {
  const method = (valueOf(args, ['-X', '--method']) ?? '').toUpperCase();
  const fields = args.filter((arg) => FIELD_FLAGS.some((flag) => arg === flag || arg.startsWith(`${flag}=`)));
  const writes = method ? method !== 'GET' : fields.length > 0;
  if (args.includes('graphql')) {
    return args.some((arg) => /\bmutation\b|@/u.test(arg)) ? 'agents send no GraphQL mutation.' : null;
  }
  const ticket = ticketRepoOf(root);
  const toTicket = ticket && args.some((arg) => arg.replace(/^\//u, '').startsWith(`repos/${ticket}/`));
  const shared = namingOf(readMark(root).sharedRepo ?? '');
  const namesShared = args
    .filter((arg) => !arg.replace(/^\//u, '').startsWith('repos/'))
    .some((arg) => shared.test(arg));
  return writes && (!toTicket || namesShared) ? 'agents write to no repo but your private one.' : null;
}

function refusedGh(args, context) {
  const [group, verb] = args;
  if (group === 'api') {
    return refusedApi(args, context);
  }
  if (group === 'pr' && PR_WRITES.has(verb)) {
    return 'agents open, change and merge no pull request: delamain swarm publish, and the owner approves it.';
  }
  if ((group === 'issue' || group === 'label') && TICKET_WRITES.has(verb)) {
    return refusedTicketWrite(args, context);
  }
  return OTHER_WRITES[group]?.has(verb) || (group === 'gist' && verb === 'create')
    ? `agents do not run gh ${group} ${verb}.`
    : null;
}

function refusedSegment(tokens, context) {
  if (tokens.includes('publish') && tokens.some((token) => token.startsWith('--approve'))) {
    return 'only the owner approves a publish.';
  }
  for (const [at, token] of tokens.entries()) {
    const args = tokens.slice(at + 1);
    const names = namesOf(token);
    if (names.includes('git-push') || (names.includes('git') && gitCall(args).sub === 'push')) {
      return 'agents do not push: delamain swarm publish, and the owner approves it.';
    }
    const reason = names.includes('gh') ? refusedGh(args, context) : null;
    if (reason) {
      return reason;
    }
  }
  return null;
}

function refusedInPrivate(commands, context) {
  if (!readMark(context.root)) {
    return null;
  }
  for (const tokens of commands) {
    const reason = refusedSegment(tokens, context);
    if (reason) {
      return `Refused in private mode: ${reason.replace(/^Refused in private mode: /u, '')}`;
    }
  }
  return null;
}

export function refusedCommand(command, { root, env = process.env, kind, shell }) {
  const commands = commandsOf(command, shell);
  const reason = refusedInPrivate(commands, { root, env });
  if (reason || !RULES[kind]) {
    return reason;
  }
  const rule = brokenRule(commands, RULES[kind], { orchestrator: kind === ORCHESTRATOR });
  return rule && `Refused: "${rule}" is kept from agents, however it is written. Do not try it another way.`;
}

function answer(text, kind) {
  try {
    const { cwd, tool_name: shell, tool_input: input } = JSON.parse(text);
    return refusedCommand(input?.command ?? '', { root: cwd ?? process.cwd(), kind, shell });
  } catch (error) {
    return `This command could not be read, so it does not run: ${error.message}`;
  }
}

function main() {
  const reason = answer(readFileSync(0, 'utf8'), process.argv[2]);
  if (reason) {
    process.stderr.write(`${reason}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]))) {
  main();
}
