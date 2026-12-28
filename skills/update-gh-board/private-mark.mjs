import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { lastOf, readGh, repoName, rootFields } from './gh-command.mjs';

const MARK = ['delamain', 'private.json'];

function commonDirAt(dir) {
  const dot = path.join(dir, '.git');
  if (!existsSync(dot)) {
    return null;
  }
  if (statSync(dot).isDirectory()) {
    return dot;
  }
  const own = path.resolve(
    dir,
    readFileSync(dot, 'utf8')
      .replace(/^gitdir:\s*/u, '')
      .trim(),
  );
  const shared = path.join(own, 'commondir');
  return existsSync(shared) ? path.resolve(own, readFileSync(shared, 'utf8').trim()) : own;
}

export function commonGitDir(root) {
  let dir = path.resolve(root);
  for (;;) {
    const found = commonDirAt(dir);
    if (found || path.dirname(dir) === dir) {
      return found;
    }
    dir = path.dirname(dir);
  }
}

export function markFile(root) {
  const common = commonGitDir(root);
  return common ? path.join(common, ...MARK) : null;
}

export function readMark(root) {
  if (!root) {
    return null;
  }
  const file = markFile(root);
  if (!file || !existsSync(file)) {
    return null;
  }
  try {
    const mark = JSON.parse(readFileSync(file, 'utf8'));
    return typeof mark?.sharedRepo === 'string' && mark.sharedRepo ? mark : { broken: true };
  } catch {
    return { broken: true };
  }
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

export const namingOf = (repo) => new RegExp(`(?<![\\w.-])${escaped(repo)}(?![\\w-])`, 'giu');

export function scrubShared(root, text) {
  const shared = readMark(root)?.sharedRepo;
  return shared ? String(text).replace(namingOf(shared), 'the shared repo') : String(text);
}

export function textRule(root) {
  const shared = readMark(root)?.sharedRepo;
  return shared
    ? `Private mode: ticket titles, bodies and comments never name ${shared} or its issue and pull request numbers.\n`
    : '';
}

const OWN_PROJECT = new Set(['project item-delete', 'project create', 'project link', 'project field-create']);
const OWN_MUTATIONS = new Set(['updateProjectV2ItemFieldValue', 'updateProjectV2Field']);
const TICKET_PATHS = /^\/(?:issues|labels|milestones)(?:\/|$)/u;

const refused = (why) => new Error(`Refused in private mode: ${why}`);

function boardOf(root) {
  try {
    const { repo, owner } = JSON.parse(readFileSync(path.join(root, 'docs', 'agents', 'board.json'), 'utf8'));
    return { repo, owner };
  } catch {
    return {};
  }
}

function fileText(root, file) {
  if (file === '-') {
    throw refused('ticket text from standard input cannot be checked.');
  }
  try {
    return readFileSync(path.resolve(root, file), 'utf8');
  } catch {
    throw refused(`${file} cannot be read, so its text cannot be checked.`);
  }
}

function textsOf(root, { words, values }) {
  return values
    .filter(({ kind }) => kind !== 'repo')
    .flatMap(({ kind, value }) => {
      const typed = kind === 'typed' ? /^[^=]*=@(?<file>.*)$/su.exec(value) : null;
      const file = kind === 'file' ? value : typed?.groups.file;
      return file === undefined ? [value] : [fileText(root, file)];
    })
    .concat(words);
}

function graphWrites(call, { agent }) {
  const query = call.values.findLast(({ kind, value }) => kind === 'raw' && value.startsWith('query='))?.value ?? null;
  const asFile = call.values.some(
    ({ kind, value }) => kind === 'file' || (kind === 'typed' && /^query=|=@/u.test(value)),
  );
  if (query === null || asFile) {
    throw refused('a GraphQL query is passed as text with -f query=, so that it can be read.');
  }
  const read = rootFields(query.slice('query='.length));
  if (!read || read.operations > 1) {
    throw refused('a GraphQL document holds one operation, written so that it can be read to its end.');
  }
  const { writes, fields } = read;
  if (writes && (agent || fields.length === 0 || !fields.every((field) => OWN_MUTATIONS.has(field)))) {
    throw refused(
      agent ? 'agents send no GraphQL mutation.' : `the GraphQL mutation ${fields.join(', ')} is not known.`,
    );
  }
  return writes;
}

function apiWrites(call, { ticket, agent }) {
  const where = (call.words[0] ?? '').replace(/^https:\/\/api\.github\.com/iu, '').replace(/^\/+/u, '');
  if (where === 'graphql') {
    return graphWrites(call, { agent });
  }
  const given = lastOf(call, 'method')?.toUpperCase();
  const sends = call.values.some(({ kind }) => ['raw', 'typed', 'file'].includes(kind));
  if (given ? given === 'GET' || given === 'HEAD' : !sends) {
    return false;
  }
  const own = ticket && where.toLowerCase().startsWith(`repos/${ticket}/`);
  const rest = where.slice(`repos/${ticket}`.length).split('?')[0];
  const known = TICKET_PATHS.test(rest) && !/\.\.|%|\/transfer\/?$/iu.test(rest) && call.words.length === 1;
  if (!own || !known || lastOf(call, 'hostname')) {
    throw refused(`gh api writes only the issues and labels of your private repo${ticket ? ` ${ticket}` : ''}.`);
  }
  return true;
}

function refuseTarget(call, { shared, ticket, owner, repo }) {
  const [group] = call.name.split(' ');
  const named = lastOf(call, 'repo') ?? repo ?? null;
  const to = named && repoName(named);
  if ((group !== 'project' || call.name === 'project link') && (!to || to === shared || (ticket && to !== ticket))) {
    const aim = ticket ? `: add --repo ${ticket}` : '';
    throw refused(
      `a ticket or label is written to your private repo only${aim}, never to ${shared} or the origin remote.`,
    );
  }
  const whose = lastOf(call, 'owner')?.toLowerCase();
  if (whose && whose !== '@me' && (owner ? whose !== owner : whose === shared.split('/')[0])) {
    throw refused(`a project of ${whose} is not yours to write${owner ? `: use --owner ${owner}` : ''}.`);
  }
}

function kindOf(call, { agent, approved }) {
  if (call.name.startsWith('pr ')) {
    if (approved && call.known) {
      return 'approved';
    }
    throw refused('agents open, change and merge no pull request: delamain swarm publish, and the owner approves it.');
  }
  if (!call.known || (agent && OWN_PROJECT.has(call.name))) {
    throw refused(`gh ${call.name} is not a command known to be safe here.`);
  }
  if (call.unknown) {
    throw refused(`the option ${call.unknown} of gh ${call.name} is not known, so the command cannot be checked.`);
  }
  if (approved) {
    throw refused('the approval of the owner covers the pull request only.');
  }
  return call.name === 'api' ? 'api' : 'ticket';
}

export function refuseSharedText(root, args, { agent = false, approved = false, repo } = {}) {
  const mark = readMark(root);
  const call = mark && readGh(args);
  if (!mark || call.read) {
    return;
  }
  const kind = kindOf(call, { agent, approved });
  if (kind === 'approved') {
    return;
  }
  const board = boardOf(root);
  const named = board.repo ?? mark.ticketRepo;
  const ticket = named ? repoName(named) : null;
  if (kind === 'api' && !apiWrites(call, { ticket, agent })) {
    return;
  }
  if (mark.broken) {
    throw refused(`${markFile(root)} cannot be read, so the shared repo is unknown. Set private mode up again.`);
  }
  if (kind === 'ticket') {
    refuseTarget(call, { repo, ticket, shared: repoName(mark.sharedRepo), owner: board.owner?.toLowerCase() });
  }
  if (textsOf(root, call).some((text) => namingOf(mark.sharedRepo).test(text))) {
    throw refused(
      `ticket text must not name ${mark.sharedRepo} or its issues and pull requests, or GitHub records it there.`,
    );
  }
}
