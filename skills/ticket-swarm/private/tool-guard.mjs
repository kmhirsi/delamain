import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { namingOf, readMark, refuseSharedText } from '../../update-gh-board/private-mark.mjs';
import { ticketRepoOf } from './guards.mjs';

const PIECE = /"(?:\\.|[^"\\])*"|'[^']*'|&&|\|\||\$\(|[;|()`\n&]|[^\s;|()`&"']+|["']/gu;
const BREAKS = new Set(['&&', '||', '$(', ';', '|', '(', ')', '`', '\n', '&']);
const PR_WRITES = new Set(['create', 'edit', 'comment', 'merge', 'close', 'reopen', 'review', 'ready', 'lock']);
const TICKET_WRITES = new Set(['create', 'edit', 'comment', 'close', 'reopen', 'delete', 'transfer', 'pin']);
const OTHER_WRITES = {
  repo: new Set(['create', 'delete', 'edit', 'fork', 'rename', 'archive', 'sync']),
  release: new Set(['create', 'edit', 'delete', 'upload']),
  run: new Set(['rerun', 'cancel', 'delete']),
  workflow: new Set(['run', 'disable', 'enable']),
};
const VALUE_FLAGS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);
const SHELL_FLAG = /^-(?:l?c|command)$/iu;
const FIELD_FLAGS = ['-f', '-F', '--field', '--raw-field', '--input'];

const bare = (piece) => (/^(["'])[\s\S]*\1$/u.test(piece) ? piece.slice(1, -1) : piece);

function segmentsOf(command) {
  const segments = [[]];
  for (const [piece] of String(command).matchAll(PIECE)) {
    if (BREAKS.has(piece)) {
      segments.push([]);
    } else {
      segments.at(-1).push(bare(piece));
    }
  }
  const nested = segments.flatMap((tokens) => tokens.filter((_, at) => SHELL_FLAG.test(tokens[at - 1] ?? '')));
  return [...segments, ...nested.filter((token) => token !== command).flatMap(segmentsOf)];
}

const programOf = (token) =>
  path
    .basename(token.replaceAll('\\', '/'))
    .toLowerCase()
    .replace(/\.exe$/u, '');

function subcommandOf(args) {
  for (let at = 0; at < args.length; at++) {
    if (VALUE_FLAGS.has(args[at])) {
      at++;
    } else if (!args[at].startsWith('-')) {
      return args[at];
    }
  }
  return null;
}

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
    const program = programOf(token);
    if (program === 'git' && ['push', 'send-pack'].includes(subcommandOf(args))) {
      return 'agents do not push: delamain swarm publish, and the owner approves it.';
    }
    const reason = program === 'gh' ? refusedGh(args, context) : null;
    if (reason) {
      return reason;
    }
  }
  return null;
}

export function refusedCommand(command, { root, env = process.env }) {
  if (!readMark(root)) {
    return null;
  }
  for (const tokens of segmentsOf(command)) {
    const reason = refusedSegment(tokens, { root, env });
    if (reason) {
      return `Refused in private mode: ${reason.replace(/^Refused in private mode: /u, '')}`;
    }
  }
  return null;
}

function main() {
  const call = JSON.parse(readFileSync(0, 'utf8'));
  const reason = refusedCommand(call.tool_input?.command ?? '', { root: call.cwd ?? process.cwd() });
  if (reason) {
    process.stderr.write(`${reason}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && realpathSync(import.meta.filename) === realpathSync(path.resolve(process.argv[1]))) {
  main();
}
