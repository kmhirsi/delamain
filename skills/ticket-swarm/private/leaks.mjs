import { DOC_PATHS, gitRaw, gitText, isPrivatePath } from './files.mjs';

const TICKET_NUMBER = /#\d+|\bGH-\d+/giu;
const BRANCH_OF_A_TICKET = /(?:^|\/)(?:parent|ticket)\/|#/u;

const count = (text, needle) => text.toLowerCase().split(needle.toLowerCase()).length - 1;

export function needlesOf({ ticketRepo, theirs }) {
  const repo = ticketRepo ? [ticketRepo, `github.com/users/${ticketRepo.split('/')[0]}/projects/`] : [];
  return [...repo, ...DOC_PATHS.filter((one) => ![...theirs].some((file) => file.startsWith(one)))];
}

function blobText(root, id) {
  return /^0+$/u.test(id) ? '' : gitRaw(root, ['cat-file', 'blob', id]).toString('utf8');
}

export function changesOf(root, parent, commit) {
  const args = ['diff-tree', '-r', '-z', '--no-renames', '--no-commit-id', '--full-index', parent, commit];
  const fields = gitRaw(root, args).toString('utf8').split('\0').filter(Boolean);
  return Array.from({ length: fields.length / 2 }, (_, at) => {
    const [, mode, before, after] = fields[2 * at].split(' ');
    return { file: fields[2 * at + 1], gone: /^0+$/u.test(after), link: mode === '160000', before, after };
  });
}

function fileFindings(root, change, rules) {
  const { file, gone, link, before, after } = change;
  if (gone) {
    return [];
  }
  const named = rules.needles.filter((needle) => count(file, needle) > 0 && !rules.theirs.has(file));
  const hidden = isPrivatePath(file, rules.extra) && !rules.theirs.has(file) ? ['a private file'] : [];
  if (link) {
    return [...hidden, ...named].map((what) => ({ where: file, what }));
  }
  const old = blobText(root, before);
  const now = blobText(root, after);
  const added = rules.needles.filter((needle) => count(now, needle) > count(old, needle));
  return Array.from(new Set(hidden.concat(named, added)), (what) => ({ where: file, what }));
}

function textFindings(where, text, needles) {
  const numbers = text.match(TICKET_NUMBER) ?? [];
  const named = needles.filter((needle) => count(text, needle) > 0);
  return [...numbers, ...named].map((what) => ({ where, what }));
}

export function findLeaks(root, { base, tip, name, theirs, extra, ticketRepo, texts = {} }) {
  const rules = { theirs, extra, needles: needlesOf({ ticketRepo, theirs }) };
  const ticketed = BRANCH_OF_A_TICKET.test(name) ? [{ where: 'branch name', what: name }] : [];
  const commits = gitText(root, ['rev-list', '--reverse', `${base}..${tip}`])
    .split('\n')
    .filter(Boolean);
  const found = commits.flatMap((commit) =>
    textFindings('commit message', gitText(root, ['log', '-1', '--format=%B', commit]), rules.needles).concat(
      changesOf(root, `${commit}^`, commit).flatMap((change) => fileFindings(root, change, rules)),
    ),
  );
  const written = Object.entries(texts).flatMap(([where, text]) => textFindings(where, text, rules.needles));
  const all = [...ticketed, ...textFindings('branch name', name, rules.needles), ...written, ...found];
  const once = new Map();
  for (const one of all) {
    once.set(`${one.where}\0${one.what}`, one);
  }
  return [...once.values()];
}
